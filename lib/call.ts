import { isSampleScopeForInvoice,permissionForShop,retailerShop } from "./db.ts";
import { netFace } from "./db.ts";
// The call brain, shared by the browser demo (/api/call/respond) and the
// real phone call (/api/call/twiml). One place builds the distributor-rules
// system prompt and parses the model's [PROMISE:…] / [DISPUTE] / [NONE]
// marker, so the phone call negotiates inside exactly the same rules as
// the browser demo. Nothing in here touches Twilio or the network except
// the Groq call itself.
import {
  listInvoices, invoiceById,
  listShops,
  getPermissionRecords,
  setPermission,
  lockPromiseAtomic,
  paidTotalForInvoice,
  type InvoiceRow,
  type ShopRow,
} from "./db.ts";
import { practiceConsentGate } from "./consent.ts";
import { canAskPayment, validatePromiseAmount, validatePromiseDate, addDaysISO } from "./rules.ts";
import { dhakaTodayISO } from "./dates.ts";
import { groqChatWithUsage, GROQ_CHAT_MODEL , groqErrorKind, groqFailureMessage, GROQ_AUTH_FIX } from "./groq.ts";
import { recordUsage, recordTrace } from "./intelligence-db.ts";
import { scrubProviderIdentifiers } from "./intelligence.ts";
import { reserveAiUsage, finalizeAiUsage } from "./workspace.ts";

// Re-exported so call-path code (and tests) find the provider-boundary
// scrubber next to the prompt builder that relies on it. The
// implementation lives in lib/intelligence.ts (pure, no DB) so the
// TTS route can use it without importing the whole call brain.
export { scrubProviderIdentifiers } from "./intelligence.ts";
export type { ProviderIdentifiers } from "./intelligence.ts";
import { createHash, randomUUID } from "node:crypto";
import { formatTaka } from "./format.ts";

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
 *  at all — or an explicit false — gets 403. Silence is not consent.
 *
 *  STRICT CONSENT (v0.19.0, item A1): the permission record must
 *  carry a RECORDED retailer grant — consent version + timestamp
 *  (lib/consent.ts hasCallConsent). A staff toggle alone does NOT
 *  authorise a call: the toggle flips the row but records no
 *  consent, so a shop whose only grant is a staff toggle gets 403
 *  until the retailer themself grants (on their link page, on a
 *  call, or in person). The seeded demo shops are the one exemption,
 *  and it is recorded, not assumed: channel 'seed-demo' with
 *  consent_version 'demo-1' and a timestamp. */
