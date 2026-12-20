// DueMate rules engine — deterministic, no AI decides money.
// Pure functions only: same input, same output, unit-tested in tests/rules.test.ts.
// NOTE: this module is imported by client components (PromisePanel), so it
// must not import any node:* module. Receipt hashing lives in
// lib/receipts.ts (server-only) for exactly that reason.
// lib/dates is pure (no node:* imports), so it is safe here too.
import { formatDateBD, dhakaTodayISO } from "./dates.ts";
import { formatTaka } from "./format.ts";

export interface DeliveryRule {
  shiftPerLateDay: number;
  maxShiftDays: number;
}

/** Parse a stored delivery rule (JSON text). Anything unparseable or out
 *  of range falls back to the default: 1 day shifted per late day, max 7. */
export function parseDeliveryRule(raw: string | null | undefined): DeliveryRule {
  const fallback: DeliveryRule = { shiftPerLateDay: 1, maxShiftDays: 7 };
  if (!raw) return fallback;
  try {
    const parsed = JSON.parse(raw) as Partial<DeliveryRule>;
    const shiftPerLateDay = Number(parsed.shiftPerLateDay);
    const maxShiftDays = Number(parsed.maxShiftDays);
    return {
      shiftPerLateDay:
        Number.isFinite(shiftPerLateDay) && shiftPerLateDay >= 0 && shiftPerLateDay <= 3
          ? shiftPerLateDay
          : fallback.shiftPerLateDay,
      maxShiftDays:
        Number.isFinite(maxShiftDays) && maxShiftDays >= 0 && maxShiftDays <= 14
          ? Math.floor(maxShiftDays)
          : fallback.maxShiftDays,
    };
  } catch {
    return fallback;
  }
}

/** Two-Way Promise shift under a distributor's own rule: each late delivery
 *  day moves the payment date by shiftPerLateDay days, capped at
 *  maxShiftDays. */
export function applyDeliveryRule(lateDays: number, rule: DeliveryRule): number {
  return Math.min(Math.max(0, Math.floor(lateDays)) * rule.shiftPerLateDay, rule.maxShiftDays);
}

/** Two-way fairness panel dates (v0.23.9 retest): once a late delivery
 *  has moved a promise, promised_date IS the adjusted date and
 *  original_promised_date is the base — shifting promised_date again
 *  double-counted the lateness (18 Dec → locked 22 Dec, panel showed
 *  22 PROMISED / 26 ADJUSTED). Base is always the original date when
 *  one is recorded; adjusted is then the locked date itself. Only a
 *  promise with no recorded original gets the rule applied here. */
export function fairnessDates(input: {
  promisedDate: string;
  originalPromisedDate?: string | null;
  deliveryLateDays: number;
  rule: DeliveryRule;
}): { promised: string; adjusted: string; shiftDays: number } {
  const promised = String(input.promisedDate).slice(0, 10);
  const original = input.originalPromisedDate
    ? String(input.originalPromisedDate).slice(0, 10)
    : null;
  if (original && original !== promised) {
    const shiftDays = Math.max(
      0,
      Math.round((Date.parse(promised) - Date.parse(original)) / 86400000)
    );
    return { promised: original, adjusted: promised, shiftDays };
  }
  const shiftDays = applyDeliveryRule(input.deliveryLateDays, input.rule);
  return { promised, adjusted: shiftDueDate(promised, shiftDays), shiftDays };
}

/** A promise may never exceed what is still owed on the invoice.
 *  `outstandingBalance` is the invoice amount minus matched payments
 *  (lib/db.ts paidTotalForInvoice) — NOT the original invoice total.
 *  Callers must pass the outstanding balance; passing the original
 *  total would let a promise exceed what is still owed (v0.11.16,
 *  review P1 item 4). Returns an error string, or null when the amount
 *  is acceptable. */
export function validatePromiseAmount(amount: number, outstandingBalance: number): string | null {
  if (!Number.isSafeInteger(amount) || amount <= 0) return "amount must be a positive number in whole taka";
  if (amount > outstandingBalance) {
    return `promise of ${formatTaka(amount)} exceeds the outstanding balance of ${formatTaka(outstandingBalance)}`;
  }
  return null;
}

