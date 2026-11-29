// DueMate rules engine — deterministic, no AI decides money.
// Pure functions only: same input, same output, unit-tested in tests/rules.test.ts.
// NOTE: this module is imported by client components (PromisePanel), so it
// must not import any node:* module. Receipt hashing lives in
// lib/receipts.ts (server-only) for exactly that reason.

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

/** A promise may never exceed the invoice it promises against. Returns an
 *  error string, or null when the amount is acceptable. */
export function validatePromiseAmount(amount: number, invoiceAmount: number): string | null {
  if (!Number.isFinite(amount) || amount <= 0) return "amount must be a positive number";
  if (amount > invoiceAmount) {
    return `promise of ৳${amount.toLocaleString("en-IN")} exceeds the invoice amount of ৳${invoiceAmount.toLocaleString("en-IN")}`;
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
    reason: `Exceeds the retailer's weekly cap — only ${remaining} of room remains`,
  };
}

/** Two-Way Promise: if delivery is late by N days, the payment due date
 *  shifts later by exactly N days. Dates are ISO yyyy-mm-dd, UTC-safe. */
export function shiftDueDate(dueDateISO: string, deliveryLateDays: number): string {
  const d = new Date(dueDateISO + "T00:00:00Z");
  d.setUTCDate(d.getUTCDate() + Math.max(0, Math.floor(deliveryLateDays)));
  return d.toISOString().slice(0, 10);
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

/** Verified reconciliation: a payment matches an invoice only when the
 *  amount is exact AND the reference names the invoice number.
 *  Anything else is unmatched and must be flagged, never guessed. */
export function matchPayment(
  payment: IncomingPayment,
  openInvoices: OpenInvoice[]
): number | null {
  const ref = payment.reference.toUpperCase();
  const hit = openInvoices.find(
    (inv) =>
      inv.status === "OPEN" &&
      inv.amount === payment.amount &&
      ref.includes(inv.number.toUpperCase())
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
    paidOnTime?: number;
    totalPaid?: number;
  }[],
  todayISO: string
): { index: number; score: number; reason: string }[] {
  const today = new Date(todayISO + "T00:00:00Z").getTime();
  return invoices
    .map((inv, index) => {
      if (inv.disputeOpen) {
        return { index, score: -1, reason: "Dispute open — do not ask for payment" };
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
      if (daysToDue < 0) bits.push(`overdue ${Math.abs(daysToDue)}d`);
      else if (daysToDue <= 3) bits.push(`due in ${daysToDue}d`);
      bits.push(`৳${inv.amount.toLocaleString("en-IN")}`);
      if (trust) bits.push(`kept ${inv.keptPromises} of ${inv.totalPromises} promises`);
      if (totalPaid > 0) {
        bits.push(
          onTimeBonus >= 5
            ? `paid on time ${paidOnTime} of ${totalPaid}`
            : `paid on time ${paidOnTime} of ${totalPaid} — late before`
        );
      }
      return { index, score, reason: bits.join(" · ") };
    })
    .sort((a, b) => b.score - a.score);
}
