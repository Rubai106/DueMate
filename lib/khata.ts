// A khata page, read from a photo: what the lines mean, and what does not add
// up. Pure functions (no React, no node:*, no network), used by the route that
// asks the AI and by the review screen.
//
// The AI only copies. Every sum here is done by code, on numbers the AI wrote
// down column by column (see KHATA_PROMPT in lib/khata-read.ts), so a wrong sum
// on the page, or a misread digit, shows up instead of being tidied away.
import { dhakaTodayISO } from "./dates.ts";
import { parseDateInput, toISO } from "./date-input.ts";
import { editDistance } from "./edit-distance.ts";

export interface KhataRow {
  /** The day written in the khata (yyyy-mm-dd), "" when it could not be read. */
  date: string;
  shop: string;
  billNo: string;
  /** Credit given. null = nothing written, or not readable. */
  baki: number | null;
  paid: number | null;
  balance: number | null;
  /** Fields the reader was not sure about. */
  unsure: KhataField[];
}
export type KhataField = "date" | "shop" | "baki" | "paid" | "balance" | "lines" | "billNo";
export interface KhataNote { name: string; text: string; row: number | null }
export interface KhataPage {
  title: string;
  /** The one shop a whole page is about, "" for a page with many shops. */
  oneShop: string;
  total: number | null;
  rows: KhataRow[];
  notes: KhataNote[];
}

export const KHATA_MAX_ROWS = 60;
export const KHATA_NOTE_CHARS = 300;

const latin = (s: string) => s.replace(/[০-৯]/g, (c) => String(c.charCodeAt(0) - 0x09e6));
const clip = (s: string, n: number) => [...s.replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim()].slice(0, n).join("").trim();
export const sameName = (s: string) => s.normalize("NFC").trim().replace(/\s+/g, " ").toLowerCase();

/** A shop name without what stands around it on paper: table lines, bullets,
 *  row numbers, dashes and stray marks. The name itself is not changed. */
export function cleanShopName(raw: string): string {
  let s = clip(raw.normalize("NFC").replace(/[|¦_~=<>[\]{}«»"“”*•;?]+/g, " "), 200)
    .replace(/^[^\p{L}\p{N}]+/u, "").replace(/^[0-9০-৯]{1,3}\s*[.)]\s*(?=\p{L})/u, "").replace(/[^\p{L}\p{M}\p{N})]+$/u, "");
  if (s.endsWith(")") && !s.includes("(")) s = s.replace(/\)+$/, "").trim();
  return DITTO.test(s) ? "" : s;
}

/** One money cell. Only a plain whole amount is a number; anything else that
 *  is written there is "not sure", never a guess. */
export function khataMoney(raw: string): { value: number | null; unsure: boolean } {
  const s = latin(raw).replace(/\?/g, " ").replace(/৳|টাকা|\b(?:tk|taka|bdt)\b\.?/gi, " ").trim().replace(/\s*\/\s*[-=–—]*$/, "").replace(/\.0{1,2}$/, "").trim();
  if (!s || /^[-–—.=_xX×]+$/.test(s)) return { value: null, unsure: raw.includes("?") };
  const plain = /^\d{1,9}$/.test(s) ? s : /^\d{1,3}(?:,\d{2,3})*,\d{3}$/.test(s) || /^\d{1,3}(?: \d{3})+$/.test(s) ? s.replace(/[, ]/g, "") : "";
  return plain && plain.length <= 9 ? { value: Number(plain), unsure: raw.includes("?") } : { value: null, unsure: true };
}

/** The written total: "22850", "71,250/-" or "Total baki = 22850 taka". */
function totalOf(raw: string): number | null {
  const whole = khataMoney(raw).value;
  if (whole !== null) return whole;
  const numbers = latin(raw).match(/\d[\d,]*/g) ?? [];
  return numbers.length === 1 ? khataMoney(numbers[0].replace(/,+$/, "")).value : null;
}

/** A khata date, day first: 18/12/26, 18.12.2026, 18 Dec, or only "18" under
 *  a page headed "December 2026". The month and year come from the heading
 *  when a row leaves them out, never from today. */