// ---------------------------------------------------------------------------
// Promise-date validation (v0.11.2, review item 2b).
//
// SERVER RULE — a promised_date must be a real calendar date in
// yyyy-mm-dd form, no more than MAX_PROMISE_DAYS_AHEAD (90) days from
// today, and never before today. The choice of 90 days is the server's
// own outer bound: the AI call prompt (lib/call.ts) states no numeric
// max of its own — it only lists the next seven days for weekday
// naming, and caps the date it negotiates at the invoice due date +
// 14 days — so a promise created through the API needs its own limit,
// and 90 days is it. A date further out than that is refused with
// 400, never silently clamped. The lower bound (today or later) is
// the owner's decision of 2026-12-03 23:44 ("whatever is realistic
// do it"): a promise for a date that has already passed cannot be
// kept, so it cannot be locked — this replaced the old deliberate
// decision to allow past dates (Batch 2 pinned it as open).
// ---------------------------------------------------------------------------

/** Maximum promised_date: 90 days from today (server rule, see above). */
export const MAX_PROMISE_DAYS_AHEAD = 90;

/** Validate a promised_date. Returns an error string, or null when the
 *  date is acceptable. Rejects non-dates ("tomorrow", "2026-13-01"),
 *  impossible calendar dates (2026-02-30 — the Date constructor would
 *  silently roll that to 2026-03-02, so the round-trip check matters),
 *  dates BEFORE today, and dates more than MAX_PROMISE_DAYS_AHEAD
 *  from today.
 *
 *  Past dates (Batch 3, v0.14.0 — owner decision 2026-12-03 23:44,
 *  "whatever is realistic do it"): a promise is a commitment to pay
 *  on a date, and a date that has already passed is nonsense the
 *  moment it is created — so the promise date must be today or later
 *  (Dhaka calendar date). This replaces the old deliberate decision
 *  to allow past dates (Batch 2 pinned it as open; the owner has now
 *  decided). The bound is enforced here, in the ONE date rule every
 *  promise path calls — POST /api/promises, lockPromiseAtomic, and
 *  lockAgreedPromise — so all paths agree. lib/importRows.ts
 *  isRealCalendarDate deliberately opts OUT of both bounds (a khata
 *  due date is an invoice date, and overdue invoices are exactly
 *  what a khata holds). */
export function validatePromiseDate(dateISO: string, todayISO?: string): string | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateISO)) {
    return "promisedDate must be a real date in yyyy-mm-dd form";
  }
  const [year, month, day] = dateISO.split("-").map(Number);
  const parsed = new Date(Date.UTC(year, month - 1, day));
  if (
    parsed.getUTCFullYear() !== year ||
    parsed.getUTCMonth() !== month - 1 ||
    parsed.getUTCDate() !== day
  ) {
    return "promisedDate must be a real calendar date";
  }
  // v0.12.0, §16 item 5: "today" is the Dhaka date, never the UTC
  // date — before 06:00 Dhaka the UTC date is still yesterday.
  const today = todayISO ?? dhakaTodayISO();
  // Past-date rejection (Batch 3, v0.14.0 — owner decision
  // 2026-12-03 23:44): a promise for a date that has already passed
  // cannot be kept, so it cannot be locked.
  if (dateISO < today) {
    return "promisedDate must be today or later — a promise for a date that has already passed cannot be kept";
  }
  const latest = addDaysISO(today, MAX_PROMISE_DAYS_AHEAD);
  if (dateISO > latest) {
    return `promisedDate must be within ${MAX_PROMISE_DAYS_AHEAD} days of today (no later than ${latest})`;
  }
  return null;
}

export type CashOutcome = "installment" | "settled" | "overpaid";

/** Cash settlement outcome from the totals. Overpaying still settles the
 *  invoice (the money was received) but must be reported, never swallowed. */
export function cashOutcome(
  paidTotal: number,
  invoiceAmount: number
): { outcome: CashOutcome; excess: number } {
  if (paidTotal > invoiceAmount) return { outcome: "overpaid", excess: paidTotal - invoiceAmount };
  if (paidTotal >= invoiceAmount) return { outcome: "settled", excess: 0 };
  return { outcome: "installment", excess: 0 };
}

