// The call brain, shared by the browser demo (/api/call/respond) and the
// real phone call (/api/call/twiml). One place builds the distributor-rules
// system prompt and parses the model's [PROMISE:…] / [DISPUTE] / [NONE]
// marker, so the phone call negotiates inside exactly the same rules as
// the browser demo. Nothing in here touches Twilio or the network except
// the Groq call itself.
import {
  listInvoices,
  listShops,
  getPermissions,
  setPermission,
  lockPromiseAtomic,
  paidTotalForInvoice,
  type InvoiceRow,
  type ShopRow,
} from "./db.ts";
import { canAskPayment, validatePromiseAmount, validatePromiseDate, addDaysISO } from "./rules.ts";
import { dhakaTodayISO } from "./dates.ts";
import { groqChat } from "./groq.ts";

export interface CallTurn {
  role: "assistant" | "user";
  content: string;
}

export type CallAction =
  | { type: "NONE" }
  | { type: "PROMISE"; date: string; amount?: number }
  | { type: "DISPUTE"; detail?: string }
  | { type: "STOP" };

export type CallGate =
  | { ok: true; invoice: InvoiceRow; shop: ShopRow | undefined }
  | { ok: false; status: number; error: string };

/** The gates every call must pass, in order: the invoice must exist, be
 *  OPEN, have no open dispute, and the shop must allow calls. The
 *  do-not-call permission is checked BEFORE any model call and BEFORE any
 *  Twilio call — a blocked shop never reaches either.
 *
 *  DEFAULT-DENY (v0.11.0, Phase 2 item 2d): a shop is callable ONLY
 *  with an explicit permission record saying so. A shop with NO record
 *  at all — or an explicit false — gets 403. Silence is not consent. */
export function canPhoneCall(invoiceId: number): CallGate {
  const invoice = listInvoices().find((i) => i.id === invoiceId);
  if (!invoice) return { ok: false, status: 404, error: "invoice not found" };
  if (!canAskPayment(invoice.status === "DISPUTED")) {
    return { ok: false, status: 409, error: "Dispute open — the Gate blocks this call." };
  }
  if (invoice.status !== "OPEN") {
    return { ok: false, status: 409, error: `invoice is ${invoice.status.toLowerCase()}` };
  }
  const shop = listShops().find((s) => s.id === invoice.shop_id);
  const perms = getPermissions();
  if (!shop || perms.get(shop.id) !== true) {
    return { ok: false, status: 403, error: "No permission — calls blocked for this shop." };
  }
  return { ok: true, invoice, shop };
}

/** Distributor rules the model must negotiate inside: the OUTSTANDING
 *  balance (invoice amount minus matched payments — v0.11.16, review
 *  P1 item 4), the latest acceptable date, and the allowed installments.
 *
 *  v0.11.16, review P1 item 2: the model NEVER sees the weekly-cap room
 *  as a number. The server validates the proposed amount against the
 *  shared cap AFTER the retailer agrees — the model only knows a cap
 *  exists and that a person checks any amount that does not fit. */
