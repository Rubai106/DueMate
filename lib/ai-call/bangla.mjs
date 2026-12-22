// Strict Bangla / Banglish / English reader for amounts and dates, and the
// words the AI speaks. The reader returns a value only when there is exactly
// one clear reading; anything else is null and the caller must ask again.
const ONES = `শূন্য এক দুই তিন চার পাঁচ ছয় সাত আট নয় দশ এগারো বারো তেরো চৌদ্দ পনেরো ষোলো সতেরো আঠারো উনিশ
বিশ একুশ বাইশ তেইশ চব্বিশ পঁচিশ ছাব্বিশ সাতাশ আটাশ উনত্রিশ ত্রিশ একত্রিশ বত্রিশ তেত্রিশ চৌত্রিশ পঁয়ত্রিশ ছত্রিশ সাঁইত্রিশ আটত্রিশ উনচল্লিশ
চল্লিশ একচল্লিশ বিয়াল্লিশ তেতাল্লিশ চুয়াল্লিশ পঁয়তাল্লিশ ছেচল্লিশ সাতচল্লিশ আটচল্লিশ উনপঞ্চাশ পঞ্চাশ একান্ন বায়ান্ন তিপ্পান্ন চুয়ান্ন পঞ্চান্ন ছাপ্পান্ন সাতান্ন আটান্ন উনষাট
ষাট একষট্টি বাষট্টি তেষট্টি চৌষট্টি পঁয়ষট্টি ছেষট্টি সাতষট্টি আটষট্টি উনসত্তর সত্তর একাত্তর বাহাত্তর তিয়াত্তর চুয়াত্তর পঁচাত্তর ছিয়াত্তর সাতাত্তর আটাত্তর উনআশি
আশি একাশি বিরাশি তিরাশি চুরাশি পঁচাশি ছিয়াশি সাতাশি আটাশি উননব্বই নব্বই একানব্বই বিরানব্বই তিরানব্বই চুরানব্বই পঁচানব্বই ছিয়ানব্বই সাতানব্বই আটানব্বই নিরানব্বই`.split(/\s+/);
const EN = "zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen twenty".split(" ");
const BN_EN = "- ওয়ান টু থ্রি ফোর ফাইভ সিক্স সেভেন এইট নাইন টেন ইলেভেন টুয়েলভ থার্টিন ফোরটিন ফিফটিন সিক্সটিন সেভেনটিন এইটিন নাইনটিন টুয়েন্টি".split(" ");

/** One spelling for letters speech recognition mixes up. */
export function normal(s) {
  return String(s ?? "").normalize("NFC").toLowerCase()
    .replace(/ড়|ঢ়|\u09dc|\u09dd/g, "র").replace(/য়|\u09df/g, "য").replace(/়|ঁ|\u200c|\u200d/g, "")
    .replace(/ঙ|ং/g, "ন").replace(/[শষ]/g, "স").replace(/ণ/g, "ন").replace(/ী/g, "ি").replace(/ূ/g, "ু").replace(/ছ/g, "চ").replace(/ঠ/g, "থ").replace(/ঘ/g, "গ")
    .replace(/[০-৯]/g, (d) => String(d.charCodeAt(0) - 0x9e6)).replace(/(\d),(?=\d)/g, "$1");
}
const NUM = new Map();
ONES.forEach((w, i) => i && NUM.set(normal(w), i));
EN.forEach((w, i) => i && NUM.set(w, i));
BN_EN.forEach((w, i) => i && NUM.set(normal(w), i));
for (const [w, v] of [["পাচ", 5], ["তিরিশ", 30], ["কুড়ি", 20], ["এগার", 11], ["বার", 12], ["তের", 13], ["পনের", 15], ["ষোল", 16], ["সতের", 17], ["আঠার", 18], ["thirty", 30], ["forty", 40], ["fifty", 50]]) NUM.set(normal(w), v);
const set = (s) => new Set(s.split(" ").map(normal));
const THOUSAND = set("হাজার হাজারের হাজারটা থাউজেন্ড থাউজ্যান্ড থাউসেন্ড থাউজেন thousand k");
const HUNDRED = set("শো শ শত হান্ড্রেড hundred");
const LAKH = set("লাখ লক্ষ lakh lac");
const NOT = set("না নয় not no");
const TAKA = set("টাকা টাকার taka tk");
// "half" words that speech recognition garbles. If one of these stands
// before a number it is never silently dropped: 7,500 must not become 7,000.
const HALF = normal("সাড়ে"), ONE_HALF = normal("দেড়"), TWO_HALF = normal("আড়াই");
const HALF_LIKE = /^(সা?র[িে]?|আরি|আরাই|দের[িে]?|সাড়ি|half)$/;
const tokens = (s) => normal(s).match(/[\p{L}\p{M}]+|\d+(?:\.\d+)?/gu) ?? [];
const num = (t) => (t === undefined ? undefined : /^\d+$/.test(t) ? Number(t) : NUM.get(t));

