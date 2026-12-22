// The conversation, as plain code. No model decides anything here: the
// retailer's words go in, the next sentence and (at the end) one outcome
// come out. An outcome is only ever a proposal, a claim or a request —
// never a payment, a confirmed promise or a ledger change.
import { amountFrom, garbledHalf, readDate, amountWords, dateWords, normal } from "./bangla.mjs";

const has = (s, ...words) => { const n = ` ${normal(s).replace(/[।.,?!-]/g, " ").replace(/\s+/g, " ")} `; return words.some((w) => n.includes(normal(w))); };
const word = (s, ...words) => { const n = normal(s).match(/[\p{L}\p{M}]+/gu) ?? []; return words.some((w) => n.includes(normal(w))); };

export function readStop(s) {
  if (has(s, "stop calling", "ডোন্ট কল", "স্টপ কলিং") || /(do not|don'?t|never) (call|phone|contact)/i.test(s)) return true;
  // Any "phone/call ... don't" counts, in any verb form. Only "not now" is
  // a callback instead. Better to stop calling someone by mistake than to
  // miss a request to stop.
  const n = normal(s).replace(/[।.,?!]/g, " ").replace(/\s+/g, " ");
  // Chrome really heard "আর কখনো ফোন দিয়েন না" as "আর কখনো কোন দিন না".
  if (/আর কখনো .*না( |$)/.test(n)) return true;
  return STOP_BN.test(n) && !n.includes(normal("এখন"));
}
const STOP_BN = new RegExp(`(${["ফোন", "ফোনটোন", "কল", "যোগাযোগ"].map(normal).join("|")})( [^ ]+)? (${["কর", "কইর", "দিব", "দেব", "দিয", "দেন", "দিও", "দেয", "দিন", "দিমু"].map(normal).join("|")})[^ ]* ?(${normal("না")}|${normal("নাা")})( |$)`);
export function readIntent(s) {
  if (readStop(s)) return "stop";
  if (has(s, "মানুষের সাথে", "মানুষের সঙ্গে", "ম্যানেজার", "human", "real person", "কোনো লোকের সাথে")) return "human";
  if (has(s, "রং নাম্বার", "ভুল নাম্বার", "wrong number")) return "wrong_person";
  if (has(s, "ভুল বিল", "বিলটা ভুল", "বিল ভুল", "বিলে ভুল", "হিসাব মিলছে না", "হিসাবে ভুল", "হিসাব ভুল", "মাল কম", "কম পেয়েছি", "কম এসেছে", "নষ্ট", "ভাঙা", "মাল পাইনি", "মাল পাই নাই", "মানি না", "এত টাকা হবে না", "wrong bill", "bill is wrong", "damaged", "short delivery")) return "dispute";
  // What recognition really returned for "দিয়েছি" includes "দিচ্ছি"/"দিছি";
  // those count as "paid" only next to a clear past marker.
  const past = has(s, "আগেই", "গত সপ্তাহে", "গতকাল", "গত মাসে", "নগদ", "অলরেডি", "already", "লোকের হাতে", "yesterday", "last week");
  if (has(s, "দিয়ে দিয়েছি", "দিয়েছি", "দিছি", "পাঠিয়েছি", "পেমেন্ট করেছি", "পেমেন্ট করে দিয়েছি", "শোধ করেছি", "পেইড", "already paid", "i paid", "i have paid", "আগেই দিয়েছি") || (past && has(s, "দিচ্ছি", "পরিশোধ"))) return "paid";
  if (has(s, "পরে ফোন", "পরে কল", "পরে কথা", "ব্যস্ত", "বিকেলে কল", "বিকেলে ফোন", "সন্ধ্যায় কল", "সন্ধ্যায় ফোন", "call later", "call me later", "i am busy", "i'm busy")) return "callback";
  return null;
}
/** All guesses together: an opt-out in any guess counts, and so does a
 *  clear "I have paid" when the first guess only garbled the verb. */
export function readIntentFrom(heard) {
  if (heard.some(readStop)) return "stop";
  return readIntent(heard[0] ?? "") ?? (heard.slice(1).some((x) => readIntent(x) === "paid") ? "paid" : null);
}
/** true / false / null (unclear, or both said at once). */
export function readYesNo(s) {
  const no = word(s, "না", "নয়", "ভুল", "no", "wrong", "নো") || has(s, "ঠিক না", "ঠিক নেই");
  const yes = word(s, "হ্যাঁ", "হা", "হ্যা", "হ্যাঁা", "জি", "জ্বি", "জ্বী", "হুম", "ঠিক", "yes", "yeah", "correct", "right", "ok", "okay", "ওকে", "ইয়েস", "অবশ্যই");
  return yes === no ? null : yes;
}
const vague = (s) => has(s, "হয়তো", "হয়ত", "দেখি", "মনে হয়", "জানি না", "বলতে পারছি না", "চেষ্টা করব", "maybe", "not sure", "পারি কিনা", "পারি কি না");

/** One date from all the guesses: the first, or one the others agree on. */
function dateFrom(heard, today) {
  const all = heard.map((h) => readDate(h, today)); if (all[0]) return all[0];
  const rest = [...new Set(all.filter(Boolean))]; return rest.length === 1 ? rest[0] : null;
}

const TRIES = 3;
export class Dialogue {
  /** bill: { distributor, shop, number, balance, today, latestDate } */
  constructor(bill) {
    this.bill = bill; this.step = "identity"; this.amount = null; this.date = null; this.tries = 0; this.silent = 0; this.done = null; this.lines = [];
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
    if (++this.tries >= TRIES) return this.#finish("unclear", "দুঃখিত, আমি ঠিকমতো বুঝতে পারছি না। একজন মানুষ আপনার সাথে যোগাযোগ করবেন। ধন্যবাদ।");
    return this.#say(text);
  }
  #next() {
    if (this.amount === null && this.date === null) return this.#say("আপনি কত টাকা, আর কোন দিন দিতে পারবেন?");
    if (this.amount === null) return this.#say("কত টাকা দিতে পারবেন?");
    if (this.date === null) return this.#say(`${amountWords(this.amount)} টাকা কোন দিন দেবেন?`);
    this.step = "readback";
    return this.#say(`আমি শুনেছি, আপনি ${dateWords(this.date)}, ${amountWords(this.amount)} টাকা দেবেন। এটা কি ঠিক?`);
  }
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
    if (this.step === "identity") {
      const yn = readYesNo(s) ?? (has(s, "বলছি", "বলেন", "speaking") ? true : null);
      if (yn === true) {
        this.step = "collect"; this.tries = 0;
        return this.#say(`ধন্যবাদ। আপনার ${this.bill.number ? `${this.bill.number} নম্বর ` : ""}বিলে ${amountWords(this.bill.balance)} টাকা বাকি আছে। আপনি কত টাকা, আর কোন দিন দিতে পারবেন?`);
      }
      if (yn === false) return this.#finish("wrong_person", "ঠিক আছে, আমরা পরে যোগাযোগ করব। ধন্যবাদ।"); // nothing about the bill is said
      return this.#retry("দুঃখিত, বুঝতে পারিনি। আপনি কি মালিক, অথবা হিসাবের দায়িত্বে আছেন? হ্যাঁ, অথবা না বলুন।");
    }
    const amount = amountFrom(heard);
    if (intent === "dispute") return this.#finish("dispute", "ঠিক আছে, আপনার সমস্যাটি লিখে রাখলাম। একজন মানুষ দেখবেন। ততক্ষণ এই বিলের টাকা চাওয়া হবে না। ধন্যবাদ।", { words: s });
    if (intent === "paid") return this.#finish("payment_reported", "ধন্যবাদ। আপনি টাকা দিয়েছেন, সেটা লিখে রাখলাম। হিসাব মিলিয়ে দেখা হবে।", { amount, words: s });
    const date = dateFrom(heard, this.bill.today);
    if (this.step === "readback") {
      const yn = readYesNo(s);
      const changed = (amount !== null && amount !== this.amount) || (date !== null && date !== this.date);
      if (yn === true && !changed && !vague(s) && !garbledHalf(heard)) {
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
      return this.#retry(this.amount === null ? "দুঃখিত, টাকার পরিমাণটা বুঝতে পারিনি। আবার বলুন, কত টাকা?" : "দুঃখিত, দিনটা বুঝতে পারিনি। কোন দিন, বা কত তারিখ?");
    }
    return this.#next();
  }
  hangup() {
    if (!this.done) this.done = { outcome: "hung_up", amount: null, date: null, needsReview: true, unconfirmed: this.amount || this.date ? { amount: this.amount, date: this.date } : undefined };
    return this.done;
  }
}