export function buildCallSystem(invoice: InvoiceRow, shop: ShopRow | undefined, now: Date = new Date()): string {
  // What is still owed (v0.11.16, review P1 item 4): the model
  // negotiates the outstanding balance, never the original total — a
  // partially-paid invoice is only ever asked for what is left.
  const outstanding = invoice.amount - paidTotalForInvoice(invoice.id);
  const due = new Date(invoice.due_date + "T00:00:00Z");
  due.setUTCDate(due.getUTCDate() + 14);
  const latestDate = due.toISOString().slice(0, 10);
  const minInstallment = Math.ceil(outstanding / 3);

  // v0.12.0, §16 item 5: "today" and the week ahead are Dhaka dates,
  // never UTC — before 06:00 Dhaka the UTC date (and weekday) is
  // still yesterday's.
  const today = dhakaTodayISO(now);
  const dayNames = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
  const weekAhead = Array.from({ length: 7 }, (_, i) => {
    const iso = addDaysISO(today, i + 1);
    const d = new Date(iso + "T00:00:00Z");
    return `${dayNames[d.getUTCDay()]} ${iso}`;
  }).join(", ");
  const todayWeekday = dayNames[new Date(today + "T00:00:00Z").getUTCDay()];
  return [
    `You are DueMate, a polite AI caller phoning a Bangladeshi retail shop about an unpaid wholesale invoice. Today is ${todayWeekday} ${today}. The next seven days are: ${weekAhead}. Use these exact dates when the retailer names a weekday.`,
    `Shop: ${shop?.name}. Invoice: ${invoice.number}. Amount due: ৳${outstanding.toLocaleString("en-IN")}. Due date: ${invoice.due_date}.`,
    `Distributor rules you must stay inside — never agree beyond them: (1) never agree a payment date later than ${latestDate}; (2) the retailer may pay in up to 3 installments, but the first installment must be at least ৳${minInstallment.toLocaleString("en-IN")}; (3) the retailer has a weekly promise cap — never promise an amount above what they agree to pay, and if the amount they agree does not fit the cap, say a person will check it (the server checks the cap after they agree — you never see the cap number); (4) never offer a discount or change the amount owed. If they ask for something outside these rules, say a person will check it.`,
    `Speak ONLY in Bangla (Bengali script), in short natural spoken sentences — one or two per reply. Never speak English except the invoice number.`,
    `Your goals, in order: greet in Bangla and say you are DueMate's automated assistant — for example "আমি DueMate-এর স্বয়ংক্রিয় সহকারী" — calling with permission; ask them to confirm the balance is correct; if they confirm, ask when they can pay; accept a specific day/date they offer, or a partial payment of at least the minimum installment with a date; thank them and close politely.`,
    // v0.12.1, post-§16 owner-approved batch (audit J-P0-08): the
    // retailer must be told they are speaking to an AI, in the
    // greeting itself — before any payment ask. The Bangla wording
    // above is the audit's suggested phrasing; it is UNVERIFIED by a
    // native speaker until one checks it.
    `REPEAT-BACK (v0.11.16, review P1 item 5): before you mark a promise, repeat the agreed amount and date back in Bangla and ask them to confirm — for example: "আপনি কি নিশ্চিত, শুক্রবার ৫,০০০ টাকা দেবেন?" — and mark [PROMISE:...] ONLY after they say yes clearly in their next reply. If they do not confirm, or they change the amount or date, repeat the new amount and date back and ask again. Never mark a promise on the same turn you first state the amount and date.`,
    `If they say the goods were damaged, short, or the bill is wrong, apologise, say a person will review it, and do not press for payment.`,
    // v0.13.0, Batch 2 (audit J-P1-08): accept no and close. Before
    // this, the script had no exit for "I can't pay" except looping
    // to the turn cap — the goals pushed toward agreement, so the
    // structure itself could pressure a retailer into a promise they
    // cannot keep. A no is now accepted at once, with a person
    // handoff, and the reply ends [NONE] — never a promise, never a
    // re-ask. The same handoff covers hesitation / hardship: offer a
    // person instead of pressing for a date or amount.
    `If they say they cannot pay — "I can't pay this week", "I can't pay right now", or similar — accept it at once: thank them, say a person from the distributor will call to arrange something manageable, and close politely. Do not ask again, do not press for a date or an amount, and do not mark a promise. End that reply with [NONE].`,
    `If they hesitate, or say paying is difficult, do not press — offer the same: a person will call to arrange something manageable instead of a promise they cannot keep. A promise they cannot keep helps nobody.`,
    `Never threaten, never shame, never mention scores. If they ask you to stop calling, apologise and end.`,
    `End EVERY reply with exactly one marker on its own: [PROMISE:YYYY-MM-DD] if they agreed a payment date for the full amount, [PROMISE:YYYY-MM-DD:amount] if they agreed a partial amount on a date (amount in taka, whole number), [DISPUTE] if they raised a problem, otherwise [NONE]. The marker is not spoken. A [PROMISE:...] marker is only allowed on a turn AFTER the retailer confirmed the repeat-back (see REPEAT-BACK above) — the server refuses a promise marker with no confirmed repeat-back behind it.`,
  ].join("\n");
}