function hundredsAt(t, i) { // [value, tokens used]
  if (t[i] === undefined) return null;
  if (/^\d{3}$/.test(t[i])) return [Number(t[i]), 1];
  for (const h of HUNDRED) if (t[i].length > h.length && t[i].endsWith(h) && NUM.has(t[i].slice(0, -h.length))) return [NUM.get(t[i].slice(0, -h.length)) * 100, 1];
  if (num(t[i]) >= 1 && num(t[i]) <= 9 && HUNDRED.has(t[i + 1])) return [num(t[i]) * 100, 2];
  return null;
}

/** The tens after a thousand or a hundred ("একশো পঞ্চাশ টাকা"): a number to
 *  add, 0 when the next number is a day or another amount, null when it could
 *  be either. Tens are never dropped in silence. */
const DAY_PART = new RegExp(`^(${["তারিখ", "দিন", "সপ্তাহ", "মাস", "ডেট"].map(normal).join("|")}|date|day|week)`);
const ORDINAL = set("শে ই লা রা ঠা th st nd rd");
function tensAt(t, i) {
  const x = num(t[i]), next = t[i + 1];
  if (x === undefined || x < 1 || x > 99) return 0;
  if (TAKA.has(next)) return x;
  if (next !== undefined && (DAY_PART.test(next) || ORDINAL.has(next) || MONTHS.some((m) => m.includes(next)) || THOUSAND.has(next) || LAKH.has(next))) return 0;
  return null;
}