export interface LockResult {
  allowed: boolean;
  remaining: number; // room left under the cap AFTER this check (before accepting)
  reason: string;
}

// ---------------------------------------------------------------------------
// The weekly Promise Lock window (v0.11.0, Phase 2 item 2a).
//
// DEFINITION — a promise consumes cap only in the ISO week (Monday–
// Sunday) of its promised_date. The locked total for a new promise is
// the sum of LOCKED promises whose promised_date falls in the SAME ISO
// week as the new promise's promised_date — a promise in next week's
// window consumes none of this week's cap, and a promise from last week
// has already stopped counting. The ISO week is the week containing the
// Thursday (ISO 8601): week 1 is the week with the year's first
// Thursday, so a week never straddles two week-numbering years. The
// key is "YYYY-Www" of the week-numbering year, e.g. 2026-12-12 (a
// Saturday) and 2026-12-07 (the Monday of that week) are both
// "2026-W50". lib/db.ts lockedTotalForShop does the filtering; these
// helpers are the pure, unit-tested definition of the window.
// ---------------------------------------------------------------------------

/** ISO week key "YYYY-Www" for an ISO yyyy-mm-dd date. An unparseable
 *  date returns the input itself, so it lands in a bucket of one and
 *  never silently joins another week's total. */
export function isoWeekKey(dateISO: string): string {
  const d = new Date(dateISO + "T00:00:00Z");
  if (Number.isNaN(d.getTime())) return dateISO;
  // Monday = 0 … Sunday = 6.
  const day = (d.getUTCDay() + 6) % 7;
  // The Thursday of this week decides the week-numbering year.
  const thursday = new Date(d);
  thursday.setUTCDate(d.getUTCDate() - day + 3);
  const year = thursday.getUTCFullYear();
  const jan1 = new Date(Date.UTC(year, 0, 1));
  const jan1Day = (jan1.getUTCDay() + 6) % 7;
  const firstThursday = new Date(jan1);
  firstThursday.setUTCDate(1 - jan1Day + 3);
  const week = 1 + Math.round((thursday.getTime() - firstThursday.getTime()) / (7 * 86400000));
  return `${year}-W${String(week).padStart(2, "0")}`;
}

/** True when two ISO dates fall in the same ISO week (Mon–Sun). */
export function sameIsoWeek(aISO: string, bISO: string): boolean {
  return isoWeekKey(aISO) === isoWeekKey(bISO);
}

/** Promise Lock: a retailer's locked promises across all distributors may
 *  never exceed the weekly cap the retailer set for themselves. */
export function checkPromiseLock(
  weeklyCap: number,
  lockedTotal: number,
  newAmount: number
): LockResult {
  const remaining = weeklyCap - lockedTotal;
  if (newAmount <= 0) {
    return { allowed: false, remaining, reason: "Amount must be positive" };
  }
  if (newAmount <= remaining) {
    return { allowed: true, remaining, reason: "Within the retailer's weekly cap" };
  }
  return {
    allowed: false,
    remaining,
    reason: "Exceeds the retailer's weekly cap",
  };
}

/** Two-Way Promise: if delivery is late by N days, the payment due date
 *  shifts later by exactly N days. Dates are ISO yyyy-mm-dd, UTC-safe. */
export function shiftDueDate(dueDateISO: string, deliveryLateDays: number): string {
  const d = new Date(dueDateISO + "T00:00:00Z");
  d.setUTCDate(d.getUTCDate() + Math.max(0, Math.floor(deliveryLateDays)));
  return d.toISOString().slice(0, 10);
}