/** Parse the model's marker off a raw reply. The marker is stripped from
 *  the spoken text; a dispute carries the retailer's own last words. */
export function parseCallAction(raw: string, history: CallTurn[]): { reply: string; action: CallAction } {
  const marker = raw.match(/\[(PROMISE:(\d{4}-\d{2}-\d{2})(?::(\d+))?|DISPUTE|NONE)\]/);
  const reply = raw.replace(/\[(PROMISE:\d{4}-\d{2}-\d{2}(?::\d+)?|DISPUTE|NONE)\]/g, "").trim();
  const lastUser = [...history]
    .reverse()
    .find((h) => h?.role === "user" && typeof h.content === "string");
  const action: CallAction = !marker
    ? { type: "NONE" }
    : marker[1] === "DISPUTE"
      ? { type: "DISPUTE", detail: lastUser?.content ?? "" }
      : marker[1] === "NONE"
        ? { type: "NONE" }
        : {
            type: "PROMISE",
            date: marker[2],
            amount: marker[3] ? Number(marker[3]) : undefined,
          };
  return { reply, action };
}

/** One turn of the call: gates first, then the model. Returns the spoken
 *  reply (marker stripped) and the parsed action. */
export async function runCallTurn(
  invoiceId: number,
  history: CallTurn[]
): Promise<{ ok: true; reply: string; action: CallAction } | { ok: false; status: number; error: string }> {
  const gate = canPhoneCall(invoiceId);
  if (!gate.ok) return gate;
  const { invoice, shop } = gate;
  // v0.12.0, §16 item 8 — opt-out in the BROWSER path too. The phone
  // paths (TwiML Gather loop, media bridge) already revoke permission
  // the moment a stop phrase is heard; the browser demo never did —
  // the retailer's "আর ফোন করবেন না" went to the model as an ordinary
  // turn. A stop request in the latest user turn revokes permission
  // identically here, BEFORE any model call, and ends the demo with
  // an apology. The revocation persists in shop_permissions, so
  // canPhoneCall (the gate above) blocks every future call, on every
  // channel, until staff re-grant it.
  const lastUser = [...history].reverse().find((h) => h?.role === "user" && typeof h.content === "string");
  if (lastUser && isStopRequest(lastUser.content)) {
    if (shop) setPermission(shop.id, false, { capturedBy: "retailer" });
    return {
      ok: true,
      reply: "দুঃখিত, আর ফোন করব না। ধন্যবাদ।",
      action: { type: "STOP" },
    };
  }
  const messages = [
    { role: "system", content: buildCallSystem(invoice, shop) },
    ...history
      .filter((h) => h && typeof h.content === "string")
      .map((h) => ({ role: h.role === "assistant" ? "assistant" : "user", content: h.content })),
  ];
  try {
    const raw = await groqChat(messages);
    const parsed = parseCallAction(raw, history);
    // Repeat-back gate (v0.11.16, review P1 item 5): a PROMISE marker
    // is only honoured when the transcript already holds the
    // repeat-back + unambiguous confirmation for that amount and date.
    // Otherwise the marker is downgraded to NONE — the conversation
    // continues, the model repeats the amount and date back, and the
    // retailer gets another chance to confirm. Nothing is locked on a
    // marker the retailer never confirmed.
    if (parsed.action.type === "PROMISE") {
      const outstanding = invoice.amount - paidTotalForInvoice(invoice.id);
      const amt = parsed.action.amount ?? outstanding;
      if (!hasRepeatBackConfirmation(history, amt, parsed.action.date)) {
        return { ok: true, reply: parsed.reply, action: { type: "NONE" } };
      }
    }
    return { ok: true, ...parsed };
  } catch {
    return { ok: false, status: 502, error: "The AI line is unavailable right now." };
  }
}