/** Every amount said, with whether it was rejected ("15,000 না"). */
export function readAmounts(text) {
  const t = tokens(text), found = [];
  let unclear = false, half = false, halfOf = null;
  for (let i = 0; i < t.length;) {
    let v = null, n = 1;
    if (HALF_LIKE.test(t[i]) && (num(t[i + 1]) !== undefined || THOUSAND.has(t[i + 1]))) {
      half = true; const x = num(t[i + 1]); if (x) halfOf = x >= 1000 ? Math.floor(x / 1000) : x;
    }
    if ((t[i] === ONE_HALF || t[i] === TWO_HALF) && THOUSAND.has(t[i + 1])) { v = t[i] === ONE_HALF ? 1500 : 2500; n = 2; }
    else if (t[i] === HALF && num(t[i + 1]) >= 3 && THOUSAND.has(t[i + 2])) { v = num(t[i + 1]) * 1000 + 500; n = 3; }
    else if (t[i] === HALF && num(t[i + 1]) >= 3000 && num(t[i + 1]) % 1000 === 0) { v = num(t[i + 1]) + 500; n = 2; }
    else if (HALF_LIKE.test(t[i]) && (num(t[i + 1]) !== undefined || THOUSAND.has(t[i + 1]))) unclear = true;
    else if (num(t[i]) >= 1 && num(t[i]) < 100 && LAKH.has(t[i + 1])) {
      if (num(t[i - 1]) !== undefined) unclear = true; // a range
      v = num(t[i]) * 100000; n = 2;
      if (/^\d{4,5}$/.test(t[i + n] ?? "")) { v += Number(t[i + n]); n++; }
      else {
        const x = num(t[i + n]);
        if (x < 100 && THOUSAND.has(t[i + n + 1])) { v += x * 1000; n += 2; }
        const h = hundredsAt(t, i + n); if (h) { v += h[0]; n += h[1]; }
        const e = tensAt(t, i + n); if (e) { v += e; n++; } else if (e === null) unclear = true;
      }
      if (THOUSAND.has(t[i + n]) || LAKH.has(t[i + n]) || HALF_LIKE.test(t[i + n] ?? "")) unclear = true;
    } else if (LAKH.has(t[i])) unclear = true; // "lakh" with no plain number: দেড় লাখ is asked again
    else if (num(t[i]) !== undefined && THOUSAND.has(t[i + 1]) && num(t[i]) < 100) {
      if (num(t[i - 1]) !== undefined) unclear = true; // "পাঁচ সাত হাজার" is a range
      v = num(t[i]) * 1000; n = 2;
      const h = hundredsAt(t, i + 2);
      if (h) { v += h[0]; n += h[1]; }
      const e = tensAt(t, i + n); if (e) { v += e; n++; } else if (e === null) unclear = true;
    } else if (/^\d{3,7}$/.test(t[i])) v = Number(t[i]);
    else if (hundredsAt(t, i)) { const h = hundredsAt(t, i); v = h[0]; n = h[1]; const e = tensAt(t, i + n); if (e) { v += e; n++; } else if (e === null) unclear = true; }
    else if (/^\d+$/.test(t[i]) && t[i].length > 7) unclear = true;
    else if (THOUSAND.has(t[i])) unclear = true; // "thousand" with no readable number
    if (v) {
      const after = TAKA.has(t[i + n]) ? t[i + n + 1] : t[i + n];
      const before = t[i - 1];
      found.push({ value: v, rejected: NOT.has(after) || before === "not" });
      i += n;
    } else i++;
  }
  return { found, unclear, half, halfOf };
}
export function readAmount(text) {
  const { found, unclear } = readAmounts(text);
  const kept = [...new Set(found.filter((f) => !f.rejected).map((f) => f.value))];
  return !unclear && kept.length === 1 ? kept[0] : null;
}

/** One amount from all the recogniser's guesses, or null. If ANY guess holds
 *  a "half" word, a value without the half is never accepted: Chrome gives
 *  "শাড়ি 7000" and "7000" for a spoken সাড়ে সাত হাজার. */
export function amountFrom(heard) {
  const half = heard.some((h) => readAmounts(h).half), ok = (v) => v !== null && (!half || v % 1000 === 500);
  const first = readAmount(heard[0]); if (ok(first)) return first;
  const top = readAmounts(heard[0]);
  if (first !== null || top.found.length > 1 || (top.unclear && !top.half)) return null; // the guesses disagree, or a range or two amounts were said
  const rest = [...new Set(heard.slice(1).map(readAmount).filter(ok))];
  return rest.length === 1 ? rest[0] : null;
}
/** The thousands in a garbled half ("শাড়ি 7000" -> 7), to ask about. */
export const garbledHalf = (heard) => heard.map((h) => readAmounts(h).halfOf).find((x) => x >= 3 && x < 100) ?? null;

const WEEKDAYS = ["রবিবার রোববার সানডে sunday", "সোমবার মানডে monday", "মঙ্গলবার টিউসডে টুইসডে tuesday", "বুধবার ওয়েডনেসডে ওয়েনেসডে wednesday", "বৃহস্পতিবার থার্সডে থার্সডেতে thursday", "শুক্রবার ফ্রাইডে friday", "শনিবার স্যাটারডে saturday"].map((x) => x.split(" ").map(normal));
const MONTHS = ["জানুয়ারি january", "ফেব্রুয়ারি february", "মার্চ march", "এপ্রিল april", "মে may", "জুন june", "জুলাই july", "আগস্ট august", "সেপ্টেম্বর september", "অক্টোবর october", "নভেম্বর november", "ডিসেম্বর december"].map((x) => x.split(" ").map(normal));
// "কাল" and "পরশু" also mean yesterday and the day before, so a past verb blocks them.
const PAST = /দিযেচি|দিচি|দিলাম|দিযে দিচ্চি|পাথিযেচি|করেচি|গত|আগেই|paid/;
const day = 86400000;
const iso = (ms) => new Date(ms).toISOString().slice(0, 10);