export function addDaysISO(dateISO: string, days: number): string {
  const d = new Date(dateISO + "T00:00:00Z");
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/** Instalment plan dates (v0.14.0, Batch 3, audit J-P1-02): the first
 *  instalment is due on the date the retailer agreed; each later one
 *  is due 7 days after the previous — a weekly cadence, stated here
 *  once so every caller derives the same schedule. */
export function instalmentPlanDates(firstDateISO: string, count: number): string[] {
  const dates: string[] = [];
  for (let i = 0; i < count; i++) dates.push(addDaysISO(firstDateISO, i * 7));
  return dates;
}

export interface PromiseOption {
  label: string;
  amount?: number; // the amount this option locks now - absent on the partial option (v0.11.17)
  needsAmount?: boolean; // true on the partial option: the user types a proposed amount
  date: string; // promised date, yyyy-mm-dd
  installments?: { count: number; amounts: number[] }; // amounts sum to the invoice amount
}

/**
 * Promise Lock offers: up to 3 ways to pay that fit, computed server-side.
 *
 * PRIVACY — absolute: an option may only ever carry the invoice's own
 * amount/date. The weekly cap, the locked total and the remaining room
 * are NEVER in a label, an amount or a date — a number that only exists
 * because of the cap must not appear. In particular the partial-payment
 * option carries NO amount at all (v0.11.17): the room is the
 * partial amount, so neither the label nor an amount field may carry it.
 * The partial option says only when it is due and asks the
 * retailer/staff to type a proposed amount instead; the server validates it
 * against the outstanding balance and the Lock inside the transaction.
 *
 * suggestedAmount (the room, capped at the invoice amount) is still
 * computed here, but it is INTERNAL ONLY: no distributor-visible
 * response may return it (v0.11.16, review P1 item 2 — the promises
 * GET/POST routes drop it). Callers that need a number for the next
 * step must use the options, never this field.
 *
 * (a) pay in full by the invoice due date — only when it fits;
 * (b) a partial payment by a near date — only when the room is
 *     positive but smaller than the invoice;
 * (c) installments splitting the invoice into 2–3 payments, first
 *     installment at least ceil(amount / 3) — the same minimum the AI
 *     call negotiates with — only when that first installment fits.
 *     The label says FIRST instalment and names the rest as still to
 *     arrange: only the first instalment is locked and stored when the
 *     retailer picks it (v0.11.16, review P1 item 4 decision) — the
 *     later amounts are the schedule, not locked promises.
 */
export function promiseOptions(
  invoice: { amount: number; dueDateISO: string },
  shop: { weeklyCap: number; distributorName?: string },
  lockedTotal: number,
  todayISO?: string
): { options: PromiseOption[]; suggestedAmount: number } {
  // v0.12.0, §16 item 5: "today" is the Dhaka date (see above).
  const today = todayISO ?? dhakaTodayISO();
  const room = Math.max(0, shop.weeklyCap - lockedTotal);
  const amount = invoice.amount;
  // The suggestion is "the amount that would fit": the room under the cap,
  // but never more than the invoice itself — an amount above the invoice
  // can never fit (v0.10.0, item E). INTERNAL ONLY (v0.11.16, review P1
  // item 2): no distributor-visible response may return it. The model
  // never sees the room either — buildCallSystem (lib/call.ts) gets no
  // room number at all; the server validates the agreed amount after
  // the retailer agrees.
  const suggestedAmount = Math.min(room, amount);
  const dueDate = invoice.dueDateISO;
  const nearDate =
    dueDate >= today ? (addDaysISO(today, 3) <= dueDate ? addDaysISO(today, 3) : dueDate) : addDaysISO(today, 3);

  // The distributor name (if known) rides on every label so the retailer
  // sees whose offer this is. It is a name only — never a cap number.
  const dist = shop.distributorName ? ` (${shop.distributorName})` : "";
  const options: PromiseOption[] = [];

  if (amount > 0 && amount <= room) {
    options.push({ label: `Pay in full — ${formatTaka(amount)} by ${formatDateBD(dueDate)}${dist}`, amount, date: dueDate });
  }
  if (room > 0 && room < amount) {
    // No amount anywhere on this option (v0.11.17): the partial
    // amount IS the room, so neither the label nor an amount field may carry it.
    // The retailer/staff types a proposed amount instead (v0.11.17).
    options.push({ label: `Partial payment by ${formatDateBD(nearDate)}${dist}`, date: nearDate, needsAmount: true });
  }
  const minFirst = Math.ceil(amount / 3);
  if (amount > 0 && minFirst > 0 && minFirst <= room) {
    const remainder = amount - minFirst;
    const second = Math.ceil(remainder / 2);
    const amounts = [minFirst, second, remainder - second].filter((n) => n > 0);
    if (amounts.length >= 2) {
      // First-instalment wording (v0.11.16, review P1 item 4 decision):
      // only this first amount is locked when the retailer picks the
      // option; the rest is the schedule, explicitly still to arrange.
      options.push({
        label:
          amounts.length === 3
            ? `First of 3 payments — ${formatTaka(amounts[0])} by ${formatDateBD(dueDate)}, then ${formatTaka(amounts[1])} + ${formatTaka(amounts[2])} still to arrange${dist}`
            : `First of 2 payments — ${formatTaka(amounts[0])} by ${formatDateBD(dueDate)}, then ${formatTaka(amounts[1])} still to arrange${dist}`,
        amount: amounts[0],
        date: dueDate,
        installments: { count: amounts.length, amounts },
      });
    }
  }
  return { options, suggestedAmount };
}

/** Dispute-First Gate: while a dispute is open on an invoice, no payment
 *  ask may be made for it. The promise clock pauses. */
export function canAskPayment(disputeOpen: boolean): boolean {
  return !disputeOpen;
}

export interface OpenInvoice {
  id: number;
  number: string;
  amount: number;
  status: string;
}

export interface IncomingPayment {
  amount: number;
  reference: string; // e.g. Stripe payment metadata / memo text
}

/** Split a reference or invoice number into tokens on every
 *  non-alphanumeric character (hyphens, spaces, slashes, dots, …)
 *  and lowercase them, so "INV-221", "inv 221" and "INV/221" all
 *  tokenise the same way. Empty tokens are dropped. */
export function referenceTokens(value: string): string[] {
  return value
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((t) => t.length > 0);
}

/** True when the invoice number's tokens appear as one contiguous run
 *  inside the reference's tokens: "stripe pm INV-221" matches
 *  "INV-221" ([inv, 221] at offset 2), but "INV-2210" does not match
 *  "INV-221" ([inv, 2210] contains no 221 token) — the old substring
 *  check matched that and could settle the wrong invoice. */
export function referenceNamesInvoice(reference: string, invoiceNumber: string): boolean {
  const ref = referenceTokens(reference);
  const inv = referenceTokens(invoiceNumber);
  if (inv.length === 0 || ref.length < inv.length) return false;
  for (let start = 0; start <= ref.length - inv.length; start++) {
    if (inv.every((t, i) => ref[start + i] === t)) return true;
  }
  return false;
}

/** Verified reconciliation: a payment matches an invoice only when the
 *  amount is exact AND the reference names the invoice number as a
 *  whole delimited token (see referenceNamesInvoice).
 *  Anything else is unmatched and must be flagged, never guessed. */
export function matchPayment(
  payment: IncomingPayment,
  openInvoices: OpenInvoice[]
): number | null {
  const hit = openInvoices.find(
    (inv) =>
      inv.status === "OPEN" &&
      inv.amount === payment.amount &&
      referenceNamesInvoice(payment.reference, inv.number)
  );
  return hit ? hit.id : null;
}

/** Explainable prioritisation: score an open invoice for follow-up order.
 *  Higher = call first. Every score comes with its human-readable reason.
 *  Payment history (matched payments paid on or before the invoice due
 *  date) counts alongside promise history: a shop that pays on time is
 *  trusted more than one that only promises on time. */
export function prioritise(
  invoices: {
    amount: number;
    dueDateISO: string;
    keptPromises: number;
    totalPromises: number;
    disputeOpen: boolean;
    /** Collection paused / with a person (retailer hold, review hold,
     *  or an open human-help escalation on a still-OPEN bill). Held
     *  bills rank after every live bill, however overdue or large. */
    held?: boolean;
    paidOnTime?: number;
    totalPaid?: number;
  }[],
  todayISO: string
): { index: number; score: number; reason: string; held: boolean }[] {
  const today = new Date(todayISO + "T00:00:00Z").getTime();
  return invoices
    .map((inv, index) => {
      if (inv.disputeOpen || inv.held) {
        return { index, score: -1, held: true, dueDateISO: inv.dueDateISO,
          reason: inv.disputeOpen
            ? "Dispute open — do not ask for payment"
            : "Collection paused — with a person, do not ask for payment" };
      }
      const daysToDue = Math.round(
        (new Date(inv.dueDateISO + "T00:00:00Z").getTime() - today) / 86400000
      );
      const overdue = daysToDue < 0 ? Math.abs(daysToDue) * 10 : 0;
      const dueSoon = daysToDue >= 0 && daysToDue <= 3 ? (3 - daysToDue) * 5 : 0;
      const size = Math.min(20, Math.floor(inv.amount / 5000));
      const trust =
        inv.totalPromises > 0 && inv.keptPromises === inv.totalPromises ? 5 : 0;
      const totalPaid = inv.totalPaid ?? 0;
      const paidOnTime = inv.paidOnTime ?? 0;
      const onTimeBonus =
        totalPaid > 0 ? Math.round((Math.min(paidOnTime, totalPaid) / totalPaid) * 5) : 0;
      const score = overdue + dueSoon + size + trust + onTimeBonus;
      const bits: string[] = [];
      if (daysToDue < 0) bits.push(`overdue by ${Math.abs(daysToDue)} day${Math.abs(daysToDue) === 1 ? "" : "s"}`);
      else if (daysToDue === 0) bits.push("due today");
      else if (daysToDue === 1) bits.push("due tomorrow");
      else if (daysToDue <= 3) bits.push(`due in ${daysToDue} days`);
      // No amount in the reason (v0.11.11, review item 11): the row
      // already shows the amount right-aligned, so repeating it in
      // the pill only said the same number twice.
      if (trust) bits.push(`kept ${inv.keptPromises} of ${inv.totalPromises} promises`);
      if (totalPaid > 0) {
        bits.push(
          onTimeBonus >= 5
            ? `paid on time ${paidOnTime} of ${totalPaid}`
            : `paid on time ${paidOnTime} of ${totalPaid} — late before`
        );
      }
      // A reason is never empty (v0.11.11, review item 11 follow-up):
      // removing the amount bit left rows with nothing to say (not
      // overdue, not due soon, no promise or payment history) rendering
      // an empty pill. The due date is always known, so it fills in.
      if (bits.length === 0) bits.push(daysToDue === 0 ? "due today" : daysToDue === 1 ? "due tomorrow" : `due in ${daysToDue} days`);
      return { index, score, reason: bits.join(" · "), held: false, dueDateISO: inv.dueDateISO };
    })
    // Most overdue first (v0.25.6, D5): due date is the primary key,
    // so a large, trusted bill 1 day overdue can never jump ahead of a
    // small bill 30 days overdue. Score (size, kept promises, on-time
    // history) only orders bills due on the same day. Held/disputed
    // bills are last by partition — no held bill may ever outrank one
    // staff may chase — and are themselves most-overdue first.
    .sort((a, b) => Number(a.held) - Number(b.held)
      || a.dueDateISO.localeCompare(b.dueDateISO)
      || b.score - a.score
      || a.index - b.index)
    .map(({ dueDateISO: _dueDateISO, ...row }) => row);
}

export type QueueSortMode = "rule" | "amount" | "due";

/** Order the FULL queue candidate set for one sort mode (v0.21.3, R3).
 *  The queue page renders only the first 100 rows; ordering must happen
 *  over every candidate before that limit, or "Biggest first" silently
 *  means "biggest of the 100 highest-priority" and a large invoice
 *  ranked 101st by score never appears. Disputed rows stay held at the
 *  bottom in every mode (resolve first, no money ask) — the same
 *  partition the client used to apply to the truncated list. Ties keep
 *  priority order, so the result is deterministic. */
export function orderQueue(
  candidates: { amount: number; dueDateISO: string; disputeOpen: boolean; held?: boolean }[],
  prioritised: { index: number; score: number; reason: string; held?: boolean }[],
  mode: QueueSortMode
): { index: number; score: number; reason: string; held?: boolean }[] {
  if (mode === "rule") return prioritised;
  const isHeld = (r: { index: number; held?: boolean }) =>
    r.held === true || candidates[r.index].disputeOpen || candidates[r.index].held === true;
  const live = prioritised.filter((r) => !isHeld(r));
  const held = prioritised.filter((r) => isHeld(r));
  if (mode === "amount") {
    live.sort((a, b) => candidates[b.index].amount - candidates[a.index].amount);
  } else {
    live.sort((a, b) => candidates[a.index].dueDateISO.localeCompare(candidates[b.index].dueDateISO));
  }
  return [...live, ...held];
}