export function khataDate(raw: string, heading = ""): string {
  const s = latin(raw).replace(/\?/g, "").replace(/\s+/g, " ").trim();
  if (!s) return "";
  const head = latin(heading), year = Number(/\b(20\d\d)\b/.exec(head)?.[1] ?? 0);
  const m = /^(\d{1,2}) ?[/.\- ] ?(\d{1,2})(?: ?[/.\- ] ?(\d{4}|\d{2}))?$/.exec(s);
  if (m) {
    const y = m[3] ? Number(m[3]) + (m[3].length === 2 ? 2000 : 0) : year;
    return y ? toISO(y, Number(m[2]), Number(m[1])) ?? "" : "";
  }
  if (/^\d{1,2}$/.test(s)) {
    const month = head.split(/[^\p{L}\p{M}]+/u).map((w) => w && year ? parseDateInput(`1 ${w} ${year}`) : null).find(Boolean);
    return month ? toISO(year, Number(month.slice(5, 7)), Number(s)) ?? "" : "";
  }
  return parseDateInput(s) ?? parseDateInput(s.replace(/[ ,'’]+(\d{2})$/, " 20$1")) ?? (year ? parseDateInput(`${s} ${year}`) : null) ?? "";
}

/** A day written without its year, on a page that runs over New Year or that
 *  is headed with another month: the year taken from the heading may be wrong. */
function yearIsGuess(raw: string, day: string, heading: string): boolean {
  if (khataDate(raw)) return false;
  const head = latin(heading), years = new Set(head.match(/\b20\d\d\b/g) ?? []);
  const months = head.split(/[^\p{L}\p{M}]+/u).map((w) => (w ? parseDateInput(`1 ${w} 2026`) : null)).filter((d) => d !== null).map((d) => d.slice(5, 7));
  return years.size > 1 || (months.length > 0 && !months.includes(day.slice(5, 7)));
}

const KEYS = ["ROWS", "BALANCE", "PAID", "BAKI", "SHOP", "ONE", "BILLNO", "DATE", "TOTAL", "TITLE", "NOTE"];
const FULL = ["BALANCE", "BAKI", "SHOP", "DATE"];
export const TOTAL_WORD = /^(?:grand\s+|sub\s*)?(?:total|sum)(?![\p{L}])|^(?:সর্ব)?মোট(?![\p{L}\p{M}])/iu;
/** "Same as above" is not a shop. Whose line it is, a person says. */
const DITTO = /^(?:ঐ|do|ditto|same|same as above)$/iu;
const TAGGED = /^([0-9০-৯]{1,3})\s*=\s*(.*)$/;
const blank = (s: string) => /^[-–—\s]*$/.test(s);

/** The reader's plain lines → a page. Columns that do not have the same
 *  number of cells are kept, but every row is then marked "lines": one
 *  skipped cell would put a shop's money on its neighbour. */
export function parseKhataText(text: string): KhataPage {
  const cols = new Map<string, string[]>(), notes: string[][] = [];
  let cur: string[] | null = null;
  for (const line of text.split(/\r?\n/)) {
    if (/^\s*```/.test(line)) continue;
    const m = /^\s*([A-Z]{3,7})\s*\|(.*)$/.exec(line);
    if (m && KEYS.includes(m[1])) {
      cur = m[2].split("|").map((f) => f.trim());
      if (m[1] === "NOTE") notes.push(cur); else if (!cols.has(m[1])) cols.set(m[1], cur);
    } else if (cur && line.trim()) cur.push(...line.split("|").map((f) => f.trim()));
  }
  // Now and then a column comes back as "6000, 2000, 1650". It is taken apart
  // only when that gives exactly the number of rows the reader counted, so
  // "6,000" or a name with a comma in it stays whole.
  const counted = Number(latin(cols.get("ROWS")?.[0] ?? "")) || 0;
  for (const [k, f] of cols) {
    if (f.length !== 1 || !(FULL.includes(k) || k === "PAID" || k === "BILLNO")) continue;
    const parts = f[0].split(/[,;]\s+|\t+/).map((x) => x.trim());
    if (parts.length > 1 && (parts.length === counted || parts.every((x) => TAGGED.test(x)))) cols.set(k, parts);
  }
  const tags = new Map([...cols].map(([k, f]) => [k, f.map((x) => TAGGED.exec(x))]));
  const isTagged = (k: string) => { const f = cols.get(k)!.filter((x) => !blank(x)); return f.length > 0 && f.every((x) => TAGGED.test(x)); };
  const highest = (k: string) => Math.max(...tags.get(k)!.map((t) => (t ? Number(latin(t[1])) : 0)));
  const lengths = FULL.filter((k) => cols.has(k)).map((k) => (isTagged(k) ? highest(k) : cols.get(k)!.length));
  const n = Math.min(KHATA_MAX_ROWS, [...new Set(lengths)].sort((a, b) => lengths.filter((x) => x === b).length - lengths.filter((x) => x === a).length || b - a)[0] ?? 0);
  let aligned = lengths.every((l) => l === n) && (!counted || counted === n);
  const column = (k: string): string[] => {
    const out: string[] = Array(n).fill(""), f = cols.get(k);
    if (!f || f.every(blank)) return out;
    if (isTagged(k)) for (const t of tags.get(k)!) { if (!t) continue; const at = Number(latin(t[1])); if (at >= 1 && at <= n && !out[at - 1]) out[at - 1] = t[2]; else aligned = false; }
    else { if (f.length !== n) aligned = false; f.slice(0, n).forEach((x, i) => { out[i] = x; }); }
    return out.map((x) => (blank(x) ? "" : x));
  };
  const [balance, paid, baki, shop, billNo, date] = ["BALANCE", "PAID", "BAKI", "SHOP", "BILLNO", "DATE"].map(column);
  const heading = clip((cols.get("TITLE") ?? []).filter((x) => !blank(x)).filter((x, i, a) => a.findIndex((y) => y.includes(x)) === i).join(" · "), 120);
  const oneShop = cleanShopName(cols.get("ONE")?.[0] ?? "");
  let total = totalOf(cols.get("TOTAL")?.join(" ") ?? "");
  const rows: KhataRow[] = [], goods: KhataNote[] = [];
  for (let i = 0; i < n; i++) {
    const b = khataMoney(baki[i]), p = khataMoney(paid[i]), l = khataMoney(balance[i]), name = cleanShopName(shop[i]);
    if (TOTAL_WORD.test(name)) { total ??= l.value ?? b.value; continue; }
    if (![baki, paid, balance, shop, date].some((c) => c[i])) continue;
    const day = khataDate(date[i], heading), noYear = !!day && !!heading && yearIsGuess(date[i], day, heading);
    // A page about one shop: its rows name goods, not shops. They become notes
    // and the shop stays open, so a person says once whose page it is.
    const other = !!oneShop && !!name && sameName(name) !== sameName(oneShop);
    if (other && b.value) goods.push({ name: "", text: clip(shop[i], KHATA_NOTE_CHARS), row: rows.length });
    rows.push({ date: day, shop: other ? "" : name || oneShop, billNo: clip(billNo[i].replace(/\?/g, ""), 40), baki: b.value, paid: p.value, balance: l.value,
      unsure: [...(date[i].includes("?") || noYear ? ["date"] : []), ...(shop[i].includes("?") && !other ? ["shop"] : []), ...(b.unsure ? ["baki"] : []), ...(p.unsure ? ["paid"] : []), ...(l.unsure ? ["balance"] : []), ...(billNo[i].includes("?") ? ["billNo"] : [])] as KhataField[] });
  }
  if (!aligned) for (const r of rows) r.unsure.push("lines");
  return { title: heading, oneShop, total, rows, notes: [...goods, ...notes.map((f) => noteOf(f, rows)).filter((x): x is KhataNote => x !== null)] };
}

const NAMED = /^[-–—•*\s]*(\S.{0,60}?)\s*(?:[-–—:]\s|\s[-–—:])\s*(\S.*)$/su;
const words = (s: string) => sameName(s).split(/[^\p{L}\p{M}\p{N}]+/u).filter(Boolean);
function noteOf(fields: string[], rows: KhataRow[]): KhataNote | null {
  let f = fields.filter((x) => !blank(x));
  // "Karim Traders - Sunday dibe" in one piece: a name only if it is a shop on this page.
  const m = f.length === 1 ? NAMED.exec(f[0]) : null, first = m ? words(m[1]) : [];
  if (m && first.length && rows.some((r) => first.every((w) => words(r.shop).includes(w)))) f = [m[1], m[2]];
  const name = f.length > 1 ? cleanShopName(f[0]) : "";
  let text = clip((f.length > 1 ? f.slice(1) : f).join(" "), KHATA_NOTE_CHARS).replace(/^[-–—•*.:\s]+/, "");
  if (name && sameName(text).startsWith(sameName(name))) text = text.slice(name.length).replace(/^[-–—:,\s]+/, "") || text;
  if (name && sameName(name) === sameName(text)) return { name: "", text, row: null };
  if (!text || (TOTAL_WORD.test(name || text) && /[0-9০-৯]/.test(text))) return null;
  // The note goes to a row only when one shop fits; with two, a person picks.
  const want = words(name), fits = want.length ? rows.map((r, i) => ({ i, shop: sameName(r.shop) })).filter(({ i }) => want.every((w) => words(rows[i].shop).includes(w))) : [];
  return { name, text, row: new Set(fits.map((x) => x.shop)).size === 1 ? (fits.filter(({ i }) => rows[i].baki).pop() ?? fits[fits.length - 1]).i : null };
}

type Money = Pick<KhataRow, "shop" | "baki" | "paid" | "balance">;
export type RowSum = { state: "adds_up" | "differs" | "no_balance"; expected: number; running: boolean };

/** Does each row's own arithmetic hold? Baki less Paid gives the Balance, or,
 *  on a page that carries a balance down, the shop's last balance does. */
export function rowSums(rows: Money[]): RowSum[] {
  const last = new Map<string, number>();
  return rows.map((r) => {
    const own = (r.baki ?? 0) - (r.paid ?? 0), key = sameName(r.shop), before = last.get(key);
    if (r.balance === null) return { state: "no_balance", expected: own, running: false };
    last.set(key, r.balance);
    if (own === r.balance) return { state: "adds_up", expected: own, running: false };
    if (before !== undefined && before + own === r.balance) return { state: "adds_up", expected: r.balance, running: true };
    return { state: "differs", expected: own, running: false };
  });
}

/** The rows added up, against the total written on the page. The written
 *  total may be of the balances or of the Baki column; either is a match. */
export function pageSum(rows: Money[], total: number | null): { state: "matches" | "differs" | "none"; owed: number; baki: number } {
  const sums = rowSums(rows), byShop = new Map<string, number>();
  rows.forEach((r, i) => {
    const k = sameName(r.shop), value = r.balance ?? sums[i].expected;
    byShop.set(k, sums[i].running ? value : (byShop.get(k) ?? 0) + value);
  });
  const owed = [...byShop.values()].reduce((a, b) => a + b, 0), baki = rows.reduce((a, r) => a + (r.baki ?? 0), 0);
  return { state: total === null ? "none" : total === owed || total === baki ? "matches" : "differs", owed, baki };
}

/** A khata has no bill numbers, and the ledger needs one. It is made from what
 *  the row says, so the same row read again gets the same number and is
 *  recognised instead of being added twice. */
export function khataBillNumber(date: string, shop: string, baki: number): string {
  let h = 0x811c9dc5;
  for (const c of `${date}|${sameName(shop)}|${baki}`) h = Math.imul(h ^ c.codePointAt(0)!, 0x01000193) >>> 0;
  const abc = "23456789ABCDEFGHJKMNPQRSTUVWXYZ";
  let tail = "";
  for (let i = 0; i < 4; i++) { tail += abc[h % abc.length]; h = Math.floor(h / abc.length); }
  return `KH-${date.slice(8, 10)}${date.slice(5, 7)}${date.slice(2, 4)}-${tail}`;
}

const KIND = /^(?:store|stores|traders?|enterprises?|shop|brothers|bros|general|bhandar|স্টোর|ট্রেডার্স|এন্টারপ্রাইজ|ব্রাদার্স|ভান্ডার)$/;
const BN_SOUND: Record<string, string> = Object.fromEntries("কk খk গg ঘg ঙn চc ছc জj ঝj ঞn টt ঠt ডd ঢd ণn তt থt দd ধd নn পp ফf বb ভb মm যj রr লl শs ষs সs হh ড়r ঢ়r ৎt ংn".normalize("NFC").split(" ").map((x) => [x.slice(0, -1), x.slice(-1)]));
/** The consonants of a name, the same for "রহিম স্টোর" and "Rahim Store". */
const sound = (s: string) => words(s).map((w) => (/[\u0980-\u09ff]/.test(w)
  ? w.replace(/[ডঢয]\u09bc|[\u0980-\u09ff]/g, (c) => BN_SOUND[c] ?? (/[০-৯]/.test(c) ? latin(c) : ""))
  : w.replace(/ph/g, "f").replace(/ch+/g, "c").replace(/([bdgjkst])h/g, "$1").replace(/ng/g, "n").replace(/[qk]/g, "k").replace(/z/g, "j").replace(/v/g, "b").replace(/[aeiouyw]/g, "")
).replace(/(.)\1+/g, "$1")).join(" ");
const bangla = (s: string) => /[\u0980-\u09ff]/.test(s);

/** Shops already in the list whose name is nearly this one, or the same name
 *  in the other script. Only a question
 *  for the person: "Rahim" and "Karim" are two shops, so the first letter has
 *  to agree, and an exact name asks nothing. */
export function nearShops(name: string, known: string[]): string[] {
  const own = sameName(name), core = (s: string) => { const w = words(s); return (w.filter((x) => !KIND.test(x)).join(" ") || w.join(" ")); };
  if (own.length < 3 || known.some((k) => sameName(k) === own)) return [];
  const a = core(name), said = sound(name);
  return known.filter((k) => { const b = core(k); if (bangla(k) !== bangla(name)) return said.replace(/ /g, "").length >= 3 && sound(k) === said; return b.length > 0 && a[0] === b[0] && (a === b || (Math.min(a.length, b.length) >= 4 && editDistance(a, b) <= (Math.min(a.length, b.length) >= 8 ? 2 : 1))); }).slice(0, 3);
}

/** Is this day possible for a line already written in a khata? */
export const khataDayProblem = (iso: string, today = dhakaTodayISO()): string | null =>
  !iso ? "no date" : iso > today ? "the date is in the future" : iso < `${Number(today.slice(0, 4)) - 10}` ? "the date is more than ten years ago" : null;