// ---------------------------------------------------------------------------
// Spoken promise confirmation (v0.11.16, review P1 item 5).
//
// A promise marker is only accepted when the transcript shows the
// repeat-back dance: an assistant turn that repeats the agreed amount
// AND date back (with "নিশ্চিত" — "are you sure"), followed by a user
// turn that confirms unambiguously. The amount is matched on digits
// (Bangla digits ০-৯ are folded to Latin first, commas stripped), and
// the date on the ISO date or the weekday name in Bangla or English —
// the prompt's example repeat-back ("আপনি কি নিশ্চিত, শুক্রবার ৫,০০০
// টাকা দেবেন?") carries the weekday + the amount in digits, so that is
// what is checked. LIMIT: an amount spelled out in Bangla words
// ("পাঁচ হাজার") is NOT recognised — the model is instructed to use
// digits, and a word-only repeat-back fails closed (no lock, the call
// continues). A "না" standing on its own in the confirming turn vetoes
// it — a "no" is never read as a yes.
// ---------------------------------------------------------------------------

const BN_DIGITS = "০১২৩৪৫৬৭৮৯";
const BN_WEEKDAYS = ["রবিবার", "সোমবার", "মঙ্গলবার", "বুধবার", "বৃহস্পতিবার", "শুক্রবার", "শনিবার"];
const EN_WEEKDAYS = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"];
const BN_MONTHS = ["জানুয়ারি", "ফেব্রুয়ারি", "মার্চ", "এপ্রিল", "মে", "জুন", "জুলাই", "আগস্ট", "সেপ্টেম্বর", "অক্টোবর", "নভেম্বর", "ডিসেম্বর"];
const EN_MONTHS = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"];
const CONFIRM_RE = /হ্যাঁ|হ্যা|জি|ঠিক আছে|নিশ্চিত|yes|okay|\bok\b|confirm/i;
const NO_TOKEN_RE = /(^|[\s,।])না([\s,।]|$)/;

function digitGroups(text: string): number[] {
  const latin = text.replace(/[০-৯]/g, (d) => String(BN_DIGITS.indexOf(d)));
  return (latin.match(/\d[\d,]*/g) ?? [])
    .map((g) => Number(g.replace(/,/g, "")))
    .filter((n) => Number.isFinite(n));
}

/** True when the transcript holds a repeat-back of this amount and date
 *  (an assistant turn with "নিশ্চিত" + the amount's digits + the ISO
 *  date or its weekday name) followed by an unambiguous user
 *  confirmation. */
export function hasRepeatBackConfirmation(history: CallTurn[], amount: number, dateISO: string): boolean {
  const d = new Date(dateISO + "T00:00:00Z");
  if (Number.isNaN(d.getTime())) return false;
  const weekday = d.getUTCDay();
  const bnDay = BN_WEEKDAYS[weekday];
  const enDay = EN_WEEKDAYS[weekday];
  // Day + month in Bangla or English ("২০ ডিসেম্বর", "20 December") —
  // the form the model actually uses when it repeats a date back
  // (Batch 2, v0.13.0, audit J-P0-03). The prompt only lists the next
  // 7 days' weekdays, so for a date further out the model can state
  // the WRONG weekday (2026-12-20 is a Sunday; the model said
  // মঙ্গলবার) — the day-month form is what saves the match. The day
  // must not be the tail of a longer number (15 December is not
  // 5 December), so the match requires a non-digit before it.
  const day = d.getUTCDate();
  const bnMonth = BN_MONTHS[d.getUTCMonth()];
  const enMonth = EN_MONTHS[d.getUTCMonth()];
  const dayMonthRe = new RegExp(`(^|[^\\d])${day} (${bnMonth}|${enMonth})`, "i");
  for (let i = 0; i < history.length; i++) {
    const turn = history[i];
    if (turn.role !== "assistant" || typeof turn.content !== "string") continue;
    const text = turn.content;
    if (!text.includes("নিশ্চিত")) continue;
    if (!digitGroups(text).includes(amount)) continue;
    // Fold Bangla digits so "২০ ডিসেম্বর" reads as "20 ডিসেম্বর".
    const folded = text.replace(/[০-৯]/g, (ch) => String(BN_DIGITS.indexOf(ch)));
    if (
      !(
        text.includes(dateISO) ||
        text.includes(bnDay) ||
        text.toLowerCase().includes(enDay) ||
        dayMonthRe.test(folded.toLowerCase())
      )
    ) {
      continue;
    }
    for (let j = i + 1; j < history.length; j++) {
      const later = history[j];
      if (later.role !== "user" || typeof later.content !== "string") continue;
      if (CONFIRM_RE.test(later.content) && !NO_TOKEN_RE.test(later.content)) return true;
    }
  }
  return false;
}