export async function canPhoneCall(invoiceId: number, browserDemo = false): Promise<CallGate> {
  const invoice = await invoiceById(invoiceId);
  if (!invoice) return { ok: false, status: 404, error: "invoice not found" };
  if (!canAskPayment(invoice.status === "DISPUTED")) {
    return { ok: false, status: 409, error: "Dispute open — the Gate blocks this call." };
  }
  if (invoice.status !== "OPEN") {
    return { ok: false, status: 409, error: `invoice is ${invoice.status.toLowerCase()}` };
  }
  const shop = await retailerShop(invoice.shop_id);
  const record=await permissionForShop(invoice.shop_id);
  // One deterministic gate (lib/consent.ts practiceConsentGate): the
  // browser path allows a seed-demo grant only inside the sample
  // scope (disposable dataset OR seeded sample workspace — the same
  // scope the Practice page uses); the phone path never does. The
  // refusal carries the gate's reason, so an invoice that started
  // practice earlier and is blocked now says what changed
  // (withdrawn / switched off / sample grant outside its scope).
  const gate = practiceConsentGate(record, {
    demoWorkspace: browserDemo && (await isSampleScopeForInvoice(invoiceId)),
  });
  if (!shop || !gate.allowed) {
    return { ok: false, status: 403, error: `No permission — calls blocked for this shop. ${gate.reason}` };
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
/** v0.17.0, F-07 (prompt injection): ledger values are user-entered
 *  (shop names and invoice numbers come from Add Records / khata
 *  imports) and used to be interpolated raw into the system prompt, so
 *  a crafted name could carry instructions or a fake marker into the
 *  model's context. safePromptValue neutralised that at the prompt
 *  boundary. Since the AI-privacy hardening, buildCallSystem does not
 *  put the shop name or invoice number in the prompt at all (generic
 *  reference only), so this is retained as the neutraliser for any
 *  future quoted ledger value: newlines and control characters
 *  collapse to spaces (no line breakout), square brackets are removed
 *  (no fake [PROMISE:...]/[DISPUTE]/[NONE] marker and no bracketed
 *  instruction can be embedded), and the value is capped at 120
 *  characters. */
export function safePromptValue(value: string): string {
  return String(value ?? "")
    .replace(/[\u0000-\u001f\u007f]+/g, " ")
    .replace(/[\[\]]/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 120);
}

export async function buildCallSystem(invoice: InvoiceRow, shop: ShopRow | undefined, now: Date = new Date()): Promise<string> {
  // What is still owed (v0.11.16, review P1 item 4): the model
  // negotiates the outstanding balance, never the original total — a
  // partially-paid invoice is only ever asked for what is left.
  const outstanding = netFace(invoice) - (await paidTotalForInvoice(invoice.id));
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
    // v0.19.0, item B5 — the date/weekday must come from code, never
    // from the model computing it. The 9 Dec audit caught the model
    // naming the wrong weekday (2026-12-20 is a Sunday; the model
    // said মঙ্গলবার) and looping instead of closing. So: the list
    // above is the ONLY source of weekdays. A weekday the retailer
    // names maps to the matching date in that list, nothing else.
    // A day of the month ("২০ তারিখ") is repeated back as day +
    // month only — the model never adds a weekday to it, because a
    // date outside the list has no weekday the model can know. The
    // server still validates every date the marker carries, and the
    // repeat-back gate accepts the day-month form, so a correct
    // agreement never depends on the model getting a weekday right.
    `Never work out a weekday or a date yourself — the dates above are the only ones you may use. When the retailer names a weekday, use the matching date from that list. When they name a day of the month (for example "২০ তারিখ"), repeat it back as day and month only — never add a weekday unless that date is in the list above.`,
    // AI privacy (P0): the shop name and invoice number NEVER enter
    // the provider prompt — the model negotiates about "the invoice"
    // generically. Amounts, dates, and the minimum installment stay:
    // they are negotiation-necessary and identify nobody on their
    // own. History turns are scrubbed the same way in runCallTurn
    // (scrubProviderIdentifiers), so an identifier the retailer or a
    // previous reply stated does not ride back to the provider. The
    // shop parameter is retained for call-site compatibility and is
    // deliberately unused here.
    `This call is about one unpaid wholesale invoice. Amount due: ${formatTaka(outstanding)}. Due date: ${invoice.due_date}. You do not know the shop's name or the invoice number — refer to it only as the invoice (চালান), never invent a name or number, and never ask the retailer for one.`,
    `Distributor rules you must stay inside — never agree beyond them: (1) never agree a payment date later than ${latestDate}; (2) the retailer may pay in up to 3 installments, but the first installment must be at least ${formatTaka(minInstallment)}; (3) the retailer has a weekly promise cap — never promise an amount above what they agree to pay, and if the amount they agree does not fit the cap, say a person will check it (the server checks the cap after they agree — you never see the cap number); (4) never offer a discount or change the amount owed. If they ask for something outside these rules, say a person will check it.`,
    `Speak ONLY in Bangla (Bengali script), in short natural spoken sentences — one or two per reply. Never speak English.`,
    `Your goals, in order: greet in Bangla and say you are DueMate's automated assistant — for example "আমি DueMate-এর স্বয়ংক্রিয় সহকারী" — calling with permission; ask them to confirm the balance is correct; if they confirm, ask when they can pay; accept a specific day/date they offer, or a partial payment of at least the minimum installment with a date; thank them and close politely.`,
    // v0.12.1, post-§16 owner-approved batch (audit J-P0-08): the
    // retailer must be told they are speaking to an AI, in the
    // greeting itself — before any payment ask. The Bangla wording
    // above is the audit's suggested phrasing; it is UNVERIFIED by a
    // native speaker until one checks it.
    // v0.19.0, item B5 + B7 — the repeat-back must echo the agreed
    // amount in DIGITS, even when the retailer said it in words:
    // "পাঁচ হাজার টাকা" is repeated back as ৫,০০০ টাকা, so the
    // amount the retailer confirms is the same digits the marker
    // and the lock later carry. The date is repeated back as
    // weekday + day + month when the date is in the list above, or
    // day + month only when it is not (never an invented weekday).
    // And the anti-loop rule, from the 9 Dec audit (the model
    // looped and emitted [NONE] after the retailer had already
    // agreed): once the retailer has confirmed the amount and date,
    // the model must mark the promise at once and never ask again.
    // The server enforces the same rule in code (the deterministic
    // lock path in runCallTurn), so a model that still loops cannot
    // lose an agreement the retailer already made.
    `REPEAT-BACK (v0.11.16, review P1 item 5): before you mark a promise, repeat the agreed amount and date back in Bangla and ask them to confirm — for example: "আপনি কি নিশ্চিত, শুক্রবার ১১ ডিসেম্বর ৫,০০০ টাকা দেবেন?" — the amount in digits (৫,০০০), the date as weekday + day + month. Always include the amount in digits, even when the retailer said it in words ("পাঁচ হাজার টাকা" is repeated back as ৫,০০০ টাকা). If they do not confirm, or they change the amount or date, repeat the new amount and date back and ask again. Never mark a promise on the same turn you first state the amount and date. If the retailer has already confirmed the amount and date once, do NOT ask again and do NOT repeat the question — end that reply with the [PROMISE:...] marker at once.`,
    `If they say the goods were damaged, short, or the bill is wrong, apologise, say a person will review it, and do not press for payment.`,
    // v0.23.15: garbled weekday/amount — clarify, never infer a date.
    `If the retailer's weekday or amount is unclear or garbled in transcription, do NOT guess a date or amount — ask them to say the amount and the date again. Only repeat back terms the retailer clearly stated, with the amount and the day and month in digits.`,
    // v0.13.0, Batch 2 (audit J-P1-08): accept no and close. Before
    // this, the script had no exit for "I can't pay" except looping
    // to the turn cap — the goals pushed toward agreement, so the
    // structure itself could pressure a retailer into a promise they
    // cannot keep. A no is now accepted at once, with a person
    // handoff, and the reply ends [NONE] — never a promise, never a
    // re-ask. The same handoff covers hesitation / hardship: offer a
    // person instead of pressing for a date or amount.
    `If they say they cannot pay — "I can't pay this week", "I can't pay right now", or similar — accept it at once: thank them, say a person from the distributor will call to arrange something manageable, and close politely. Do not ask again, do not press for a date or an amount, and do not mark a promise. End that reply with [NONE]. The server enforces this in code: a [PROMISE:...] marker on a turn where the retailer said they cannot pay is ignored.`,
    `If they hesitate, or say paying is difficult, do not press — offer the same: a person will call to arrange something manageable instead of a promise they cannot keep. A promise they cannot keep helps nobody.`,
    `Never threaten, never shame, never mention scores. If they ask you to stop calling, apologise and end.`,
    `End EVERY reply with exactly one marker on its own: [PROMISE:YYYY-MM-DD] if they agreed a payment date for the full amount, [PROMISE:YYYY-MM-DD:amount] if they agreed a partial amount on a date (amount in taka, whole number), [DISPUTE] if they raised a problem, otherwise [NONE]. The marker is not spoken. A [PROMISE:...] marker is only allowed on a turn AFTER the retailer confirmed the repeat-back (see REPEAT-BACK above) — the server refuses a promise marker with no confirmed repeat-back behind it.`,
  ].join("\n");
}

/** Parse the model's marker off a raw reply. The marker is stripped from
 *  the spoken text; a dispute carries the retailer's own last words. */

// ---------------------------------------------------------------------------
// Deterministic "can't pay" guard (v0.19.0, item A4).
//
// When the retailer says they can't pay, the code — not the prompt
// and not the model — routes the turn to a person handoff with
// [NONE] and no promise. The prompt already tells the model to do
// this (v0.13.0, Batch 2), but a prompt is a request: a model can
// still emit [PROMISE:...] on a turn where the retailer just said
// they cannot pay, and a promise the retailer cannot keep helps
// nobody. So the guard runs in two places, on the retailer's own
// words, before any model output is trusted:
//
//   - runCallTurn short-circuits BEFORE the model call (like the
//     stop-request check): the retailer never waits on the model
//     for an answer that is already decided, and no Groq call is
//     spent on it;
//   - parseCallAction overrides AFTER the parse: any marker the
//     model did emit on a can't-pay turn — including a [PROMISE]
//     marker — is discarded and replaced with the handoff.
//
// Both return the same deterministic reply, in Bangla. The wording
// is UNVERIFIED by a native speaker, like the rest of the Bangla
// copy in this file.
//
// The carve-out: "I can't pay the full amount, but I can pay half
// on Friday" is an offer of a partial payment, not a flat can't-pay
// — a "but … can/will pay" after the can't-pay phrase lets the turn
// through to the model, which negotiates the partial payment under
// the normal rules. A flat "I can't pay" with no such offer always
// hands off.
// ---------------------------------------------------------------------------

/** The deterministic reply when the retailer says they can't pay:
 *  thanks, a person will call to arrange something manageable.
 *  Never a promise, never a re-ask. */
export const CANT_PAY_HANDOFF =
  "বুঝেছি, ধন্যবাদ। আমাদের একজন মানুষ আপনাকে ফোন করে সহজ কোনো ব্যবস্থা করবেন।";

const CANT_PAY_PHRASES = [
  // English
  "can't pay",
  "cant pay",
  "cannot pay",
  "unable to pay",
  "can't afford",
  "cannot afford",
  "i have no money",
  "i don't have the money",
  "i dont have the money",
  "no money to pay",
  // Bangla — "পারব না / পারবো না" = "cannot", "টাকা নেই / নাই" =
  // "no money". Checked on the raw text (no normalisation needed:
  // these spellings are the ones ASR returns).
  "দিতে পারব না",
  "দিতে পারবো না",
  "পরিশোধ করতে পারব না",
  "পরিশোধ করতে পারবো না",
  "টাকা দিতে পারব না",
  "টাকা দিতে পারবো না",
  "টাকা নেই",
  "টাকা নাই",
  "আমার কাছে টাকা নেই",
  "আমার কাছে টাকা নাই",
];

/** "but … can/will pay" after the can't-pay phrase: the retailer is
 *  offering a partial or later payment, not refusing outright. */
const CANT_PAY_CARVE_OUT_RE = /\bbut\b[^.।]*\b(can|will)\s+pay\b/i;

export function isCantPay(text: string): boolean {
  const lower = text.toLowerCase();
  const hit = CANT_PAY_PHRASES.some((p) => lower.includes(p));
  if (!hit) return false;
  if (CANT_PAY_CARVE_OUT_RE.test(text)) return false;
  return true;
}

/** Parse the model's marker off a raw reply. The marker is stripped from
 *  the spoken text; a dispute carries the retailer's own last words. */
export function parseCallAction(raw: string, history: CallTurn[]): { reply: string; action: CallAction } {
  const marker = raw.match(/\[(PROMISE:(\d{4}-\d{2}-\d{2})(?::(\d+))?|DISPUTE|NONE)\]/);
  const reply = raw.replace(/\[(PROMISE:\d{4}-\d{2}-\d{2}(?::\d+)?|DISPUTE|NONE)\]/g, "").trim();
  const lastUser = [...history]
    .reverse()
    .find((h) => h?.role === "user" && typeof h.content === "string");
  // v0.19.0, item A4 — the deterministic can't-pay guard, post-parse:
  // whatever marker the model emitted on a turn where the retailer
  // said they can't pay is discarded. A [PROMISE:...] here is never
  // honoured, and the reply is the fixed handoff, not the model's
  // words. runCallTurn also short-circuits before the model call, so
  // in the live path this line is the backstop, not the first check.
  if (lastUser && isCantPay(lastUser.content)) {
    return { reply: CANT_PAY_HANDOFF, action: { type: "NONE" } };
  }
  // v0.17.0, F-14: the marker's date is validated at parse time. A
  // model (or a mis-heard turn) can emit an impossible date such as
  // 2026-13-40 — the shape matches, but no such day exists. That
  // marker is NONE, not a promise: downstream gates (validatePromiseDate
  // in the lock path) would refuse it anyway, but the action itself
  // must never claim a promise on a date that does not exist. The
  // marker text is still stripped from the reply either way, so the
  // spoken reply stays clean. Only calendar validity is checked here
  // (not the today-or-later / 90-day bounds) — those stay with the
  // lock path, which owns the decision.
  const dateIsReal = (iso: string): boolean => {
    const [y, m, d] = iso.split("-").map(Number);
    const dt = new Date(Date.UTC(y, m - 1, d));
    return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
  };
  const action: CallAction = !marker
    ? { type: "NONE" }
    : marker[1] === "DISPUTE"
      ? { type: "DISPUTE", detail: lastUser?.content ?? "" }
      : marker[1] === "NONE"
        ? { type: "NONE" }
        : !dateIsReal(marker[2])
          ? { type: "NONE" }
          : {
            type: "PROMISE",
            date: marker[2],
            // A marker with no digit amount may still carry the agreed
            // amount in words in the reply itself ("পাঁচ হাজার টাকা
            // দেবেন [PROMISE:2026-12-13]") — wordAmountFromReply reads
            // it only when it is unambiguous (exactly one distinct
            // word amount); otherwise the amount stays undefined and
            // the caller uses the outstanding balance, as before. A
            // digit amount in the marker always wins.
            amount: marker[3] ? Number(marker[3]) : wordAmountFromReply(reply),
          };
  // v0.19.0, item B7 — the marker amount must agree with the amounts
  // in the model's own reply. Whisper returns words, not digits, when
  // the retailer speaks a number, and the model can mis-hear the
  // amount between the words it just spoke and the digits it puts in
  // the marker ("পাঁচ হাজার টাকা দেবেন [PROMISE:2026-12-11:10000]"
  // promises 10,000 the retailer never agreed). So when the marker
  // carries a digit amount and the reply mentions amounts — in digits
  // or in words — the marker amount must appear among them, or the
  // marker is discarded (NONE, never a promise on the wrong figure).
  // A reply that mentions the balance as well ("বাকি ১০,০০০ টাকা,
  // পাঁচ হাজার দেবেন") still passes when the agreed amount is among
  // the mentioned ones. A reply that mentions no amount at all keeps
  // the marker, as before.
  if (action.type === "PROMISE" && marker && marker[3]) {
    const markerAmt = Number(marker[3]);
    const mentioned = [...digitGroups(reply), ...wordAmounts(reply)];
    if (mentioned.length > 0 && !mentioned.includes(markerAmt)) {
      return { reply, action: { type: "NONE" } };
    }
  }
  return { reply, action };
}

/** One turn of the call: gates first, then the model. Returns the spoken
 *  reply (marker stripped) and the parsed action. */
export async function runCallTurn(
  invoiceId: number,
  history: CallTurn[],
  // v0.17.0, F-02: Groq timeout override (ms) — production callers
  // pass nothing and get the groq.ts defaults (chat ~30 s); tests
  // pass a small value to prove the abort fires without waiting.
  opts?: { groqTimeoutMs?: number; practice?: boolean },
  browserDemo = false
): Promise<{ ok: true; reply: string; action: CallAction } | { ok: false; status: number; error: string }> {
  const gate = await canPhoneCall(invoiceId,browserDemo);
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
    // Practice (real records, staff role-playing the retailer) never
    // withdraws a real retailer's permission.
    if (shop && !opts?.practice) await setPermission(shop.id, false, { capturedBy: "retailer" });
    return {
      ok: true,
      reply: "দুঃখিত, আর ফোন করব না। ধন্যবাদ।",
      action: { type: "STOP" },
    };
  }
  // v0.19.0, item A4 — the deterministic can't-pay guard, pre-model:
  // the retailer just said they can't pay, so the answer is already
  // decided — a person handoff, [NONE], no promise — and no model
  // call is spent on it. parseCallAction enforces the same rule
  // after the parse, so a model that would have promised anyway
  // cannot override this either.
  if (lastUser && isCantPay(lastUser.content)) {
    return { ok: true, reply: CANT_PAY_HANDOFF, action: { type: "NONE" } };
  }
  // v0.19.0, item B5 — the deterministic lock path: when the
  // transcript already holds the repeat-back + an unambiguous
  // confirmation, the deal is closed HERE, in code, without calling
  // the model at all. That is the fix for the 9 Dec audit's loop:
  // the model can no longer ask a retailer who already said yes the
  // same question again, or emit [NONE] over an agreement. The
  // TwiML route locks on this PROMISE action exactly like a
  // model-marked one, under the same lock rules.
  const todayISO = dhakaTodayISO();
  const latestDate = addDaysISO(invoice.due_date, 14);
  const outstanding = netFace(invoice) - (await paidTotalForInvoice(invoice.id));
  const confirmed = deterministicConfirmation(history, todayISO, latestDate, outstanding);
  if (confirmed) {
    return {
      ok: true,
      reply: confirmationClosingReply(confirmed.amount, confirmed.date),
      action: { type: "PROMISE", date: confirmed.date, amount: confirmed.amount },
    };
  }
  // v0.23.15 — garbled speech is read in code, never guessed by the
  // model. The live test: "আমি আগামি শোম্বার বিশ হাজার টাকা দেবো"
  // (next Monday, 20,000) went to the model, which invented Wed
  // 16 Dec. Now a garbled turn that fuzzy-parses to a complete
  // proposal gets the deterministic digit repeat-back of THOSE
  // terms; a garbled turn that does not parse completely clarifies.
  // Either way the model never invents a date or amount from a
  // garble, and nothing locks until the retailer confirms digits.
  if (lastUser && hasGarbledTerm(lastUser.content)) {
    const amount = agreedAmountFromText(lastUser.content);
    const date = agreedDateFromText(lastUser.content, todayISO);
    if (amount !== null && date !== null && amount > 0 && amount <= outstanding && date >= todayISO && date <= latestDate) {
      return { ok: true, reply: repeatBackReply(amount, date), action: { type: "NONE" } };
    }
    if (amount !== null && date !== null) {
      return {
        ok: true,
        reply: "দুঃখিত, এই পরিমাণ বা তারিখটা মিলছে না। একজন মানুষ যাচাই করে জানাবেন, অথবা কম পরিমাণে কাছের একটি তারিখ বলুন।",
        action: { type: "NONE" },
      };
    }
    return {
      ok: true,
      reply: "দুঃখিত, ঠিক বুঝিনি। কত টাকা, কোন তারিখে দেবেন — পরিমাণ আর তারিখটা আবার বলুন।",
      action: { type: "NONE" },
    };
  }
  // AI privacy (P0): history turns are scrubbed before they leave
  // for Groq — the exact shop name, invoice number, and shop phone,
  // plus phone/invoice-like patterns, become generic references.
  // Only the provider copy is scrubbed: the original history above
  // already drove the stop / can't-pay / deterministic-lock checks
  // locally, and parseCallAction still sees the retailer's own
  // words for a dispute detail (stored locally, never sent).
  const identifiers = {
    shopName: shop?.name ?? null,
    invoiceNumber: invoice.number,
    phone: shop?.phone ?? null,
  };
  const messages = [
    { role: "system", content: await buildCallSystem(invoice, shop) },
    ...history
      .filter((h) => h && typeof h.content === "string")
      .map((h) => ({
        role: h.role === "assistant" ? "assistant" : "user",
        content: scrubProviderIdentifiers(h.content, identifiers),
      })),
  ];
  // Atomic AI usage reservation (v0.23.4): the usage row counts
  // against the monthly cap before Groq is called, so concurrent
  // turns near the cap cannot all pass. A refused reservation means
  // no provider call happens at all.
  const distributorId = shop?.distributor_id ?? null;
  let reservationId: number | null = null;
  if (distributorId !== null) {
    const reservation = await reserveAiUsage(distributorId, {
      provider: "groq", model: GROQ_CHAT_MODEL, feature: "browser_negotiation", requestType: "chat",
    });
    if (!reservation.ok) return { ok: false, status: reservation.status, error: reservation.error };
    reservationId = reservation.reservationId;
  }
  try {
    // v0.19.0, item B5 — temperature 0.2 for the call: the negotiation
    // must be steady, not creative. A wandering model is what looped
    // and mis-dated in the audit; the deterministic path above is the
    // backstop, and the lower temperature is the first line.
    const usageRes = await groqChatWithUsage(messages, { ...(opts?.groqTimeoutMs !== undefined ? { timeoutMs: opts.groqTimeoutMs } : {}), temperature: 0.2 });
    const raw = usageRes.text;
    // Actual provider usage metering + decision trace (privacy: no
    // prompts/transcripts/names/phones stored). Best-effort only.
    try {
      if (reservationId !== null) {
        await finalizeAiUsage(reservationId, { success: true, model: usageRes.model, inputTokens: usageRes.inputTokens, outputTokens: usageRes.outputTokens });
      } else {
        await recordUsage({ distributorId, provider: "groq", model: usageRes.model, feature: "browser_negotiation", requestType: "chat", success: true, inputTokens: usageRes.inputTokens, outputTokens: usageRes.outputTokens, idempotencyKey: randomUUID() });
      }
      await recordTrace({ distributorId, invoiceId: invoice.id, eventType: "negotiation_turn", intent: "clarification", provider: "groq", model: usageRes.model, actor: "system", sourceHash: createHash("sha256").update(raw).digest("hex") }); } catch {}
    const parsed = parseCallAction(raw, history);
    // v0.23.15 — a model repeat-back (or marker) whose amount/date
    // differs from the retailer's own last proposal is the model
    // inferring, not the retailer agreeing. Replace it with the
    // deterministic digit repeat-back of the retailer's terms and
    // ask again; the inferred terms never reach a lock. A repeat-
    // back with no digits (weekday/words only) is likewise replaced
    // by the digit form, so a correct agreement stays lockable.
    {
      const proposal = lastUserProposal(history, todayISO);
      const replyAmount = digitAmountFromText(parsed.reply) ?? agreedAmountFromText(parsed.reply);
      const replyDate = digitDateFromText(parsed.reply, todayISO) ?? agreedDateFromText(parsed.reply, todayISO);
      // Weekday-only proposals compare by weekday (proposalMatchesTerms),
      // never by a date resolved from today — "শুক্রবার" said on Friday
      // is the Friday in the digit repeat-back, not next Friday.
      const dateMismatch = (date: string | null) =>
        date !== null && !proposalMatchesTerms(history, proposal?.amount ?? 0, date);
      const markerMismatch =
        parsed.action.type === "PROMISE" && proposal !== null &&
        ((proposal.amount !== null && (parsed.action.amount ?? outstanding) !== proposal.amount) ||
          dateMismatch(parsed.action.date));
      const replyMismatch =
        parsed.reply.includes("নিশ্চিত") && proposal !== null &&
        ((proposal.amount !== null && replyAmount !== null && replyAmount !== proposal.amount) ||
          dateMismatch(replyDate));
      const replyNoDigits =
        parsed.reply.includes("নিশ্চিত") && proposal !== null && proposal.amount !== null && proposal.date !== null &&
        (digitAmountFromText(parsed.reply) === null || digitDateFromText(parsed.reply, todayISO) === null);
      if ((markerMismatch || replyMismatch || replyNoDigits) && proposal && proposal.amount !== null && proposal.date !== null) {
        return { ok: true, reply: repeatBackReply(proposal.amount, proposal.date), action: { type: "NONE" } };
      }
      if (markerMismatch || replyMismatch) {
        return {
          ok: true,
          reply: "দুঃখিত, তারিখটা ঠিক বুঝিনি। কত টাকা, কোন তারিখে দেবেন — পরিমাণ আর তারিখটা আবার বলুন।",
          action: { type: "NONE" },
        };
      }
    }
    // Repeat-back gate (v0.11.16, review P1 item 5): a PROMISE marker
    // is only honoured when the transcript already holds the
    // repeat-back + unambiguous confirmation for that amount and date.
    // Otherwise the marker is downgraded to NONE — the conversation
    // continues, the model repeats the amount and date back, and the
    // retailer gets another chance to confirm. Nothing is locked on a
    // marker the retailer never confirmed.
    if (parsed.action.type === "PROMISE") {
      const amt = parsed.action.amount ?? outstanding;
      if (!hasRepeatBackConfirmation(history, amt, parsed.action.date)) {
        return { ok: true, reply: parsed.reply, action: { type: "NONE" } };
      }
    }
    return { ok: true, ...parsed };
  } catch (e) {
    // Meter the failed turn too: AI cost reporting must count it as
    // an unpriced event (token usage unknown), not miss it entirely.
    // v0.26.0: with the reason, so Settings and Practice agree.
    const kind = groqErrorKind(e);
    try {
      if (reservationId !== null) await finalizeAiUsage(reservationId, { success: false, errorKind: kind });
      else await recordUsage({ distributorId, provider: "groq", model: GROQ_CHAT_MODEL, feature: "browser_negotiation", requestType: "chat", success: false, inputTokens: null, outputTokens: null, idempotencyKey: randomUUID() });
    } catch {}
    return { ok: false, status: 502, error: kind === "auth" ? GROQ_AUTH_FIX : `The AI line is unavailable right now. ${groqFailureMessage(kind)}` };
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
// what is checked. An amount spelled out in words ("পাঁচ হাজার") is
// recognised too (v0.14.0, Batch 3, audit J-P1-04 — wordAmounts):
// the model echoes the amount in words when the retailer spoke it in
// words, and ASR returns words, not digits. A "না" standing on its own
// in the confirming turn vetoes it — a "no" is never read as a yes.
// ---------------------------------------------------------------------------

const BN_DIGITS = "০১২৩৪৫৬৭৮৯";
const BN_WEEKDAYS = ["রবিবার", "সোমবার", "মঙ্গলবার", "বুধবার", "বৃহস্পতিবার", "শুক্রবার", "শনিবার"];
const EN_WEEKDAYS = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"];
const BN_MONTHS = ["জানুয়ারি", "ফেব্রুয়ারি", "মার্চ", "এপ্রিল", "মে", "জুন", "জুলাই", "আগস্ট", "সেপ্টেম্বর", "অক্টোবর", "নভেম্বর", "ডিসেম্বর"];
const EN_MONTHS = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"];
const CONFIRM_RE = /হ্যাঁ|হ্যা|জি|ঠিক আছে|নিশ্চিত|yes|okay|\bok\b|confirm/i;
const NO_TOKEN_RE = /(^|[\s,।])না([\s,।]|$)/;

// ---------------------------------------------------------------------------
// Fuzzy Bangla matching for Whisper garbles (v0.23.15, live voice test
// 15 Dec). Whisper returns near-miss spellings — "আর ফোন কর্বেন্না" for
// "আর ফোন করবেন না", "শোম্বার/শম্বার/সম্বার" for সোমবার, "পন্ছিশ/পোছিশ"
// for পঁচিশ, "হ্যে, তিকাছে, নিশ্জিত" for "হ্যাঁ, ঠিক আছে, নিশ্চিত" — and
// exact-string matching read every one of them as "clarify". The fix is
// a consonant skeleton: strip punctuation, virama and vowel signs, fold
// শ/ষ→স, ঠ→ত, ছ→চ, ণ→ন, and collapse doubled consonants. Garbles and
// their clean forms share a skeleton ("কর্বেন্না" and "করবেন না" both
// reduce to করবন; শোম্বার/শম্বার/সম্বার and সোমবার all to সমবর), and a
// unique edit-distance-1 skeleton match covers the rest (নিশ্জিত→নিশ্চিত,
// পন্ছিশ→পঁচিশ). Fuzzy matching only ever *reads* the retailer's words —
// a lock still needs the digit repeat-back below, so a fuzzy read can
// propose terms for confirmation but can never lock them by itself.
// ---------------------------------------------------------------------------

export function banglaSkeleton(text: string): string {
  return text
    .normalize("NFC")
    .toLowerCase()
    .replace(/শ|ষ/g, "স")
    .replace(/ঠ/g, "ত")
    .replace(/ছ/g, "চ")
    .replace(/ণ/g, "ন")
    .replace(/[্‌‍]/g, "") // virama + ZWNJ/ZWJ
    .replace(/[ািীুূৃেৈোৌঁংঃ়]/g, "") // vowel signs, anusvara, nukta
    .replace(/[^\p{L}\p{N}]/gu, "")
    .replace(/(.)\1+/g, "$1"); // collapse doubled consonants
}

/** Tokens with punctuation stripped (Bangla marks stay attached). */
export function speechTokens(text: string): string[] {
  return text
    .normalize("NFC")
    .toLowerCase()
    .split(/[^\p{L}\p{M}\p{N}]+/u)
    .filter((t) => t.length > 0);
}

function editDistance(a: string, b: string): number {
  if (Math.abs(a.length - b.length) > 2) return 3;
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    for (let j = 1; j <= b.length; j++) {
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
    prev = cur;
  }
  return prev[b.length];
}

/** Token equals a vocabulary word exactly, by skeleton, or by a
 *  distance-1 skeleton (only for skeletons of 3+ chars, so short
 *  words like কল/না never fuzzy-match something else). */
function fuzzyTokenEq(token: string, word: string): boolean {
  if (token === word) return true;
  const a = banglaSkeleton(token);
  const b = banglaSkeleton(word);
  if (a === b) return a.length > 0;
  return a.length >= 3 && b.length >= 3 && a[0] === b[0] && editDistance(a, b) <= 1;
}

function digitGroups(text: string): number[] {
  const latin = text.replace(/[০-৯]/g, (d) => String(BN_DIGITS.indexOf(d)));
  return (latin.match(/\d[\d,]*/g) ?? [])
    .map((g) => Number(g.replace(/,/g, "")))
    .filter((n) => Number.isFinite(n));
}

// ---------------------------------------------------------------------------
// Bangla/English number words (v0.14.0, Batch 3, audit J-P1-04).
//
// ASR returns words, not digits, when the retailer speaks a number —
// "পাঁচ হাজার টাকা" — and the model echoes the amount in words when
// it repeats it back. The repeat-back gate used to match digits only,
// so a correct word-only repeat-back failed closed and the promise
// could never lock. This parser reads number words (হাজার/শত/লাখ +
// thousand/hundred/lakh, plus common compounds) so the gate
// recognises them. Rules, all fail-closed:
//  - a number phrase only counts next to a currency marker (টাকা /
//    taka / ৳) — a date word ("তেরো তারিখে") is a number too, and
//    must never read as an amount;
//  - a word parse never overrides a digit parse: the gate checks
//    digits first, and parseCallAction only uses a word amount when
//    the marker carries no digit amount;
//  - in the gate, a word match counts only when the turn holds
//    exactly ONE distinct word amount — two different word amounts
//    ("পাঁচ হাজার ... দশ হাজার") is ambiguous and fails closed.
// ---------------------------------------------------------------------------

const BN_WORD_VALUES: Record<string, number> = {
  শূন্য: 0, এক: 1, দুই: 2, তিন: 3, চার: 4, পাঁচ: 5, পাচ: 5, ছয়: 6, সাত: 7, আট: 8, নয়: 9,
  দশ: 10, এগারো: 11, বারো: 12, তেরো: 13, চৌদ্দ: 14, পনেরো: 15, ষোলো: 16, সতেরো: 17, আঠারো: 18, উনিশ: 19,
  বিশ: 20, একুশ: 21, বাইশ: 22, তেইশ: 23, চব্বিশ: 24, পঁচিশ: 25, ছাব্বিশ: 26, সাতাশ: 27, আঠাশ: 28, ঊনত্রিশ: 29,
  ত্রিশ: 30, চল্লিশ: 40, পঞ্চাশ: 50, ষাট: 60, সত্তর: 70, আশি: 80, নব্বই: 90,
  একশো: 100, একশ: 100, দুইশো: 200, দুইশ: 200, তিনশো: 300, তিনশ: 300, চারশো: 400, চারশ: 400,
  পাঁচশো: 500, পাঁচশ: 500, ছয়শো: 600, ছয়শ: 600, সাতশো: 700, সাতশ: 700, আটশো: 800, আটশ: 800, নয়শো: 900, নয়শ: 900,
  // v0.17.0, F-06 — halves: আড়াই = 2.5, দেড় = 1.5 (as values, so
  // "আড়াই হাজার" reads 2,500 and "দেড় লাখ" reads 150,000), and
  // their hundred-compounds আড়াইশো = 250, দেড়শো = 150. সাড়ে is
  // not a value — it is a prefix modifier handled in wordAmounts
  // ("সাড়ে পাঁচ হাজার" = 5,500).
  আড়াই: 2.5, দেড়: 1.5, আড়াইশো: 250, দেড়শো: 150,
  // v0.23.15 — Whisper garbles from the 15 Dec live voice test:
  // পন্ছিশ/পোছিশ heard for পঁচিশ (25), একুষ for একুশ (21).
  পন্ছিশ: 25, পোছিশ: 25, পছিশ: 25, একুষ: 21,
};
const BN_SCALES: Record<string, number> = { শত: 100, হাজার: 1000, লাখ: 100000, লক্ষ: 100000, কোটি: 10000000 };
const EN_WORD_VALUES: Record<string, number> = {
  zero: 0, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9,
  ten: 10, eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16,
  seventeen: 17, eighteen: 18, nineteen: 19, twenty: 20, thirty: 30, forty: 40, fifty: 50,
  sixty: 60, seventy: 70, eighty: 80, ninety: 90,
};
const EN_SCALES: Record<string, number> = { hundred: 100, thousand: 1000, lakh: 100000, million: 1000000, crore: 10000000 };

type NumberToken =
  | { kind: "value"; n: number }
  | { kind: "scale"; n: number }
  | { kind: "digit"; n: number }
  // v0.17.0, F-06 — সাড়ে ("and a half") is a prefix modifier, not
  // a value: it adds half of the NEXT value's unit (see wordAmounts).
  | { kind: "half" };

function classifyNumberToken(token: string): NumberToken | null {
  // v0.17.0, F-06: সাড়ে prefixes a number word ("সাড়ে পাঁচ হাজার").
  if (token === "সাড়ে") return { kind: "half" };
  if (BN_WORD_VALUES[token] !== undefined) return { kind: "value", n: BN_WORD_VALUES[token] };
  // v0.23.15: a garbled number word reads as its clean form only when
  // the skeleton match is unambiguous — exactly one distinct value at
  // the best distance (0 = same skeleton, e.g. একুষ/একুশ; 1 = one edit,
  // e.g. পন্ছিশ/পঁচিশ). Two values tied is a guess, so it fails closed.
  if (/[\u0980-\u09FF]/.test(token)) {
    const sk = banglaSkeleton(token);
    if (sk.length >= 3) { // 2-char skeletons (আছে, দেবো) are ordinary words, never fuzzy numbers
      let best = 3;
      const values = new Set<number>();
      for (const [word, n] of Object.entries(BN_WORD_VALUES)) {
        const wsk = banglaSkeleton(word);
        // Distance-1 only for 4+ char skeletons: তারিখে (তরখ) is one
        // edit from ত্রিশ (তরস) and must never read as 30.
        const d = sk === wsk ? 0 : sk[0] === wsk[0] && sk.length >= 4 && wsk.length >= 3 ? editDistance(sk, wsk) : 3;
        if (d < best) { best = d; values.clear(); values.add(n); }
        else if (d === best) values.add(n);
      }
      if (best <= 1 && values.size === 1) return { kind: "value", n: [...values][0] };
    }
  }
  if (BN_SCALES[token] !== undefined) return { kind: "scale", n: BN_SCALES[token] };
  const lower = token.toLowerCase();
  if (EN_WORD_VALUES[lower] !== undefined) return { kind: "value", n: EN_WORD_VALUES[lower] };
  if (EN_SCALES[lower] !== undefined) return { kind: "scale", n: EN_SCALES[lower] };
  // A bare digit token ("৫", "5000") — only ever the multiplier at
  // the start of a run ("৫ হাজার"). A digit group with a comma
  // ("৫,০০০") is one token here and never matches this pattern, so
  // it stays the digit path's job and can never leak a fragment
  // (5, from "৫,০০০") into a word amount.
  if (/^[০-৯0-9]+$/.test(token)) {
    const folded = token.replace(/[০-৯]/g, (d) => String(BN_DIGITS.indexOf(d)));
    const n = Number(folded);
    if (Number.isFinite(n)) return { kind: "digit", n };
  }
  return null;
}

function isCurrencyToken(token: string): boolean {
  return token === "৳" || token.startsWith("টাকা") || /^taka/i.test(token) || /^tk$/i.test(token);
}

/** Every amount spelled out in number words in the text, each next to
 *  a currency marker (টাকা / taka / ৳). A number phrase with no marker
 *  — a date word like "তেরো তারিখে" — returns nothing. A bare digit
 *  run ("৫০০০ টাকা") returns nothing: digits belong to digitGroups,
 *  and a word parse must never invent a digit amount. */
/** The half a সাড়ে prefix adds to the value that follows it: half
 *  of that value's unit — 50 for a hundred-word (সাড়ে তিনশো = 350,
 *  সাড়ে পাঁচশো = 550, সাড়ে একশো = 150), 0.5 otherwise (সাড়ে পাঁচ
 *  = 5.5, সাড়ে বিশ = 20.5). A lone সাড়ে with no value after it adds
 *  nothing — the run fails closed on the amount check below. */
function halfValue(n: number): number {
  return n + (n >= 100 && n % 100 === 0 ? 50 : 0.5);
}

export function wordAmounts(text: string): number[] {
  const tokens = text
    .split(/\s+/)
    .map((t) => t.replace(/^[,\s।!?;:.()\[\]"'“”]+|[,\s।!?;:.()\[\]"'“”]+$/g, ""))
    .filter((t) => t.length > 0);
  const found: number[] = [];
  let i = 0;
  while (i < tokens.length) {
    if (!classifyNumberToken(tokens[i])) {
      i++;
      continue;
    }
    let current = 0;
    let result = 0;
    let j = i;
    let sawWord = false;
    // v0.17.0, F-06: a সাড়ে prefix waiting for its value ("সাড়ে
    // পাঁচ হাজার" = 5.5 × 1000). Cleared by a scale with no fresh
    // value — "পাঁচ সাড়ে হাজার" is not real Bangla, so a dangling
    // half is dropped rather than invented into the amount.
    let halfPending = false;
    while (j < tokens.length) {
      const t = classifyNumberToken(tokens[j]);
      if (!t) break;
      if (t.kind === "half") {
        halfPending = true;
        j++;
        continue;
      }
      if (t.kind === "scale") {
        halfPending = false;
        // A scale with no multiplier ("হাজার টাকা", "কয়েক হাজার
        // টাকা") is NOT an amount — fail closed. Only an explicit
        // multiplier counts ("পাঁচ হাজার" = 5 × 1000).
        if (t.n === 100) current = current * 100;
        else {
          result += current * t.n;
          current = 0;
        }
        sawWord = true;
        j++;
        continue;
      }
      if (t.kind === "value") {
        current += halfPending ? halfValue(t.n) : t.n;
        halfPending = false;
        sawWord = true;
        j++;
        continue;
      }
      // Digit token: only as the multiplier at the start of a run
      // ("৫ হাজার") — a digit after words ends the run.
      if (current === 0 && result === 0) {
        current = halfPending ? t.n + 0.5 : t.n;
        halfPending = false;
        j++;
        continue;
      }
      break;
    }
    if (sawWord && result + current > 0 && j < tokens.length && isCurrencyToken(tokens[j])) {
      found.push(result + current);
    }
    i = Math.max(j, i + 1);
  }
  return found;
}

/** The amount agreed in words in the model's own reply, when the
 *  marker carries no digit amount. Only when the reply holds exactly
 *  one distinct word amount — two different word amounts is ambiguous
 *  and leaves the amount undefined (the caller then uses the
 *  outstanding balance, as before). A digit amount in the marker
 *  always wins; this never overrides one. */
function wordAmountFromReply(reply: string): number | undefined {
  const words = wordAmounts(reply);
  if (words.length === 0) return undefined;
  if (new Set(words).size !== 1) return undefined;
  return words[0];
}

/** True when the transcript holds a repeat-back of this amount and date
 *  (an assistant turn with "নিশ্চিত" + the amount's digits + the ISO
 *  date or its weekday name) followed by an unambiguous user
 *  confirmation. */
/** The explicit date a repeat-back states in DIGITS: an ISO date or a
 *  day + month in Bangla/Latin digits ("২১ ডিসেম্বর", "21 December",
 *  "2026-12-21"). A weekday name alone is NOT a date here (v0.23.15):
 *  the model inferred "বুধবার ১৬ ডিসেম্বর" from a garbled "শোম্বার" the
 *  retailer meant as Monday 21 Dec, so a lock now needs the day-month
 *  digits the retailer actually heard and confirmed. Null when the
 *  turn states no digit date. */
export function digitDateFromText(text: string, todayISO: string): string | null {
  const folded = text.replace(/[০-৯]/g, (ch) => String(BN_DIGITS.indexOf(ch)));
  const iso = folded.match(/\d{4}-\d{2}-\d{2}/);
  if (iso) {
    const [y, m, d] = iso[0].split("-").map(Number);
    const dt = new Date(Date.UTC(y, m - 1, d));
    return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d ? iso[0] : null;
  }
  const dm = folded.match(new RegExp(`(^|[^\\d])(\\d{1,2})\\s+(${MONTH_PATTERN})`, "i"));
  if (!dm) return null;
  const day = Number(dm[2]);
  const month =
    BN_MONTHS.findIndex((m) => m === dm[3]) !== -1
      ? BN_MONTHS.findIndex((m) => m === dm[3])
      : EN_MONTHS.findIndex((m) => m.toLowerCase() === dm[3].toLowerCase());
  if (month < 0 || day < 1 || day > 31) return null;
  let year = Number(todayISO.slice(0, 4));
  let candidate = `${year}-${String(month + 1).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
  if (candidate < todayISO) {
    year += 1;
    candidate = `${year}-${String(month + 1).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
  }
  const dt = new Date(candidate + "T00:00:00Z");
  return dt.getUTCDate() === day && dt.getUTCMonth() === month ? candidate : null;
}

/** The amount a repeat-back states in DIGITS (Bangla or Latin),
 *  unambiguous: exactly one distinct digit amount once the date
 *  digits are stripped. An amount in words alone ("পাঁচ হাজার টাকা")
 *  is not enough to lock on (v0.23.15) — the retailer confirms the
 *  digits, so the digits are what must be in the repeat-back. */
export function digitAmountFromText(text: string): number | null {
  const folded = text.replace(/[০-৯]/g, (ch) => String(BN_DIGITS.indexOf(ch)));
  const stripped = folded
    .replace(/\d{4}-\d{2}-\d{2}/g, " ")
    .replace(new RegExp(`\\d{1,2}\\s+(?:${MONTH_PATTERN})`, "gi"), " ");
  const all = [...new Set(digitGroups(stripped))];
  return all.length === 1 ? all[0] : null;
}

/** True when the transcript holds an explicit repeat-back of this
 *  amount and date — an assistant turn with "নিশ্চিত" + the amount in
 *  digits + the date in digits (ISO or day-month, Bangla or Latin) —
 *  followed by an unambiguous user confirmation, with no later
 *  contradiction. v0.23.15 (live voice test): a weekday-only or
 *  word-amount repeat-back no longer counts, and a repeat-back whose
 *  terms differ from the retailer's own last stated proposal never
 *  counts — the model inferred Wed 16 Dec from a garbled Monday, and
 *  that inferred date must not lock over the retailer's Monday. */
export function hasRepeatBackConfirmation(history: CallTurn[], amount: number, dateISO: string): boolean {
  const d = new Date(dateISO + "T00:00:00Z");
  if (Number.isNaN(d.getTime())) return false;
  for (let i = history.length - 1; i >= 0; i--) {
    const turn = history[i];
    if (turn.role !== "assistant" || typeof turn.content !== "string") continue;
    if (!turn.content.includes("নিশ্চিত")) continue;
    const rbAmount = digitAmountFromText(turn.content);
    const rbDate = digitDateFromText(turn.content, dateISO);
    // A bare "নিশ্চিত" with no digit terms is not a repeat-back at
    // all — keep looking. A repeat-back stating digit terms that
    // differ supersedes any older one: it is the last word on terms.
    if (rbAmount === null && rbDate === null) continue;
    if (rbAmount !== amount || rbDate !== dateISO) return false;
    // The repeat-back must match the retailer's own last proposal
    // (fuzzy-read, so a garbled শোম্বার/পন্ছিশ still counts as the
    // Monday/25,000 they said). A model-inferred date or amount that
    // differs from it is a clarify, never a lock.
    // Weekday-only proposals compare by weekday: this gate has no
    // "today", and resolving "শোম্বার" from the lock date itself
    // would roll it a week past the Monday the retailer meant.
    if (!proposalMatchesTerms(history.slice(0, i), amount, dateISO)) return false;
    const after = history.slice(i + 1).filter((t) => t.role === "user" && typeof t.content === "string");
    if (after.length === 0 || !isConfirmationTurn(after[0].content as string)) return false;
    for (const u of after) {
      const c = u.content as string;
      if (isCantPay(c) || isStopRequest(c) || NO_TOKEN_RE.test(c)) return false;
      if (DISPUTE_WORDS.some((w) => c.toLowerCase().includes(w))) return false;
      const amt = agreedAmountFromText(c);
      if (amt !== null && amt !== amount) return false;
      const dt = agreedDateFromText(c, dateISO);
      if (dt !== null && dt !== dateISO) return false;
    }
    return true;
  }
  return false;
}

// ---------------------------------------------------------------------------
// Deterministic lock path (v0.19.0, item B5).
//
// The 9 Dec audit's headline gap: the Bangla negotiation closed a
// promise on the morning of 9 Dec but failed 3/3 live attempts in
// the audit — the model looped, emitted [NONE], and got the weekday
// wrong. A prompt alone cannot fix that: a prompt is a request, and
// the model can still ask the retailer who already said yes the same
// question a second time. So the server now closes the deal itself,
// in code, the moment the transcript shows the retailer confirmed
// twice — the repeat-back plus an unambiguous confirmation:
//
//   assistant: "আপনি কি নিশ্চিত, শুক্রবার ১১ ডিসেম্বর ৫,০০০ টাকা দেবেন?"
//   user:      "হ্যাঁ, ঠিক আছে।"
//
// When that shape is in the history, runCallTurn returns the PROMISE
// action WITHOUT calling the model at all — no Groq call is spent,
// no loop is possible, and no [NONE] can lose the agreement. The
// amount and date are read from the repeat-back turn by code
// (digits, Bangla number words, ISO date, day-month, or weekday
// mapped to the next occurrence from the Dhaka date) and validated
// against the outstanding balance and the due + 14 days bound, so
// the date and weekday always come from code, never from the model
// computing them. Anything ambiguous fails closed: the model path
// runs instead, exactly as before.
//
// The confirmation must be the FIRST user turn after the repeat-back
// — a changed amount or date, a can't-pay, a stop request, a no, or
// a dispute raised after the repeat-back vetoes it. Later user turns
// (the retailer repeating "হ্যাঁ, বললাম তো" while the model loops)
// must not contradict the deal either. Only the LAST repeat-back in
// the transcript counts: an older one is superseded.
// ---------------------------------------------------------------------------

/** Latin digits → Bangla digits ("5000" → "৫০০০"). Used for the
 *  deterministic closing reply, so the amount the server confirms
 *  is the same digits the retailer confirmed. */
export function toBanglaDigits(text: string): string {
  return String(text).replace(/[0-9]/g, (d) => BN_DIGITS[Number(d)]);
}

const MONTH_PATTERN = [...BN_MONTHS, ...EN_MONTHS].join("|");

/** The date a turn agrees, read from its own words: an ISO date, a
 *  day + month ("২০ ডিসেম্বর", "20 December" — the year is the
 *  Dhaka year, or the next one when the day-month has already
 *  passed), or a weekday name mapped to its next occurrence within
 *  the 7 days from today. All three are computed in code; the model
 *  never supplies a weekday. Null when the turn states no usable
 *  date, or the date is not a real calendar day. */
/** The weekday a turn names, fuzzy-read: শোম্বার/শম্বার/সম্বার all
 *  read as সোমবার (Monday) by skeleton. Exact names win; a garble
 *  counts only when its skeleton is within one edit of exactly one
 *  weekday — an equidistant garble is ambiguous and reads as no
 *  weekday, so the turn clarifies instead of guessing. */
export function weekdayFromText(text: string): { weekday: number; garbled: boolean } | null {
  const lower = text.toLowerCase();
  for (let w = 0; w < 7; w++) {
    if (text.includes(BN_WEEKDAYS[w]) || lower.includes(EN_WEEKDAYS[w])) return { weekday: w, garbled: false };
  }
  let best: { weekday: number; dist: number } | null = null;
  let tied = false;
  for (const token of speechTokens(text)) {
    const sk = banglaSkeleton(token);
    if (sk.length < 4) continue;
    for (let w = 0; w < 7; w++) {
      const wsk = banglaSkeleton(BN_WEEKDAYS[w]);
      const dist = sk === wsk ? 0 : sk[0] === wsk[0] ? editDistance(sk, wsk) : 3;
      if (dist > 1) continue;
      if (!best || dist < best.dist) { best = { weekday: w, dist }; tied = false; }
      else if (dist === best.dist && best.weekday !== w) tied = true;
    }
  }
  return best && !tied ? { weekday: best.weekday, garbled: true } : null;
}

export function agreedDateFromText(text: string, todayISO: string): string | null {
  const digitDate = digitDateFromText(text, todayISO);
  if (digitDate) return digitDate;
  // A day in number words + month ("একুষ ডিসেম্বর" = 21 December,
  // garble included) — the form Whisper returns when the retailer
  // speaks the date. The day word must sit right next to the month.
  const tokens = speechTokens(text);
  for (let i = 0; i < tokens.length; i++) {
    const month =
      BN_MONTHS.findIndex((m) => m === tokens[i]) !== -1
        ? BN_MONTHS.findIndex((m) => m === tokens[i])
        : EN_MONTHS.findIndex((m) => m === tokens[i]);
    if (month < 0) continue;
    for (const j of [i - 1, i + 1]) {
      if (j < 0 || j >= tokens.length) continue;
      const t = classifyNumberToken(tokens[j]);
      const day = t && (t.kind === "value" || t.kind === "digit") ? t.n : null;
      if (day === null || !Number.isInteger(day) || day < 1 || day > 31) continue;
      let year = Number(todayISO.slice(0, 4));
      let candidate = `${year}-${String(month + 1).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
      if (candidate < todayISO) {
        year += 1;
        candidate = `${year}-${String(month + 1).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
      }
      const dt = new Date(candidate + "T00:00:00Z");
      if (dt.getUTCDate() === day && dt.getUTCMonth() === month) return candidate;
    }
  }
  const named = weekdayFromText(text);
  if (named) {
    for (let i = 1; i <= 7; i++) {
      const candidate = addDaysISO(todayISO, i);
      if (new Date(candidate + "T00:00:00Z").getUTCDay() === named.weekday) return candidate;
    }
  }
  return null;
}

/** The amount a turn agrees, in taka: digits or Bangla/English number
 *  words, unambiguous (exactly one distinct amount). The date is
 *  stripped first — the day number in "১১ ডিসেম্বর" is a digit too,
 *  and must never read as an amount. Null when the turn states no
 *  amount or two different ones. */
export function agreedAmountFromText(text: string): number | null {
  // Fold Bangla digits first: the day-month strip below uses \d
  // (ASCII only), so "১১ ডিসেম্বর" must read as "11 ডিসেম্বর"
  // before stripping, or its 11 would read as an amount.
  const folded = text.replace(/[০-৯]/g, (ch) => String(BN_DIGITS.indexOf(ch)));
  const stripped = folded
    .replace(/\d{4}-\d{2}-\d{2}/g, " ")
    .replace(new RegExp(`\\d{1,2}\\s+(?:${MONTH_PATTERN})`, "gi"), " ")
    // A day in words before a month ("একুষ ডিসেম্বর") is a date, not
    // an amount — strip it before reading amounts (v0.23.15).
    .replace(new RegExp(`\\S+\\s+(?:${MONTH_PATTERN})`, "gi"), (m) => {
      const first = m.split(/\s+/)[0];
      const t = classifyNumberToken(first);
      return t && (t.kind === "value" || t.kind === "digit") ? " " : m;
    });
  const all = [...new Set([...digitGroups(stripped), ...wordAmounts(stripped)])];
  if (all.length !== 1) return null;
  return all[0];
}

/** A user turn that confirms unambiguously: a yes-word with no "না"
 *  standing on its own. v0.23.15: Whisper garbles count too — হ্যে
 *  (হ্যাঁ), তিকাছে (ঠিক আছে joined), নিশ্জিত (নিশ্চিত) — matched by
 *  skeleton/edit distance, token by token, so an ordinary word that
 *  merely contains a yes-substring never confirms. */
export function isConfirmationTurn(text: string): boolean {
  if (NO_TOKEN_RE.test(text)) return false;
  if (CONFIRM_RE.test(text)) return true;
  const tokens = speechTokens(text);
  for (let i = 0; i < tokens.length; i++) {
    if (fuzzyTokenEq(tokens[i], "হ্যাঁ") || fuzzyTokenEq(tokens[i], "নিশ্চিত")) return true;
    if (fuzzyTokenEq(tokens[i], "ঠিকআছে")) return true; // তিকাছে / ঠিকাছে, joined
    if (i + 1 < tokens.length && fuzzyTokenEq(tokens[i], "ঠিক") && fuzzyTokenEq(tokens[i + 1], "আছে")) return true;
  }
  return false;
}

/** The whole turn is only a confirmation ("হ্যে, তিকাছে, নিশ্জিত") —
 *  every token is a yes-word, nothing else is being said. Used by
 *  the browser negotiation's yes intent, where a proposal read-back
 *  is already on the table. */
export function isConfirmOnlyTurn(text: string): boolean {
  if (NO_TOKEN_RE.test(text)) return false;
  const tokens = speechTokens(text);
  if (tokens.length === 0) return false;
  const yesWords = ["হ্যাঁ", "হ্যা", "জি", "জী", "নিশ্চিত", "ঠিকআছে", "ঠিক", "আছে", "yes", "ok", "okay", "confirm", "confirmed", "haan", "ji"];
  return tokens.every((t) => yesWords.some((w) => fuzzyTokenEq(t, w)));
}

/** The retailer's own last stated terms before a repeat-back: the
 *  most recent user turn that states an amount and/or a date,
 *  fuzzy-read. A repeat-back that differs from these terms is the
 *  model inferring, not the retailer agreeing (v0.23.15). */
export function lastUserProposal(
  history: CallTurn[],
  todayISO: string
): { amount: number | null; date: string | null } | null {
  for (let i = history.length - 1; i >= 0; i--) {
    const turn = history[i];
    if (turn.role !== "user" || typeof turn.content !== "string") continue;
    const amount = agreedAmountFromText(turn.content);
    const date = agreedDateFromText(turn.content, todayISO);
    if (amount !== null || date !== null) return { amount, date };
  }
  return null;
}

/** True when the retailer's last stated terms match (amount, date):
 *  amount must equal when stated; an absolute date (digits or
 *  day-word + month) must equal; a weekday-only proposal must name
 *  the same weekday as the date. No stated terms = nothing to
 *  contradict. */
export function proposalMatchesTerms(history: CallTurn[], amount: number, dateISO: string): boolean {
  for (let i = history.length - 1; i >= 0; i--) {
    const turn = history[i];
    if (turn.role !== "user" || typeof turn.content !== "string") continue;
    const amt = agreedAmountFromText(turn.content);
    const absolute = digitDateFromText(turn.content, dateISO);
    const named = weekdayFromText(turn.content);
    // A day-word + month date is absolute too ("একুষ ডিসেম্বর").
    const wordDate = absolute === null && named === null ? agreedDateFromText(turn.content, dateISO) : null;
    if (amt === null && absolute === null && wordDate === null && named === null) continue;
    if (amt !== null && amt !== amount) return false;
    if (absolute !== null) return absolute === dateISO;
    if (wordDate !== null) return wordDate === dateISO;
    if (named !== null) return named.weekday === new Date(dateISO + "T00:00:00Z").getUTCDay();
    return true;
  }
  return true;
}

/** Known Whisper garble tokens from the live voice test, plus any
 *  token that only fuzzy-matches a weekday/number word. A turn
 *  carrying one is read deterministically (proposal → digit
 *  repeat-back, or clarify) — never handed to the model to guess. */
const GARBLE_TOKENS = new Set(["শোম্বার", "শম্বার", "সম্বার", "পন্ছিশ", "পোছিশ", "পছিশ", "একুষ", "কর্বেন্না", "হ্যে", "তিকাছে", "নিশ্জিত"]);
export function hasGarbledTerm(text: string): boolean {
  if (speechTokens(text).some((t) => GARBLE_TOKENS.has(t))) return true;
  if (weekdayFromText(text)?.garbled) return true;
  return speechTokens(text).some(
    (t) => /[\u0980-\u09FF]/.test(t) && BN_WORD_VALUES[t] === undefined && classifyNumberToken(t)?.kind === "value"
  );
}

// Words that raise a problem with the goods or the bill — a dispute
// raised after the repeat-back vetoes the deterministic lock, so a
// promise is never locked over a complaint the model has not heard.
const DISPUTE_WORDS = ["নষ্ট", "ভাঙা", "ভুল", "damaged", "wrong"];

export function deterministicConfirmation(
  history: CallTurn[],
  todayISO: string,
  latestDateISO: string,
  outstanding: number
): { amount: number; date: string } | null {
  for (let i = history.length - 1; i >= 0; i--) {
    const turn = history[i];
    if (turn.role !== "assistant" || typeof turn.content !== "string") continue;
    if (!turn.content.includes("নিশ্চিত")) continue;
    // v0.23.15: the repeat-back must carry the amount AND the date in
    // digits (Bangla or Latin). A weekday-only or word-amount
    // repeat-back is not lockable — the model inferred Wed 16 Dec
    // from a garbled Monday and the old path locked a date the
    // retailer never confirmed.
    const amount = digitAmountFromText(turn.content);
    const date = digitDateFromText(turn.content, todayISO);
    // Not a repeat-back at all (a bare "নিশ্চিত?" with no amount or
    // date) — keep looking at older turns.
    if (amount === null || date === null) continue;
    // The last repeat-back is unusable — an older one is superseded,
    // so the deal is not confirmed, full stop.
    if (amount <= 0 || amount > outstanding) return null;
    if (date < todayISO || date > latestDateISO) return null;
    // The repeat-back must match the retailer's own last proposal
    // (fuzzy-read). A model-inferred amount/date that differs from
    // what the retailer said never locks — it clarifies instead.
    if (!proposalMatchesTerms(history.slice(0, i), amount, date)) return null;
    const after = history
      .slice(i + 1)
      .filter((t) => t.role === "user" && typeof t.content === "string");
    if (after.length === 0) return null;
    // The first user turn after the repeat-back must confirm it.
    if (!isConfirmationTurn(after[0].content as string)) return null;
    // Every later user turn must not contradict the deal.
    for (const u of after) {
      const c = u.content as string;
      if (isCantPay(c) || isStopRequest(c)) return null;
      if (NO_TOKEN_RE.test(c)) return null;
      if (DISPUTE_WORDS.some((w) => c.toLowerCase().includes(w))) return null;
      const amt = agreedAmountFromText(c);
      if (amt !== null && amt !== amount) return null;
      const d = agreedDateFromText(c, todayISO);
      if (d !== null && d !== date) return null;
    }
    return { amount, date };
  }
  return null;
}

/** The deterministic closing reply when the retailer confirmed the
 *  repeat-back: thanks, and the agreed amount + date back, with the
 *  weekday and month computed from the ISO date in code. Wording
 *  UNVERIFIED by a native speaker, like the rest of the Bangla copy
 *  in this file. */
/** The deterministic digit repeat-back: weekday + day-month digits +
 *  amount digits + নিশ্চিত — exactly the shape the lock gate accepts,
 *  built from code-parsed terms, never from the model's inference. */
export function repeatBackReply(amount: number, dateISO: string): string {
  const d = new Date(dateISO + "T00:00:00Z");
  const weekday = BN_WEEKDAYS[d.getUTCDay()];
  const day = toBanglaDigits(String(d.getUTCDate()));
  const month = BN_MONTHS[d.getUTCMonth()];
  const amt = toBanglaDigits(amount.toLocaleString("en-US"));
  return `আপনি কি নিশ্চিত, ${weekday} ${day} ${month} ${amt} টাকা দেবেন?`;
}

export function confirmationClosingReply(amount: number, dateISO: string): string {
  const d = new Date(dateISO + "T00:00:00Z");
  const weekday = BN_WEEKDAYS[d.getUTCDay()];
  const day = toBanglaDigits(String(d.getUTCDate()));
  const month = BN_MONTHS[d.getUTCMonth()];
  const amt = toBanglaDigits(amount.toLocaleString("en-US"));
  return `ধন্যবাদ। নিশ্চিত করলাম — ${weekday}, ${day} ${month} ${amt} টাকা দেবেন।`;
}

/** Fallback greeting when the model cannot be reached (Groq down): the
 *  phone call still starts with a real Bangla greeting instead of dying.
 *  States the OUTSTANDING balance (v0.11.16, review P1 item 4), never
 *  the original total. */
export async function greetingFallback(invoice: InvoiceRow, shop: ShopRow | undefined): Promise<string> {
  const outstanding = netFace(invoice) - (await paidTotalForInvoice(invoice.id));
  // v0.12.1, post-§16 owner-approved batch (audit J-P0-08): the
  // greeting states the caller is an automated assistant, in Bangla,
  // before any payment ask — including here, the deterministic
  // fallback used when Groq is down, so the disclosure survives an
  // AI outage. Wording UNVERIFIED by a native speaker.
  return `আসসালামু আলাইকুম, আমি DueMate-এর স্বয়ংক্রিয় সহকারী। আপনার দোকানের একটি চালানে ${formatTaka(outstanding)} বাকি আছে। হিসাবটা কি ঠিক আছে?`;
}

// Phrases (Bangla + English) that mean "stop calling me". Checked against
// the retailer's transcribed words on every phone turn; a match flips the
// shop's call permission off and ends the call.
//
// v0.17.0, F-05: colloquial/informal refusals count too — "আর ফোন
// কইরেন না" (কইরেন = colloquial "do", normalised to করবেন below),
// "আমাকে আর বিরক্ত করবেন না" ("don't bother me any more"), "আর ফোন
// করিস না" (informal "you"). The symmetric কল forms are listed
// alongside the ফোন ones.
const STOP_PHRASES = [
  "আর ফোন করবেন না",
  "আর কল করবেন না",
  "ফোন করবেন না",
  "কল করবেন না",
  "আর ডাকবেন না",
  "ফোন দিবেন না",
  "আর বিরক্ত করবেন না",
  "ফোন করিস না",
  "কল করিস না",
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
// v0.17.0, F-05: কইরেন/কইরো are the colloquial forms of করবেন
// ("আর ফোন কইরেন না", "আর ফোন কইরো না") — same normalisation.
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
    .replace(/কইরেন(?=[\s,।?!]|$)/g, "করবেন")
    .replace(/কইরো(?=[\s,।?!]|$)/g, "করবেন")
    .replace(/ডাকেন(?=[\s,।?!]|$)/g, "ডাকবেন")
    .replace(/দেবেন(?=[\s,।?!]|$)/g, "দিবেন");
}

// A refusal quoted to deny it — "কল করবেন না বলিনি" ("I didn't say
// 'don't call'") — must NOT revoke. A stop-phrase occurrence counts
// only when the text right after it does not start with a denial
// (বলিনি / বলি নি / বলিনাই / বলি নাই). v0.17.0, F-05 + F-16.
//
// The English equivalent (v0.19.0, item A3): the denial comes BEFORE
// the phrase — "I didn't say don't call", "I never said stop
// calling" — so the text right BEFORE the phrase is checked too, for
// a denial of saying it ("didn't / did not / never" + "say / tell /
// said / told", with an optional quote between the denial and the
// phrase: "I didn't say 'don't call'"). An affirmation is not a
// denial: "I said don't call" has no didn't/never, so it still
// revokes — the retailer is confirming they did say it.
const DENIAL_AFTER_RE = /^\s*বলি\s*(নি|নাই)/;
const DENIAL_BEFORE_RE = /\b(didn'?t|did\s+not|never)\s+(say|tell|said|told)\s*["'“”]*\s*$/i;
const WORD_BOUNDARY_RE = /[\s,।?!.]/;

// v0.23.15 — fuzzy stop detection (live voice test 15 Dec): Whisper
// heard "আর ফোন কর্বেন্না" for "আর ফোন করবেন না" and exact matching
// read it as an ordinary turn, so the model saved the refusal
// instead of revoking permission. Token patterns on skeletons:
//   (আর)? (ফোন|কল) (করবেন|করেন|করিস|কইরেন|দিবেন|দেবেন) না
//   (আর)? (ফোন|কল) করা? বন্ধ (করুন)?   — "ফোন করা বন্ধ করুন"
//   (আর) (ফোন|কল) না                  — "আর কল না"
//   বিরক্ত (করবেন|…) না, ডাকবেন না
// A negation (না, a joined …ন্না, or বন্ধ) is ALWAYS required, so
// "ফোন করুন" / "আর ফোন করবেন?" / promise speech never match. A
// quoted-and-denied refusal ("কল করবেন না বলিনি") still does not
// revoke: a denial right after the pattern vetoes that occurrence.
const STOP_CALL_WORDS = ["ফোন", "কল"];
const STOP_VERBS = ["করবেন", "করেন", "করিস", "কইরেন", "কইরো", "দিবেন", "দেবেন", "দিয়েন"];
function isFuzzyStopRequest(text: string): boolean {
  const tokens = speechTokens(text);
  const isCall = (t: string) => STOP_CALL_WORDS.some((w) => fuzzyTokenEq(t, w));
  const isVerb = (t: string) => STOP_VERBS.some((w) => fuzzyTokenEq(t, w));
  // A verb with the negation joined on: কর্বেন্না / করবেন্না / করেন্না.
  const isJoinedNegVerb = (t: string) =>
    /(ন্না|বেন্না|রেন্না)$/.test(t) && STOP_VERBS.some((w) => banglaSkeleton(t) === banglaSkeleton(w + "না") || fuzzyTokenEq(t.replace(/না$/, ""), w));
  const isNa = (t: string) => t === "না";
  const isBondho = (t: string) => fuzzyTokenEq(t, "বন্ধ");
  const deniedAfter = (idx: number) =>
    idx < tokens.length && (fuzzyTokenEq(tokens[idx], "বলিনি") || fuzzyTokenEq(tokens[idx], "বলিনাই") ||
      (fuzzyTokenEq(tokens[idx], "বলি") && idx + 1 < tokens.length && (tokens[idx + 1] === "নি" || tokens[idx + 1] === "নাই")));
  // Bare refusals in call context: the whole turn is just
  // "করবেন না" / "কর্বেন্না" / "বন্ধ করুন" (optionally with আর).
  const bare = tokens[0] && fuzzyTokenEq(tokens[0], "আর") ? tokens.slice(1) : tokens;
  if (bare.length === 1 && isJoinedNegVerb(bare[0])) return true;
  if (bare.length === 2 && isVerb(bare[0]) && isNa(bare[1])) return true;
  if (bare.length === 2 && isBondho(bare[0]) && fuzzyTokenEq(bare[1], "করুন")) return true;
  for (let i = 0; i < tokens.length; i++) {
    // (ফোন|কল) … patterns
    if (isCall(tokens[i])) {
      const a = tokens[i + 1], b = tokens[i + 2], c = tokens[i + 3];
      if (a && isJoinedNegVerb(a) && !deniedAfter(i + 2)) return true;
      if (a && isVerb(a) && b && isNa(b) && !deniedAfter(i + 3)) return true;
      if (a && isNa(a) && i > 0 && fuzzyTokenEq(tokens[i - 1], "আর") && !deniedAfter(i + 2)) return true; // আর কল না
      // Bare "ফোন বন্ধ" is NOT a stop — "আমার ফোন বন্ধ ছিল" means the
      // phone was off. Only "ফোন করা বন্ধ" / "বন্ধ করুন" refuse calls.
      if (a && fuzzyTokenEq(a, "করা") && b && isBondho(b) && !deniedAfter(i + 3)) return true; // ফোন করা বন্ধ (করুন)
      if (a && fuzzyTokenEq(a, "করা") && b && isBondho(b) && c && fuzzyTokenEq(c, "করুন")) return true;
    }
    // বিরক্ত/ডাকবেন … না without a call word
    if ((fuzzyTokenEq(tokens[i], "বিরক্ত") || fuzzyTokenEq(tokens[i], "ডাকবেন")) ) {
      const a = tokens[i + 1], b = tokens[i + 2];
      if (fuzzyTokenEq(tokens[i], "ডাকবেন") && a && isNa(a) && !deniedAfter(i + 2)) return true;
      if (a && isVerb(a) && b && isNa(b) && !deniedAfter(i + 3)) return true;
      if (a && isJoinedNegVerb(a) && !deniedAfter(i + 2)) return true;
    }
    // বন্ধ করুন with a call word anywhere before it ("কল করা বন্ধো করুন"
    // is covered above; "আর ফোন, বন্ধ করুন" lands here).
    if (isBondho(tokens[i]) && tokens[i + 1] && fuzzyTokenEq(tokens[i + 1], "করুন") &&
        tokens.slice(0, i).some(isCall) && !deniedAfter(i + 2)) return true;
  }
  return false;
}

export function isStopRequest(text: string): boolean {
  // Bare stop words as the whole turn (v0.25.6, D1): a retailer who
  // just says "stop", "thamun" or "থামুন" in the practice conversation
  // has asked to stop — it must end with an acknowledgement, not be
  // read as an ordinary turn. Whole-turn only, so "stop the delivery"
  // or "don't stop" never match.
  const bare = text.trim().toLowerCase().replace(/[.!।]+$/, "").trim();
  if (/^(?:please\s+)?(?:stop|just stop|thamun|thamen|thamo|থামুন|থামেন|থামো)(?:\s+please)?$/.test(bare)) return true;
  if (isFuzzyStopRequest(text)) return true;
  const lower = normaliseStopText(text.toLowerCase());
  return STOP_PHRASES.some((p) => {
    let from = 0;
    for (;;) {
      const at = lower.indexOf(p, from);
      if (at === -1) return false;
      // Word-boundary guards: the phrase must start and end at a
      // word edge — "ফোন করবেন নাকি?" ("will you call, or what?")
      // is a question, not a refusal, and must not match.
      const startOk = at === 0 || WORD_BOUNDARY_RE.test(lower[at - 1]);
      const after = lower.slice(at + p.length);
      const endOk = after.length === 0 || WORD_BOUNDARY_RE.test(after[0]);
      // A denial before the phrase ("I didn't say don't call") or
      // after it ("কল করবেন না বলিনি") means the retailer is quoting
      // the refusal to deny it, not making it.
      const denied = DENIAL_AFTER_RE.test(after) || DENIAL_BEFORE_RE.test(lower.slice(0, at));
      if (startOk && endOk && !denied) return true;
      from = at + p.length;
    }
  });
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
export async function lockAgreedPromise(
  invoiceId: number,
  date: string,
  amount?: number,
  history?: CallTurn[]
): Promise<{ ok: true; promiseId: number } | { ok: false; error: string }> {
  const gate = await canPhoneCall(invoiceId);
  if (!gate.ok) return { ok: false, error: gate.error };
  const { invoice, shop } = gate;
  // E2 (Batch 2, v0.13.0, audit J-P0-07): the date bounds are
  // enforced server-side, not just in the prompt. The 90-day outer
  // bound is the API's own rule (validatePromiseDate); the due + 14
  // days bound is the negotiation bound the model is told. Past dates
  // ARE rejected here — validatePromiseDate refuses any date before
  // the Dhaka calendar date (Batch 3, v0.14.0, owner decision
  // 2026-12-03 23:44, "whatever is realistic do it").
  const dateError = validatePromiseDate(date);
  if (dateError) return { ok: false, error: dateError };
  const latestDate = addDaysISO(invoice.due_date, 14);
  if (date > latestDate) {
    return {
      ok: false,
      error: `The agreed date ${date} is later than the latest date the call can agree (due date + 14 days: ${latestDate}) — agree an earlier date.`,
    };
  }
  const outstanding = netFace(invoice) - (await paidTotalForInvoice(invoice.id));
  // E3 (Batch 2, v0.13.0, audit J-P0-07): never silently clamp a
  // marker amount above the outstanding to a different figure — reject
  // it, so the model repeats the correct amount back and the retailer
  // confirms that figure instead of locking one never agreed.
  if (amount !== undefined && amount > outstanding) {
    return {
      ok: false,
      error: `The agreed amount ${formatTaka(amount)} is more than the outstanding balance of ${formatTaka(outstanding)} — repeat the correct amount back and ask the retailer to confirm it.`,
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
  const lock = await lockPromiseAtomic(invoiceId, amt, date);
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
