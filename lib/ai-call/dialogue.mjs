// The conversation, as plain code. No model decides anything here: the
// retailer's words go in, the next sentence and (at the end) one outcome
// come out. An outcome is only ever a proposal, a claim or a request —
// never a payment, a confirmed promise or a ledger change.
import { amountFrom, garbledHalf, readAmount, readDate, readDay, vagueDay, valueKind, amountWords, dateWords, normal, MAX_SPOKEN } from "./bangla.mjs";

const has = (s, ...words) => { const n = ` ${normal(s).replace(/[।.,?!-]/g, " ").replace(/\s+/g, " ")} `; return words.some((w) => n.includes(normal(w))); };
const wordsOf = (s) => normal(s).match(/[\p{L}\p{M}]+|\d+/gu) ?? [];
const word = (s, ...words) => { const n = wordsOf(s); return words.some((w) => n.includes(normal(w))); };

/** Must be obeyed even from half a sentence. */
export const isProtective = (heard) => ["stop", "dispute", "human"].includes(readIntentFrom(heard));
export function readStop(s) {
  if (has(s, "stop calling", "ডোন্ট কল", "স্টপ কলিং") || /(do not|don'?t|never) (call|phone|contact)/i.test(s)) return true;
  // Any "phone/call ... don't" counts, in any verb form. Only "not now" is
  // a callback instead. Better to stop calling someone by mistake than to
  // miss a request to stop.
  const n = plain(s).replace(new RegExp(normal("এখন থেকে"), "g"), " ").replace(/\s+/g, " ").trim();
  // Chrome really heard "আর কখনো ফোন দিয়েন না" as "আর কখনো কোন দিন না".
  if (/আর কখনো .*না( |$)/.test(n)) return true;
  if (STOP_NOW.test(n)) return true;
  return (STOP_BN.test(n) || STOP_MORE.test(n)) && !(word(n, "এখন") && !word(n, "আর", "কখনো", "কখনোই", "এখনো"));
}
const plain = (s) => normal(s).replace(/[।.,?!-]/g, " ").replace(/\s+/g, " ").trim();
/** A pattern written in ordinary spelling, matched against plain(). */
const bn = (p) => new RegExp(normal(p));
// "ফোন দেওয়া বন্ধ করেন" is a request; "আমার ফোন বন্ধ ছিল" is not.
const STOP_NOW = bn("(ফোন|কল)( [^ ]+)? (করা|দেওয়া|দেয়া) বন্ধ (কর|কইর|রাখ|দেন)");
const STOP_MORE = bn("(ফোন|কল)( [^ ]+)? (করার|দেওয়ার|দেয়ার|দিবার)( আর)?( কোনো| কোন)? (দরকার|প্রয়োজন) (নাই|নেই)|(ফোন|কল) (দিতে|করতে) (মানা|নিষেধ)|(^| )(আর|যেন) (.* )?(ফোন|কল) (যেন )?না আস|(ফোন|কল) যেন না আস|(বিরক্ত|ডিস্টার্ব) (কর|কইর)[^ ]* না( |$)|(ফোন|কল)( [^ ]+)? (দিতে|করতে) হবে না( |$)|(ফোন|কল)( [^ ]+)? (করা|দেওয়া|দেয়া) (লাগবে|যাবে) না( |$)|(ফোন|কল)( [^ ]+)?( [^ ]+)? আর( [^ ]+)? (কর|কইর|দি|দে)[^ ]* না( |$)");
const STOP_BN = new RegExp(`(${["ফোন", "ফোনটোন", "কল", "যোগাযোগ"].map(normal).join("|")})( [^ ]+)? (${["কর", "কইর", "দিব", "দেব", "দিয", "দেন", "দিও", "দেয", "দিন", "দিমু"].map(normal).join("|")})[^ ]* ?(${normal("না")}|${normal("নাা")})( |$)`);
export function readIntent(s) {
  if (readStop(s)) return "stop";
  if (has(s, "মানুষের সাথে", "মানুষের সঙ্গে", "human", "real person", "কোনো লোকের সাথে") || (has(s, "ম্যানেজার") && !isManager(s))) return "human";
  if (has(s, "রং নাম্বার", "ভুল নাম্বার", "wrong number")) return "wrong_person";
  if (has(s, "ভুল বিল", "বিলটা ভুল", "বিল ভুল", "বিলে ভুল", "হিসাব মিলছে না", "হিসাবে ভুল", "হিসাব ভুল", "কম পেয়েছি", "কম এসেছে", "নষ্ট", "ভাঙা", "মাল পাইনি", "মাল পাই নাই", "মানি না", "এত টাকা হবে না", "wrong bill", "bill is wrong", "damaged", "short delivery") || MAAL_KOM.test(plain(s))) return "dispute";
  // What recognition really returned for "দিয়েছি" includes "দিচ্ছি"/"দিছি";
  // those count as "paid" only next to a clear past marker.
  const past = has(s, "আগেই", "গত সপ্তাহে", "গতকাল", "গত মাসে", "অলরেডি", "already", "লোকের হাতে", "yesterday", "last week") || (has(s, "নগদ") && !readDate(s, "2026-01-01")); // "নগদ দিচ্ছি শনিবার" is a plan
  if (saysPaid(s) || has(s, "পেমেন্ট করেছি", "পেমেন্ট করে দিয়েছি", "শোধ করেছি", "পেইড", "already paid", "i paid", "i have paid") || (past && (has(s, "দিচ্ছি") || (has(s, "পরিশোধ") && !willPay(s))))) return "paid";
  if (has(s, "পরে ফোন", "পরে কল", "পরে কথা", "ব্যস্ত", "বিকেলে কল", "বিকেলে ফোন", "সন্ধ্যায় কল", "সন্ধ্যায় ফোন", "call later", "call me later", "i am busy", "i'm busy")) return "callback";
  return null;
}
/** What the problem is about, in the retailer's own words. Two kinds at once,
 *  or no clear word, stays OTHER for a person to decide. */
const KINDS = [
  ["DAMAGED_OR_MISSING", (s) => has(s, "নষ্ট", "ভাঙা", "মাল পাইনি", "মাল পাই নাই", "কম পেয়েছি", "কম এসেছে", "damaged", "short delivery") || MAAL_KOM.test(plain(s))],
  ["RETURN", (s) => has(s, "ফেরত")],
  ["DUPLICATE_INVOICE", (s) => has(s, "দুইবার", "দুবার", "ডাবল বিল", "একই বিল")],
  ["WRONG_CHARGE", (s) => word(s, "দাম", "দর", "রেট", "price")],
  ["WRONG_AMOUNT", (s) => has(s, "হিসাব মিলছে না", "হিসাবে ভুল", "হিসাব ভুল", "এত টাকা হবে না")],
];
export function readProblem(s) { const k = KINDS.filter(([, test]) => test(s ?? "")); return k.length === 1 ? k[0][0] : "OTHER"; }
const PAID = new Set(["দিয়েছি", "দিয়েছিলাম", "দিছি", "দিছিলাম", "পাঠিয়েছি", "পাঠিয়েছিলাম", "পাঠাইছি"].map(normal)), NOT_MONEY = new Set(["কথা", "ফোন", "কল", "মাল", "ধার", "ফেরত"].map(normal));
/** "I have given": not "you had given", not "I gave my word", not "I have not yet". */
const saysPaid = (s) => { const w = wordsOf(s); return w.some((x, i) => PAID.has(x) && w[i + 1] !== normal("না") && !NOT_MONEY.has(w[i - 1]) && !w.slice(0, i).includes(normal("এখনো"))); };
const willPay = (s) => bn("(^| )(দিব|দেব|দিমু|করব|করমু)[^ ]*(?! না)( |$)").test(plain(s));
// "মাল কম বেচা হইছে" is about sales, not about a short delivery.
const MAAL_KOM = bn("মাল কম(?!( [^ ]+)? (বেচা|বিক্রি|সেল))");
/** "আমি ম্যানেজার": who they are, not a wish to speak with one. */
const isManager = (s) => bn("(^| )আমি( [^ ]+)?( [^ ]+)?( [^ ]+)? ম্যানেজার( |$)").test(plain(s)) && !has(s, "চাই", "সাথে", "সঙ্গে", "দেন", "দিন", "দিতে");
/** All guesses together: an opt-out in any guess counts, and so does a
 *  clear "I have paid" when the first guess only garbled the verb. */
export function readIntentFrom(heard) {
  if (heard.some(readStop)) return "stop";
  return readIntent(heard[0] ?? "") ?? (heard.slice(1).some((x) => readIntent(x) === "paid") ? "paid" : null);
}
/** Chrome wrote a real person's "জি" as "যে". Alone, or before another yes,
 *  that word means nothing else. */
const ji = (s) => plain(s).replace(bn("^(যে|জে|যি)(?= (হ্যাঁ|হা|জি|জ্বি|ভাই|ঠিক)( |$)|$)"), normal("জি"));
/** "নয়" before a money word is nine, not "is not". */
const NINE = bn("(^| )নয়(?= (হাজার|শো|শত|লাখ|টাকা))"), NO_MISTAKE = bn("(^| )ভুল( (হয়|আছে|তো|কিছু|লেখা))? ?(না|নাই|নেই|নি)( |$)");
/** true / false / null (unclear, or both said at once). */
export function readYesNo(s) {
  s = plain(ji(s)).replace(NINE, " ");
  if (NO_MISTAKE.test(s)) return null; // "কোনো ভুল নাই", "না, ভুল হয়নি": not a no, and not clearly a yes
  if (bn("^(জি|জ্বি|জে) না( |$)|(^| )ঠিক (হয় )?(না|নাই|নেই|নয়)( |$)").test(plain(s))) return false; // the polite "no", and "not right"
  const no = word(s, "না", "নয়", "ভুল", "no", "wrong", "নো") || has(s, "ঠিক না", "ঠিক নেই");
  const yes = word(s, "হ্যাঁ", "হা", "হ্যা", "হ্যাঁা", "জি", "জ্বি", "জ্বী", "হুম", "ঠিক", "ঠিকই", "সঠিক", "yes", "yeah", "correct", "right", "ok", "okay", "ওকে", "ইয়েস", "অবশ্যই", "হ", "ঠিকাছে");
  return yes === no ? null : yes;
}
const YES = new Set(["হ্যাঁ", "হা", "হ্যা", "হ্যাঁা", "হ", "জি", "জ্বি", "জ্বী", "হুম", "ঠিক", "ঠিকই", "ঠিকাছে", "সঠিক", "একদম", "অবশ্যই", "ওকে", "ইয়েস", "yes", "yeah", "correct", "right", "ok", "okay"].map(normal));
const FILLER = new Set(["আছে", "ভাই", "আপা", "ভাইয়া", "স্যার", "আচ্ছা", "ধন্যবাদ", "আমি", "টাকা", "দিয়ে", "দিয়া", "দিতে", "এটা", "এটাই", "এইটা", "এইটাই", "দিব", "দিবো", "দেব", "দেবো", "দিমু", "পারব", "পারবো", "ইনশাআল্লাহ", "ইনশাল্লাহ", "that", "is", "i", "will", "pay", "it"].map(normal));
/** A yes to the read-back and nothing else. Any word that could change the
 *  meaning ("অর্ধেক", "বুঝিনি", "আবার") makes it unclear, never a yes. */
export function readConfirm(s, amount, date, today) {
  s = ji(s);
  const w = wordsOf(plain(s).replace(bn("(কোনো |কোন )?(সমস্যা|অসুবিধা) (নাই|নেই)"), " ").replace(bn("(ঠিক|ঠিকই) (বলছেন|বলেছেন|শুনছেন|শুনেছেন|কইছেন)( |$)"), "$1 "));
  if (!w.some((x) => YES.has(x))) return false;
  const kinds = w.filter((x) => !YES.has(x) && !FILLER.has(x)).map(valueKind);
  if (kinds.includes(null)) return false;
  if (!kinds.length) return true;
  const a = readAmount(s), d = readDate(s, today);
  return (a !== null || d !== null) && (a === null ? !kinds.includes("amount") : a === amount) && (d === null ? !kinds.includes("date") : d === date);
}
const GREETING = new Set(["হ্যালো", "হেলো", "আসসালামু", "আলাইকুম", "আসসালামুয়ালাইকুম", "সালামালাইকুম", "ওয়ালাইকুম", "ওয়া", "আসসালাম", "সালাম", "ভাই", "hello", "hi"].map(normal));
const greeting = (s) => wordsOf(s).every((w) => GREETING.has(w));
const whoAsks = (s) => bn("(^| )(কে|কারা) (বলছেন|বলতেছেন|বলতাছেন|বলেন|আপনি|আপনারা|ফোন)|আপনি কে( |$)|(কোথা|কোথায়|কই) (থেকে|থেইকা)|who is").test(plain(s));
const again = (s) => bn("(^| )আবার (একটু )?(বল|কন)|(^| )আরেকবার|(কি|কী) (বললেন|বলছেন|বলেছেন|কইলেন|কইছেন)|(বুঝি|শুনি|বুঝলাম|শুনলাম)[^ ]* ?(না|নি|নাই)( |$)|বুঝতে (পারি|পারলাম|পারছি)[^ ]* ?(না|নি|নাই)?( |$)|শুনতে (পাই|পাচ্ছি|পেলাম)[^ ]* ?(না|নি|নাই)?( |$)|say again|pardon|repeat").test(plain(s));
const asksBalance = (s) => bn("কত( টাকা)? (বাকি|পান|পাবেন|পাওনা|হইছে|হয়েছে)|(বাকি|পাওনা) কত|কত টাকা দিতে হবে|how much").test(plain(s));
// "শনিবার দশ হাজার পারব না": what was refused is not an offer. What comes after it may be.
const REFUSED = bn("(^| )(সম্ভব না|(দেওয়া|দেয়া|দিতে) যাবে না|(পার|দিব|দেব|দিমু|হবে|হইব)[^ ]* ?না|টাকা( [^ ]+)? (নাই|নেই))( |$)");
// "এর বেশি পারব না" and "দেরি হবে না" take nothing back.
const HARMLESS = new RegExp(normal("(^| )(এর|এর চেয়ে|তার) বেশি( দিতে)? পারব[^ ]* না|(^| )(পুরাটা|পুরোটা|সবটা|সব টাকা|পুরা টাকা)( দিতে)? পারব[^ ]* না|(সমস্যা|দেরি|অসুবিধা) হবে না|(^| )এখন( হাতে)? টাকা (নাই|নেই)(?= |$)"), "g");
function offered(s) { let n = plain(s).replace(HARMLESS, " ").replace(/\s+/g, " ").trim(), m; while ((m = REFUSED.exec(n))) n = n.slice(m.index + m[0].length); return n; }
const ALL_OF_IT = bn("(^| )(পুরাটা|পুরোটা|পুরাটাই|পুরোটাই|সবটা|সবটাই|সব টাকা|সবটাকা|পুরা টাকা|পুরো টাকা|সম্পূর্ণ|all of it|full amount)(?! (না|নয়))( |$)");
const vague = (s) => has(s, "হয়তো", "হয়ত", "দেখি", "মনে হয়", "জানি না", "বলতে পারছি না", "চেষ্টা করব", "maybe", "not sure", "পারি কিনা", "পারি কি না");

/** One date from all the guesses: the first, or one the others agree on. */
function dateFrom(heard, today) {
  if (readDay(heard[0], today).unclear) return null; // "২৫ বা ২৬": a shorter guess may not settle it
  const all = heard.map((h) => readDate(h, today)); if (all[0]) return all[0];
  const rest = [...new Set(all.filter(Boolean))]; return rest.length === 1 ? rest[0] : null;
}

const SELF = new Set(["মালিক", "আমি", "আমিই", "বলছি", "বলতেছি", "বলেন", "বলুন", "নিজেই", "দোকানের", "দোকান", "এর", "হিসাব", "হিসাবের", "দায়িত্বে", "দেখি", "রাখি", "আছি", "ম্যানেজার", "প্রোপাইটার", "owner", "speaking", "manager", "the", "am", "yes"].map(normal));
const ABSENT = new Set(["মালিকের", "মালিককে", "উনি", "তিনি", "বাইরে", "বাজারে", "বাড়িতে", "গেছে", "গেছেন", "গেছিল", "আসবে", "আসবেন", "আসলে", "ঘুমায়", "ঘুমাচ্ছে", "ঘুমে", "নামাজে", "দিচ্ছি", "ধরেন", "ছেলে", "মেয়ে", "ভাই", "বউ", "স্ত্রী", "কর্মচারী", "কাকে", "কোন", "মারা", "না", "নাই", "নেই", "নি"].map(normal));
/** Is this the owner, or the person who keeps the accounts? The bill is told
 *  only to a yes made of nothing but yes-words, or to "আমি মালিক". */
export function readIdentity(s, shop) {
  s = ji(s);
  const w = wordsOf(s), names = wordsOf(shop), own = (x) => names.some((n) => x === n || x === n + normal("ের") || x === n + normal("র"));
  if (word(s, "নাই", "নেই", "নি")) return word(s, "মালিক") ? false : null;
  if (bn("(^| )(আমি|আমিই)( তো)?( এই)?( দোকানের| নিজেই| নতুন)? মালিক(?! (ছিলাম|নই|পক্ষের|এর|হলে))( |$)").test(plain(s)) && !w.some((x) => ABSENT.has(x) && x !== normal("ভাই"))) return true;
  if (readYesNo(s) === false) return false;
  const yes = w.some((x) => YES.has(x)) || word(s, "মালিক", "বলছি", "speaking") || isManager(s) || bn("(^| )(দায়িত্বে আছি|হিসাব (রাখি|দেখি))( |$)").test(plain(s));
  return yes && w.every((x) => YES.has(x) || FILLER.has(x) || GREETING.has(x) || SELF.has(x) || own(x)) ? true : null;
}

// --- "Did you give this cash?" ---
const CASH_WORDS = new Set(["নগদ", "ক্যাশ", "তো", "সেদিন", "তাকে", "ওনাকে", "উনাকে", "আমরা", "cash", "gave", "given", "have"].map(normal));
const DID_NOT_GIVE = bn("(^| )(দি|দেই|দেয়|দেও)[^ ]* ?(নি|নাই|নেই)( |$)|did not (give|pay)|didn't (give|pay)|gave nothing");
const NONE_OF_IT = new Set(["কোনো", "কোন", "কিছু", "কিছুই", "টাকা", "টাকাই", "আমি", "না", "ভাই", "এই", "হ্যাঁ", "জি", "i", "did", "not", "didn't", "give", "pay", "any", "money", "nothing", "no"].map(normal));
/** "I gave nothing". "এত টাকা দিইনি" (not that much) is only a no. */
export const gaveNothing = (s) => DID_NOT_GIVE.test(plain(s)) && wordsOf(plain(s).replace(DID_NOT_GIVE, " ")).every((x) => NONE_OF_IT.has(x) || CASH_WORDS.has(x));
/** Money still to come: "দেব", "দিতে পারব". Not cash that was given. */
const later = (s) => willPay(s) || bn("(^| )(পারব|পারমু)").test(plain(s)) || /\bwill\b/i.test(s);
/** "আট হাজারই": the stress on a word changes no number. */
const STRESS = new RegExp(normal("(হাজার|শো|লাখ|টাকা)ই(?= |$|[।,.])"), "g"), unstressed = (s) => normal(s).replace(STRESS, "$1");
/** Yes, this amount was given, and nothing else that could change it. */
function agreesGiven(s, amount, today) {
  if (DID_NOT_GIVE.test(plain(s)) || later(s)) return false;
  const rest = wordsOf(ji(s)).filter((x) => !PAID.has(x) && !CASH_WORDS.has(x)).join(" ");
  return readConfirm(saysPaid(s) ? `${rest} yes` : rest, amount, null, today);
}
/** Chrome writes a spoken "দিয়েছি" (gave) as "দিচ্ছি" (giving). That counts only
 *  when another guess says "gave" outright, and never when any guess is a no. */
function heardGiven(heard, amount, today) {
  if (heard.some((h) => readYesNo(h) === false || DID_NOT_GIVE.test(plain(h)))) return false;
  if (heard.some((h) => ![null, amount].includes(readAmount(h)))) return false; // 8,000 or 18,000? Not a guess to make
  if (agreesGiven(heard[0], amount, today)) return true;
  return agreesGiven(normal(heard[0]).replace(bn("দিচ্ছি"), normal("দিয়েছি")), amount, today) && heard.slice(1).some((h) => saysPaid(h) && agreesGiven(h, amount, today));
}
/** Problems with the goods or the bill itself, not with this cash. */
export const OTHER_PROBLEM = ["DAMAGED_OR_MISSING", "RETURN", "DUPLICATE_INVOICE", "WRONG_CHARGE"];

const heardLast = (lines) => lines.filter((l) => l.who === "retailer" && l.text).at(-1)?.text ?? null;
const TRIES = 3;
export class Dialogue {
  /** bill: { distributor, shop, number, balance, today, latestDate }, or to
   *  check a cash entry { kind: "cash", distributor, shop, number, cash,
   *  cashDay, today }. That call asks for no money and no date. */
  constructor(bill) {
    this.bill = bill; this.step = "identity"; this.amount = null; this.date = null; this.tries = 0; this.silent = 0; this.asides = 0; this.done = null; this.lines = [];
    this.denied = null; this.no = false; // their words about the cash entry, and whether they clearly said it is wrong
  }
  #say(text) { this.lines.push({ who: "ai", text }); return { say: text, end: this.done !== null }; }
  #finish(outcome, text, extra = {}) {
    this.done = { outcome, amount: null, date: null, needsReview: true, ...extra };
    return this.#say(text);
  }
  start() {
    const b = this.bill;
    return this.#say(`আসসালামু আলাইকুম। আমি ডিউমেটের স্বয়ংক্রিয় এআই সহকারী। ${b.distributor} এর পক্ষ থেকে বলছি। আপনি কি ${b.shop} এর মালিক, অথবা হিসাবের দায়িত্বে আছেন?`);
  }
  #retry(text) {
    if (++this.tries >= TRIES && this.no) return this.#cashDiffers(null);
    if (this.tries >= TRIES) return this.#finish("unclear", "দুঃখিত, আমি ঠিকমতো বুঝতে পারছি না। একজন মানুষ আপনার সাথে যোগাযোগ করবেন। ধন্যবাদ।");
    return this.#say(text);
  }
  /** Greetings, "who is this?" and "say it again" are answered without using
   *  up a try, but only twice, so every call still ends. */
  #aside(text) { return ++this.asides <= 2 ? this.#say(text) : this.#retry(text); }
  #readBack() {
    const late = this.date > this.bill.latestDate ? ` ${amountWords(Number(this.date.slice(0, 4)))} সাল,` : "";
    return `আমি শুনেছি, আপনি ${dateWords(this.date)},${late} ${amountWords(this.amount)} টাকা দেবেন। এটা কি ঠিক?`;
  }
  /** Where the conversation is now, as one question. */
  #question() {
    if (this.step === "identity") return `আপনি কি ${this.bill.shop} এর মালিক, অথবা হিসাবের দায়িত্বে আছেন?`;
    if (this.step === "readback") return this.#readBack();
    if (this.bill.kind === "cash") return this.step === "cash" ? this.#cashEntry() : this.step === "given" ? "সেদিন কত টাকা নগদ দিয়েছেন? কিছু না দিয়ে থাকলে বলুন, টাকা দিইনি।" : this.#givenBack();
    return this.amount === null && this.date === null ? `আপনার বিলে ${amountWords(this.bill.balance)} টাকা বাকি আছে। আপনি কত টাকা, আর কোন দিন দিতে পারবেন?`
      : this.amount === null ? "কত টাকা দিতে পারবেন?" : `${amountWords(this.amount)} টাকা কোন দিন দেবেন?`;
  }
  #next() {
    if (this.amount === null && this.date === null) return this.#say("আপনি কত টাকা, আর কোন দিন দিতে পারবেন?");
    if (this.amount === null) return this.#say("কত টাকা দিতে পারবেন?");
    if (this.date === null) return this.#say(`${amountWords(this.amount)} টাকা কোন দিন দেবেন?`);
    this.step = "readback";
    return this.#say(this.#readBack());
  }
  #cashEntry() {
    const b = this.bill;
    return `আমাদের খাতায় ${dateWords(b.cashDay)} লেখা হয়েছে, আপনার ${b.number ? `${b.number} নম্বর ` : ""}বিলে আপনি ${amountWords(b.cash)} টাকা নগদ দিয়েছেন। এটা কি ঠিক?`;
  }
  #givenBack() { return this.amount === 0 ? "আমি শুনেছি, আপনি কোনো টাকা দেননি। এটা কি ঠিক?" : `আমি শুনেছি, আপনি ${amountWords(this.amount)} টাকা নগদ দিয়েছেন। এটা কি ঠিক?`; }
  /** given: what they say they gave, read back and confirmed; 0 is nothing,
   *  null is "not right" with no clear amount. A person decides. */
  #cashDiffers(given) {
    return this.#finish("dispute", `ধন্যবাদ। আপনার কথা লিখে রাখলাম${given ? `, ${amountWords(given)} টাকা` : ""}। একজন মানুষ দেখবেন। ততক্ষণ এই বিলের টাকা চাওয়া হবে না।`,
      { amount: given || null, given, words: this.denied });
  }
  /** Their answer about one cash entry. A yes is their word, not a payment:
   *  only the owner confirms cash. Another amount is always read back first. */
  #hearCash(heard, intent) {
    const own = heard[0]; heard = heard.map(unstressed);
    const s = heard[0], cash = this.bill.cash, today = this.bill.today;
    if (intent === "dispute" && OTHER_PROBLEM.includes(readProblem(s)))
      return this.#finish("dispute", "ঠিক আছে, আপনার সমস্যাটি লিখে রাখলাম। একজন মানুষ দেখবেন। ততক্ষণ এই বিলের টাকা চাওয়া হবে না। ধন্যবাদ।", { words: own });
    if (again(s) || asksBalance(s)) return this.#aside(this.#question());
    const amount = amountFrom(heard), nothing = gaveNothing(s), refused = DID_NOT_GIVE.test(plain(s));
    if (this.step !== "givenback" && (refused || (readYesNo(s) === false && amount !== cash))) this.no = true;
    if (vague(s) || (later(s) && !saysPaid(s) && !refused)) return this.#retry(`এই ফোন টাকা চাওয়ার জন্য নয়। ${this.#question()}`);
    if (this.step === "givenback") {
      const sure = this.amount === 0 ? nothing || (amount === null && !later(s) && readConfirm(s, 0, null, today) && !heard.some((h) => readYesNo(h) === false)) : amount === null || amount === this.amount ? heardGiven(heard, this.amount, today) : false;
      if (sure && !garbledHalf(heard)) {
        if (this.amount !== cash) return this.#cashDiffers(this.amount);
        return this.#cashAgreed();
      }
      if (amount !== null && amount !== this.amount && !refused) { this.denied = own; return this.#given(amount); }
      if (this.amount === 0) return this.#retry("টাকা না দিয়ে থাকলে বলুন, টাকা দিইনি। দিয়ে থাকলে বলুন, কত টাকা।"); // a bare "না" can mean both
      if (readYesNo(s) !== false && !refused) return this.#retry(`${amountWords(this.amount)} টাকা দিয়েছেন। ঠিক থাকলে হ্যাঁ বলুন, ভুল হলে না বলুন।`);
      this.amount = null; this.step = "given";
      return this.#retry("ঠিক আছে, আবার বলুন। সেদিন কত টাকা নগদ দিয়েছেন?");
    }
    if (nothing) { this.denied = own; return this.#given(0); }
    if (amount !== null && refused) { this.denied ??= own; this.step = "given"; return this.#retry("সেদিন কত টাকা নগদ দিয়েছেন? শুধু টাকার পরিমাণটা বলুন।"); } // "দশ হাজার দিইনি" is not ten thousand given
    const half = amount === null ? garbledHalf(heard) : null;
    if (half) return this.#retry(`ঠিকমতো শুনতে পাইনি। ${amountWords(half * 1000)}, নাকি ${amountWords(half * 1000 + 500)} টাকা?`);
    if (this.step === "cash") {
      if (amount === null || amount === cash) {
        if (heardGiven(heard, cash, today)) return this.#cashAgreed();
        if (amount === null && (readYesNo(s) === false || refused || intent === "dispute")) {
          this.denied = own; this.no = true; this.step = "given";
          return this.#say(`ঠিক আছে। ${this.#question()}`);
        }
        return this.#retry(`দুঃখিত, বুঝতে পারিনি। খাতায় লেখা আছে ${amountWords(cash)} টাকা। ঠিক থাকলে হ্যাঁ বলুন, ভুল হলে না বলুন।`);
      }
      this.denied = own;
    }
    if (amount === null && heardGiven(heard, cash, today)) { this.no = false; this.denied = null; this.step = "cash"; return this.#retry(this.#cashEntry()); } // "yes" to "how much?": ask about the entry once more
    if (amount === null) return this.#retry("দুঃখিত, টাকার পরিমাণটা বুঝতে পারিনি। সেদিন কত টাকা নগদ দিয়েছেন?");
    if (this.step === "given") this.denied = own; // the words that hold the amount
    return this.#given(amount);
  }
  #given(amount) {
    if (amount > MAX_SPOKEN || amount < 0) return this.#retry("দুঃখিত, টাকার পরিমাণটা বুঝতে পারিনি। আবার বলুন, কত টাকা?");
    if (this.step === "givenback" && ++this.tries >= TRIES) return this.#retry("");
    this.amount = amount; this.step = "givenback";
    return this.#say(this.#givenBack());
  }
  #cashAgreed() { return this.#finish("payment_reported", `ধন্যবাদ, লিখে রাখলাম। ${this.bill.distributor} টাকা মিলিয়ে দেখবে। ভালো থাকবেন।`, { amount: this.bill.cash, given: this.bill.cash, words: heardLast(this.lines) }); }
  silence() {
    if (this.done) return { say: null, end: true };
    this.lines.push({ who: "retailer", text: "", silent: true });
    if (++this.silent >= 3) return this.#finish("no_response", "আপনার কথা শুনতে পাচ্ছি না। আমরা পরে যোগাযোগ করব। ধন্যবাদ।");
    return this.#say("দুঃখিত, শুনতে পাইনি। আবার একটু বলবেন?");
  }
  /** heard: the recogniser's guesses, best first. */
  hear(heard) {
    if (this.done) return { say: null, end: true };
    heard = heard.map((x) => String(x).trim()).filter(Boolean);
    if (!heard.length) return this.silence();
    this.silent = 0;
    const s = heard[0], line = { who: "retailer", text: s, alternatives: heard.slice(1) };
    this.lines.push(line);
    const intent = readIntentFrom(heard);
    line.intent = intent;
    if (intent === "stop") return this.#finish("contact_declined", "ঠিক আছে, আমরা আর ফোন করব না। ধন্যবাদ।", { needsReview: false });
    if (intent === "human") return this.#finish("human_requested", "ঠিক আছে। একজন মানুষ আপনার সাথে যোগাযোগ করবেন। ধন্যবাদ।");
    if (intent === "callback") return this.#finish("callback_requested", "ঠিক আছে, পরে যোগাযোগ করা হবে। ধন্যবাদ।");
    if (intent === "wrong_person") return this.#finish("wrong_person", "দুঃখিত, বিরক্ত করার জন্য। ধন্যবাদ।");
    if (greeting(s)) return this.#aside(this.#question());
    if (whoAsks(s)) return this.#aside(`আমি একটি স্বয়ংক্রিয় এআই সহকারী, ${this.bill.distributor} এর পক্ষ থেকে বলছি। ${this.#question()}`);
    if (this.step === "identity") {
      if (again(s)) return this.#aside(this.#question());
      const yn = readIdentity(s, this.bill.shop);
      if (yn === true) {
        this.step = this.bill.kind === "cash" ? "cash" : "collect"; this.tries = 0;
        if (this.step === "cash") return this.#say(`ধন্যবাদ। এই ফোন টাকা চাওয়ার জন্য নয়, শুধু একটা হিসাব মেলাতে। ${this.#cashEntry()}`);
        return this.#say(`ধন্যবাদ। আপনার ${this.bill.number ? `${this.bill.number} নম্বর ` : ""}বিলে ${amountWords(this.bill.balance)} টাকা বাকি আছে। আপনি কত টাকা, আর কোন দিন দিতে পারবেন?`);
      }
      if (yn === false) return this.#finish("wrong_person", "ঠিক আছে, আমরা পরে যোগাযোগ করব। ধন্যবাদ।"); // nothing about the bill is said
      return this.#retry("দুঃখিত, বুঝতে পারিনি। আপনি কি মালিক, অথবা হিসাবের দায়িত্বে আছেন? হ্যাঁ, অথবা না বলুন।");
    }
    if (this.bill.kind === "cash") return this.#hearCash(heard, intent);
    const offers = heard.map(offered), said = amountFrom(intent ? heard : offers);
    const amount = said === null && !intent && ALL_OF_IT.test(offers[0]) && !garbledHalf(heard) ? this.bill.balance : said;
    if (intent === "dispute") return this.#finish("dispute", "ঠিক আছে, আপনার সমস্যাটি লিখে রাখলাম। একজন মানুষ দেখবেন। ততক্ষণ এই বিলের টাকা চাওয়া হবে না। ধন্যবাদ।", { amount: said > 0 && said <= 1e8 ? said : null, words: s });
    if (intent === "paid" && willPay(s)) return this.#retry("আপনি কি টাকা আগে দিয়েছেন, নাকি পরে দেবেন? পরে দিলে শুধু কত টাকা, আর কোন দিন, সেটা বলুন।"); // both at once: neither is kept
    if (intent === "paid") return this.#finish("payment_reported", "ধন্যবাদ। আপনি টাকা দিয়েছেন, সেটা লিখে রাখলাম। হিসাব মিলিয়ে দেখা হবে।", { amount, words: s });
    const date = dateFrom(offers, this.bill.today);
    if (amount === null && date === null && (again(s) || asksBalance(s))) return this.#aside(this.#question());
    if (this.step === "readback") {
      const yn = readYesNo(s);
      const changed = (amount !== null && amount !== this.amount) || (date !== null && date !== this.date);
      if (!changed && !vague(s) && !garbledHalf(heard) && readConfirm(s, this.amount, this.date, this.bill.today) && !heard.some((h) => readYesNo(h) === false)) {
        const late = this.date > this.bill.latestDate;
        return this.#finish("proposal", "ধন্যবাদ। এটা এখন একটি প্রস্তাব। পরে আপনি লিংকে নিশ্চিত করবেন। ভালো থাকবেন।", { amount: this.amount, date: this.date, late, readBackConfirmed: true });
      }
      if (!changed && yn !== false) return this.#retry(`${dateWords(this.date)}, ${amountWords(this.amount)} টাকা। ঠিক থাকলে হ্যাঁ বলুন, ভুল হলে না বলুন।`);
      // "No" throws away what was not said again, so a wrong half can never survive.
      if (!changed) { this.amount = null; this.date = null; }
      this.step = "collect";
      if (!changed) return this.#retry("ঠিক আছে, আবার বলুন। কত টাকা, আর কোন দিন?");
      if (++this.tries >= TRIES + 1) return this.#retry("");
    }
    if (vague(s)) return this.#retry("নিশ্চিত একটা টাকার পরিমাণ আর দিন বলতে পারবেন? না পারলে, বলুন, পরে ফোন করেন।");
    const half = amount === null ? garbledHalf(heard) : null;
    if (half) {
      if (date) this.date = date;
      return this.#retry(`ঠিকমতো শুনতে পাইনি। ${amountWords(half * 1000)}, নাকি ${amountWords(half * 1000 + 500)} টাকা?`);
    }
    const before = [this.amount, this.date];
    if (amount !== null) {
      if (amount > this.bill.balance) return this.#retry(`বিলে বাকি আছে ${amountWords(this.bill.balance)} টাকা। এর মধ্যে কত টাকা দেবেন?`);
      this.amount = amount;
    }
    if (date !== null) this.date = date;
    if (before[0] === this.amount && before[1] === this.date) {
      if (REFUSED.test(plain(s))) return this.#retry("ঠিক আছে। তাহলে কত টাকা, আর কোন দিন পারবেন?");
      if (this.date === null && vagueDay(s)) return this.#retry("নির্দিষ্ট দিনটা বলুন। কত তারিখে দেবেন?");
      return this.#retry(this.amount === null ? "দুঃখিত, টাকার পরিমাণটা বুঝতে পারিনি। আবার বলুন, কত টাকা?" : "দুঃখিত, দিনটা বুঝতে পারিনি। কোন দিন, বা কত তারিখ?");
    }
    if (this.date === null && vagueDay(s)) return this.#say(`${amountWords(this.amount)} টাকা কত তারিখে দেবেন?`);
    return this.#next();
  }
  hangup() {
    if (!this.done) this.done = { outcome: "hung_up", amount: null, date: null, needsReview: true, unconfirmed: this.amount || this.date ? { amount: this.amount, date: this.date } : undefined };
    return this.done;
  }
}