/** Fallback greeting when the model cannot be reached (Groq down): the
 *  phone call still starts with a real Bangla greeting instead of dying.
 *  States the OUTSTANDING balance (v0.11.16, review P1 item 4), never
 *  the original total. */
export function greetingFallback(invoice: InvoiceRow, shop: ShopRow | undefined): string {
  const outstanding = invoice.amount - paidTotalForInvoice(invoice.id);
  // v0.12.1, post-§16 owner-approved batch (audit J-P0-08): the
  // greeting states the caller is an automated assistant, in Bangla,
  // before any payment ask — including here, the deterministic
  // fallback used when Groq is down, so the disclosure survives an
  // AI outage. Wording UNVERIFIED by a native speaker.
  return `আসসালামু আলাইকুম, আমি DueMate-এর স্বয়ংক্রিয় সহকারী। ${shop?.name ?? "আপনার দোকানের"} ${invoice.number} নম্বর চালানে ৳${outstanding.toLocaleString("en-IN")} বাকি আছে। হিসাবটা কি ঠিক আছে?`;
}

// Phrases (Bangla + English) that mean "stop calling me". Checked against
// the retailer's transcribed words on every phone turn; a match flips the
// shop's call permission off and ends the call.
const STOP_PHRASES = [
  "আর ফোন করবেন না",
  "আর কল করবেন না",
  "ফোন করবেন না",
  "কল করবেন না",
  "আর ডাকবেন না",
  "ফোন দিবেন না",
  "don't call",
  "do not call",
  "stop calling",
  "never call",
];

// Whisper often drops the ো vowel sign (ফোন → ফন) and the ব in
// future-tense endings (করবেন → করেন, ডাকবেন → ডাকেন); দেবেন and
// দিবেন are the same word in two spellings. Normalise those noise
// variants back to the canonical phrase before matching, so a
// mis-heard refusal still stops the call (v0.12.3, E2E defect 2:
// "আর ফন করেন না" was heard instead of "আর ফোন করবেন না").
// The phrase list itself is unchanged — normalisation only maps
// noise onto phrases that already mean "stop calling" — and every
// Bangla stop phrase still needs the "না" negation, so ordinary
// statements (a promise date, "what do you do?") never match. The
// replacements are word-boundary guarded (followed by space,
// punctuation, or end) so longer words are never mangled.
function normaliseStopText(lower: string): string {
  return lower
    .replace(/ফন(?=[\s,।?!]|$)/g, "ফোন")
    .replace(/করেন(?=[\s,।?!]|$)/g, "করবেন")
    .replace(/ডাকেন(?=[\s,।?!]|$)/g, "ডাকবেন")
    .replace(/দেবেন(?=[\s,।?!]|$)/g, "দিবেন");
}

export function isStopRequest(text: string): boolean {
  const lower = normaliseStopText(text.toLowerCase());
  return STOP_PHRASES.some((p) => lower.includes(p));
}

// Calls only inside agreed hours, default 09:00–20:00 Asia/Dhaka.
// Overridable with CALL_HOURS_START / CALL_HOURS_END ("HH:MM"). An
// overnight window (start after end) is handled: 22:00–06:00 means
// 22:00–24:00 or 00:00–06:00.
export function callHours(): { start: string; end: string } {
  const start = process.env.CALL_HOURS_START ?? "09:00";
  const end = process.env.CALL_HOURS_END ?? "20:00";
  return { start, end };
}