/** The one future date said, or null. `today` is YYYY-MM-DD in Dhaka. */
export function readDate(text, today) {
  const t = tokens(text), base = Date.parse(today), dow = new Date(base).getUTCDay(), all = normal(text), out = new Set();
  const starts = (list, w) => list.some((x) => (x.length > 3 ? w.startsWith(x) : w === x));
  for (let i = 0; i < t.length; i++) {
    if (NOT.has(t[i + 1]) || t[i - 1] === "not") continue;
    // "শুক্র বার" is sometimes split in two.
    const w = t[i + 1] === normal("বার") ? t[i] + t[i + 1] : t[i];
    WEEKDAYS.forEach((d, x) => { if (starts(d, w)) out.add(iso(base + (((x - dow + 6) % 7) + 1) * day)); });
    if (/^(আগামিকাল|টুমরো|টুমোরো|tomorrow)/.test(w)) out.add(iso(base + day));
    if (/^কাল(কে)?$/.test(w) && !PAST.test(all)) out.add(iso(base + day));
    if (w.startsWith("পরসু") && !PAST.test(all)) out.add(iso(base + 2 * day));
    const dayWord = /^(তারিখ|তারিক)/.test(t[i + 1] ?? "") ? num(t[i]) : undefined;
    const m = MONTHS.findIndex((x) => starts(x, t[i])), prev = num(t[i - 1]), next = num(t[i + 1]);
    let d = dayWord, month = null;
    if (m >= 0) { month = m; d = prev >= 1 && prev <= 31 && !dayWord ? prev : next; }
    else if (dayWord !== undefined) { const mm = MONTHS.findIndex((x) => t.some((y) => starts(x, y))); if (mm >= 0) month = mm; }
    if (!(d >= 1 && d <= 31)) continue;
    const now = new Date(base);
    let y = now.getUTCFullYear(), mo = month ?? now.getUTCMonth();
    if (month === null && (/(আগামি|সামনের|পরের) মাস|next month/.test(all) || d <= now.getUTCDate())) mo++;
    if (mo > 11) { mo -= 12; y++; }
    let ms = Date.UTC(y, mo, d);
    if (ms <= base) ms = Date.UTC(y + 1, mo, d);
    if (new Date(ms).getUTCDate() === d) out.add(iso(ms));
  }
  return out.size === 1 ? [...out][0] : null;
}

/** 7500 -> "সাত হাজার পাঁচশো". */
/** The largest amount the AI can say: one taka below a crore. */
export const MAX_SPOKEN = 9999999;
/** "INV-1042" as spoken digits. Long numbers give their last four. Null: no digits. */
export function billWords(number) {
  const run = String(number).match(/\d+/g)?.at(-1); if (!run) return null;
  return [...(run.length > 6 ? run.slice(-4) : run)].map((d) => ONES[+d]).join(" ");
}
export function amountWords(v) {
  if (!Number.isInteger(v) || v < 1 || v > MAX_SPOKEN) throw new Error(`cannot speak amount ${v}`);
  const la = Math.floor(v / 100000), th = Math.floor((v % 100000) / 1000), h = Math.floor((v % 1000) / 100), r = v % 100;
  return [la && `${ONES[la]} লাখ`, th && `${ONES[th]} হাজার`, h && `${ONES[h]}শো`, r && ONES[r]].filter(Boolean).join(" ");
}
const DAY_NAME = ["রবিবার", "সোমবার", "মঙ্গলবার", "বুধবার", "বৃহস্পতিবার", "শুক্রবার", "শনিবার"];
const MONTH_NAME = ["জানুয়ারি", "ফেব্রুয়ারি", "মার্চ", "এপ্রিল", "মে", "জুন", "জুলাই", "আগস্ট", "সেপ্টেম্বর", "অক্টোবর", "নভেম্বর", "ডিসেম্বর"];
export function dateWords(d) {
  const x = new Date(Date.parse(d));
  return `${DAY_NAME[x.getUTCDay()]}, ${ONES[x.getUTCDate()]} ${MONTH_NAME[x.getUTCMonth()]}`;
}