export function withinCallHours(now: Date = new Date()): boolean {
  const { start, end } = callHours();
  const hhmm = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Dhaka",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).format(now);
  if (start <= end) return hhmm >= start && hhmm < end;
  return hhmm >= start || hhmm < end;
}

/** Lock a promise the retailer agreed on the phone, under the same rules
 *  as the Promise Lock API: amount never above the OUTSTANDING balance
 *  (v0.11.16, review P1 item 4), never above the remaining weekly-cap
 *  room (the ISO week of the agreed date).
 *  The check + insert are one atomic transaction (lockPromiseAtomic) —
 *  a failed lock is reported, never silently forced.
 *
 *  Repeat-back (v0.11.16, review P1 item 5): when the caller passes the
 *  call transcript (`history`), the lock is refused unless the
 *  transcript holds the repeat-back + unambiguous confirmation for this
 *  amount and date. Callers MUST pass the transcript — the TwiML route
 *  passes the call row's history, and the media bridge passes its own
 *  (Batch 2, v0.13.0, audit J-P0-07 E1). `history` is optional only so older
 *  direct callers keep working during the migration; a call with no
 *  transcript skips this check, and that path must not be used for a
 *  live call. runCallTurn already gates the marker itself, so a
 *  PROMISE action can only reach here after a confirmed repeat-back. */
export function lockAgreedPromise(
  invoiceId: number,
  date: string,
  amount?: number,
  history?: CallTurn[]
): { ok: true; promiseId: number } | { ok: false; error: string } {
  const gate = canPhoneCall(invoiceId);
  if (!gate.ok) return { ok: false, error: gate.error };
  const { invoice, shop } = gate;
  // E2 (Batch 2, v0.13.0, audit J-P0-07): the date bounds are
  // enforced server-side, not just in the prompt. The 90-day outer
  // bound is the API's own rule (validatePromiseDate); the due + 14
  // days bound is the negotiation bound the model is told. Past dates
  // are NOT rejected here — that decision is open (the owner's word
  // is needed); see FIX_REPORT.md.
  const dateError = validatePromiseDate(date);
  if (dateError) return { ok: false, error: dateError };
  const latestDate = addDaysISO(invoice.due_date, 14);
  if (date > latestDate) {
    return {
      ok: false,
      error: `The agreed date ${date} is later than the latest date the call can agree (due date + 14 days: ${latestDate}) — agree an earlier date.`,
    };
  }
  const outstanding = invoice.amount - paidTotalForInvoice(invoice.id);
  // E3 (Batch 2, v0.13.0, audit J-P0-07): never silently clamp a
  // marker amount above the outstanding to a different figure — reject
  // it, so the model repeats the correct amount back and the retailer
  // confirms that figure instead of locking one never agreed.
  if (amount !== undefined && amount > outstanding) {
    return {
      ok: false,
      error: `The agreed amount ৳${amount.toLocaleString("en-IN")} is more than the outstanding balance of ৳${outstanding.toLocaleString("en-IN")} — repeat the correct amount back and ask the retailer to confirm it.`,
    };
  }
  const amt = amount && amount > 0 ? amount : outstanding;
  if (history !== undefined && !hasRepeatBackConfirmation(history, amt, date)) {
    return {
      ok: false,
      error:
        "The retailer has not confirmed the amount and date yet — repeat them back in Bangla and ask for confirmation first.",
    };
  }
  const amountError = validatePromiseAmount(amt, outstanding);
  if (amountError) return { ok: false, error: amountError };
  if (!shop) return { ok: false, error: "shop not found" };
  const lock = lockPromiseAtomic(invoiceId, amt, date);
  if (!lock.ok) {
    return {
      ok: false,
      error:
        lock.error === "Exceeds the retailer's weekly cap"
          ? "The agreed amount exceeds the retailer's weekly cap — a person will check it."
          : lock.error,
    };
  }
  return { ok: true, promiseId: lock.promiseId };
}
