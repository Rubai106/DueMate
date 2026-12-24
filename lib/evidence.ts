// Invoice Resolution Evidence Timeline (v0.23.0 follow-up).
//
// Pure builder: it takes the canonical records that already exist for
// one invoice (invoices, invoice_events, confirmations, disputes,
// promises, payments, cash_assignments, allocation_reversals,
// invoice_adjustments, field_visits, contact_events) and arranges them
// into one chronological timeline plus a balance explanation.
//
// This is NOT a second ledger. Nothing here creates, stores or adjusts
// a balance; every number is read off the records passed in, using the
// same rules the rest of the product uses (see invoice_financial_state
// in migrations/0015):
//
//   still owed = invoice amount
//              − verified allocated payments (allocated_payments view)
//              − approved credit notes (invoices.credited_total)
//
// Promises, retailer confirmations, pending (unconfirmed) cash,
// submitted credit notes, disputes, field visits and contact events
// never move the balance, and the timeline says so on each entry
// instead of letting a reader assume they do. Reasons shown are the
// reasons recorded on the rows themselves — this module invents none:
// where a record carries no reason, the entry says none was recorded.
//
// A reversed payment was verified once and then restored by its
// allocation_reversals row, so the timeline shows both movements and
// they cancel out; the current balance never counts it (the payment
// is unmatched again and absent from allocated_payments).
//
// No node:* imports and no database access: safe for server and
// client, and unit-testable without Postgres. lib/evidence-db.ts is
// the tenant-scoped query layer that feeds this builder.

import { formatTaka } from "./format.ts";
import { dhakaDateOf, formatDateBD } from "./dates.ts";

export interface EvidenceInvoice {
  id: number;
  number: string;
  shopName: string;
  /** v0.26.0: the retailer, so the page can show their unallocated cash. */
  shopId?: number;
  /** Face value. Never changes after issue. */
  amount: number;
  dueDate: string;
  /** Due date as entered, before a late-delivery shift moved it. */
  originalDueDate?: string | null;
  status: string;
  createdAt: string;
  /** invoices.credited_total — sum of approved credit notes. */
  creditedTotal: number;
  /** Historical-reconciliation write-off remainder (v0.23.5): debt
   *  formally written off — no longer owed, never counted as paid. */
  writtenOff?: number;
}

export interface EvidenceInvoiceEvent {
  id: number;
  actor: string;
  kind: string;
  details: Record<string, unknown> | null;
  effectiveAt: string;
}

export interface EvidenceConfirmation {
  id: number;
  /** Balance the retailer agreed. An agreement, not a payment. */
  amount: number;
  note: string;
  balanceVersion: number | null;
  createdAt: string;
}

export interface EvidenceDispute {
  id: number;
  reason: string;
  category: string;
  status: string;
  resolutionNote: string;
  createdAt: string;
}

export interface EvidencePromise {
  id: number;
  amount: number;
  promisedDate: string;
  status: string;
  expiredAt: string | null;
  originalPromisedDate: string | null;
  confirmationSource: string;
  createdAt: string;
}

export interface EvidencePayment {
  id: number;
  amount: number;
  source: string;
  reference: string;
  matched: boolean;
  environment: string;
  paidAt: string;
  createdAt: string;
  /** True when the row is in allocated_payments right now (verified). */
  allocated: boolean;
  /** True when an allocation_reversals row exists for this payment. */
  reversed: boolean;
  /** The code anyone can check at /receipts/verify, once verified. */
  receiptCode?: string | null;
}

export interface EvidenceCashAssignment {
  id: number;
  paymentId: number;
  allocationPaymentId: number | null;
  amount: number;
  reason: string;
  actorName: string | null;
  remaining: number;
  createdAt: string;
}

export interface EvidenceReversal {
  paymentId: number;
  actorName: string | null;
  reason: string;
  originalAmount: number;
  createdAt: string;
}

export interface EvidenceAdjustment {
  id: number;
  reference: string;
  category: string;
  description: string;
  amount: number;
  reason: string;
  status: string;
  createdAt: string;
  decidedAt: string | null;
  decisionNote: string;
}

export interface EvidenceFieldVisit {
  id: number;
  outcome: string;
  proposedAmount: number | null;
  proposedDate: string | null;
  note: string;
  recordedByName: string | null;
  createdAt: string;
  reviewedAt: string | null;
  reviewNote: string;
}

export interface EvidenceContactEvent {
  id: number;
  eventType: string;
  actor: string;
  outcome: string;
  policyResult: string;
  createdAt: string;
}

export interface EvidenceDelivery {
  id: number; deliveryDate: string; expectedDate: string | null;
  products: string; decision: Record<string, unknown> | null; createdAt: string;
}
export interface EvidenceRecords {
  deliveries?: EvidenceDelivery[];
  invoiceEvents: EvidenceInvoiceEvent[];
  confirmations: EvidenceConfirmation[];
  disputes: EvidenceDispute[];
  promises: EvidencePromise[];
  payments: EvidencePayment[];
  cashAssignments: EvidenceCashAssignment[];
  reversals: EvidenceReversal[];
  adjustments: EvidenceAdjustment[];
  fieldVisits: EvidenceFieldVisit[];
  contactEvents: EvidenceContactEvent[];
}

export type BalanceEffect = "original" | "reduces" | "restores" | "pending" | "none";

export interface TimelineEntry {
  key: string;
  /** ISO timestamp (or date) the record carries. */
  at: string;
  kind:
    | "invoice" | "invoice_event" | "confirmation" | "dispute" | "promise"
    | "payment" | "cash_assignment" | "reversal" | "adjustment"
    | "field_visit" | "contact" | "delivery";
  /** Canonical table the entry was read from. */
  source: string;
  title: string;
  detail: string;
  amount: number | null;
  effect: BalanceEffect;
  /** Running still-owed balance after this entry, when it moves it. */
  balanceAfter: number | null;
}

export interface EvidenceSummary {
  original: number;
  /** Sum of payments currently in allocated_payments. */
  verifiedReceived: number;
  /** Sum of approved credit notes (debt reduction, not cash). */
  approvedCredits: number;
  /** invoices.credited_total as stored, for the cross-check below. */
  recordedCreditedTotal: number;
  /** Approved-credit sum equals the stored credited_total. */
  creditsMatchRecorded: boolean;
  /** Cash recorded but not yet owner-confirmed (not subtracted). */
  pendingCash: number;
  pendingCashCount: number;
  /** Submitted credit notes awaiting a decision (not subtracted). */
  pendingCredits: number;
  /** Total restored by allocation reversals. */
  reversedTotal: number;
  reversedCount: number;
  /** LOCKED promises still open (a commitment, not money). */
  promisedOpen: number;
  promisedOpenCount: number;
  /** All promises ever recorded on the invoice. */
  promisedTotal: number;
  keptPromises: number;
  brokenPromises: number;
  /** Written-off remainder, shown separately (not a payment). */
  writtenOff: number;
  /** v0.26.0: records that need a person (over-recorded / over-allocated). */
  anomalies: string[];
  /** original − verifiedReceived − approvedCredits − writtenOff. */
  stillOwed: number;
  status: string;
  /** Plain-language arithmetic, one line, from the numbers above. */
  explanation: string;
  /** What is NOT in the balance, in plain language. */
  notCounted: string[];
}

export interface InvoiceEvidence {
  invoice: EvidenceInvoice;
  timeline: TimelineEntry[];
  summary: EvidenceSummary;
}

const SOURCE_LABEL: Record<string, string> = {
  BKASH: "bKash",
  CASH: "Cash",
  REVIEW_ALLOCATION: "Owner-reviewed allocation",
  HISTORICAL_ALLOCATION: "Historical allocation",
};

function sourceLabel(source: string): string {
  return SOURCE_LABEL[source] ?? source;
}

function when(value: string | Date | null | undefined): string {
  if (!value) return "";
  return value instanceof Date ? value.toISOString() : String(value);
}

/** Sort key: timestamp first; the invoice itself always leads, then a
 *  fixed kind order so same-instant records read cause-before-effect
 *  (a payment before the reversal that restores it). */
const KIND_ORDER: Record<TimelineEntry["kind"], number> = {
  invoice: 0, contact: 1, field_visit: 2, confirmation: 3, promise: 4,
  dispute: 5, payment: 6, cash_assignment: 7, adjustment: 8,
  reversal: 9, invoice_event: 10, delivery: 4,
};

export function buildInvoiceEvidence(
  invoice: EvidenceInvoice,
  records: EvidenceRecords
): InvoiceEvidence {
  const entries: TimelineEntry[] = [];
  const push = (e: Omit<TimelineEntry, "balanceAfter">) =>
    entries.push({ ...e, balanceAfter: null });

  push({
    key: `invoice-${invoice.id}`,
    at: when(invoice.createdAt),
    kind: "invoice",
    source: "invoices",
    title: `Invoice ${invoice.number} issued — ${formatTaka(invoice.amount)}`,
    detail: `${invoice.shopName} · due ${String(invoice.dueDate).slice(0, 10)}${invoice.originalDueDate && String(invoice.originalDueDate).slice(0, 10) !== String(invoice.dueDate).slice(0, 10) ? ` (moved from ${String(invoice.originalDueDate).slice(0, 10)} because the delivery was late)` : ""} · status ${invoice.status}. This face value never changes; everything below explains how the amount still owed moved from it.`,
    amount: invoice.amount,
    effect: "original",
  });

  for (const c of records.contactEvents) {
    push({
      key: `contact-${c.id}`,
      at: when(c.createdAt),
      kind: "contact",
      source: "contact_events",
      title: `Contact ${c.eventType.replace(/_/g, " ")} — ${c.outcome}`,
      detail:
        `Recorded by ${c.actor}.` +
        (c.policyResult ? ` Policy result: ${c.policyResult}.` : "") +
        " Contact records never move the balance.",
      amount: null,
      effect: "none",
    });
  }

  for (const v of records.fieldVisits) {
    const proposed =
      v.proposedAmount !== null
        ? ` Proposed ${formatTaka(v.proposedAmount)}${v.proposedDate ? ` by ${String(v.proposedDate).slice(0, 10)}` : ""}.`
        : "";
    push({
      key: `visit-${v.id}`,
      at: when(v.createdAt),
      kind: "field_visit",
      source: "field_visits",
      title: `Field visit — ${v.outcome.replace(/_/g, " ")}`,
      detail:
        `Staff-entered${v.recordedByName ? ` by ${v.recordedByName}` : ""}, not a retailer confirmation and not money.${proposed}` +
        (v.note ? ` Note: ${v.note}` : " No note was recorded.") +
        (v.reviewedAt
          ? ` Reviewed ${dhakaDateOf(v.reviewedAt)}${v.reviewNote ? `: ${v.reviewNote}` : ""}.`
          : " Not yet reviewed."),
      amount: v.proposedAmount,
      effect: "none",
    });
  }

  for (const c of records.confirmations) {
    push({
      key: `confirmation-${c.id}`,
      at: when(c.createdAt),
      kind: "confirmation",
      source: "confirmations",
      title: `Retailer confirmed a balance of ${formatTaka(c.amount)}`,
      detail:
        "An agreement about the amount owed, not a payment — the balance does not move." +
        (c.note ? ` Note: ${c.note}` : "") +
        (c.balanceVersion !== null ? ` Confirmed at balance version ${c.balanceVersion}.` : ""),
      amount: c.amount,
      effect: "none",
    });
  }

  for (const p of records.promises) {
    const moved =
      p.originalPromisedDate && String(p.originalPromisedDate).slice(0, 10) !== String(p.promisedDate).slice(0, 10)
        ? ` Originally promised for ${String(p.originalPromisedDate).slice(0, 10)}; the date moved under the delivery rule.`
        : "";
    const expired = p.expiredAt
      ? ` Expired unpaid on ${dhakaDateOf(p.expiredAt)} and counts as broken.`
      : "";
    push({
      key: `promise-${p.id}`,
      at: when(p.createdAt),
      kind: "promise",
      source: "promises",
      title: `Promised ${formatTaka(p.amount)} by ${String(p.promisedDate).slice(0, 10)} — ${p.status.toLowerCase()}`,
      detail:
        `A commitment, not money received (confirmation source: ${p.confirmationSource}).${moved}${expired}`,
      amount: p.amount,
      effect: "none",
    });
  }

  for (const d of records.deliveries ?? []) {
    const dec = d.decision ?? {};
    const late = Number(dec.daysLate ?? 0), shift = Number(dec.shiftDays ?? 0);
    push({
      key: `delivery-${d.id}`, at: when(d.createdAt), kind: "delivery", source: "deliveries",
      title: `Delivery recorded — ${String(d.deliveryDate).slice(0,10)}${d.expectedDate ? ` (agreed ${String(d.expectedDate).slice(0,10)})` : ""}`,
      detail: `${d.products ? `Products: ${d.products}. ` : ""}${late > 0 ? `Delivery was ${late} ${late===1?"day":"days"} late; commitment moved ${shift} ${shift===1?"day":"days"}${dec.effectiveDate ? ` to ${String(dec.effectiveDate).slice(0,10)}` : ""}${dec.originalDueDate && dec.effectiveDueDate ? ` and invoice due date moved ${String(dec.originalDueDate).slice(0,10)} → ${String(dec.effectiveDueDate).slice(0,10)}` : ""} under the late-delivery rule.` : "Delivery was on time; no date moved."} A delivery record does not change the amount owed.`,
      amount: null, effect: "none",
    });
  }
  for (const d of records.disputes) {
    push({
      key: `dispute-${d.id}`,
      at: when(d.createdAt),
      kind: "dispute",
      source: "disputes",
      title: `Dispute ${d.status.toLowerCase()} — ${d.category.toLowerCase().replace(/_/g, " ")}`,
      detail:
        `Reason recorded: ${d.reason}` +
        (d.resolutionNote ? ` Resolution: ${d.resolutionNote}` : "") +
        " A dispute pauses collection; it does not change the amount owed.",
      amount: null,
      effect: "none",
    });
  }

  // v0.26.0: payments are numbered per invoice in the order they were
  // recorded ("Payment 1 of 3"). Database ids are global across every
  // workspace, so showing them made the sequence look like it skipped.
  const payOrder = [...records.payments].sort((a, b) => String(a.createdAt).localeCompare(String(b.createdAt)) || a.id - b.id);
  const payNo = new Map(payOrder.map((p, i) => [p.id, i + 1]));
  for (const p of records.payments) {
    // A reversed payment was verified when it landed and restored by
    // its reversal row below, so it reduces here and the reversal
    // restores — the pair cancels and the current balance excludes it.
    const reduces = p.allocated || p.reversed;
    const pendingCash = !p.matched && !p.reversed && p.source === "CASH";
    let detail: string;
    if (p.reversed) {
      detail = "Verified when received, then reversed — see the reversal entry. It does not count in the current balance.";
    } else if (p.allocated) {
      detail = "Verified and allocated to this invoice; it reduces the amount still owed.";
    } else if (pendingCash) {
      detail = "Cash recorded but not yet owner-confirmed. It is shown as pending and is not subtracted until confirmed.";
    } else if (p.matched) {
      detail = `Recorded as matched in environment “${p.environment}”, which is not counted toward this invoice's balance.`;
    } else {
      detail = `Not matched to this invoice (environment “${p.environment}”); it does not reduce the balance.`;
    }
    // A legacy entry larger than the whole invoice (e.g. ৳9,999 typed
    // against a ৳300 bill before v0.23.8 refused it) is flagged, never
    // shown as "allocated" and never silently capped or rewritten.
    const exceeds = p.amount > invoice.amount && !p.reversed;
    if (exceeds) detail += ` This entry is ${formatTaka(p.amount - invoice.amount)} more than the whole invoice (${formatTaka(invoice.amount)}). It cannot be verified as recorded — the owner should reject it with a reason on Money → Payments, or record the money as cash with no bill. The original entry stays in the history.`;
    if (p.reference) detail += ` Reference: ${p.reference}.`;
    if (p.receiptCode) detail += ` Receipt code: ${p.receiptCode}.`;
    push({
      key: `payment-${p.id}`,
      at: when(p.createdAt),
      kind: "payment",
      source: "payments",
      title: `Payment ${payNo.get(p.id)} of ${records.payments.length}: ${sourceLabel(p.source)} ${formatTaka(p.amount)}${exceeds ? " — larger than the invoice, needs review" : pendingCash ? " — reported, not verified" : p.reversed ? " — later reversed" : p.allocated ? " — verified" : " — not counted"}`,
      detail: `${detail} Paid date recorded: ${String(p.paidAt).slice(0, 10)}.`,
      amount: p.amount,
      effect: reduces ? "reduces" : pendingCash ? "pending" : "none",
    });
  }

  for (const a of records.cashAssignments) {
    push({
      key: `assignment-${a.id}`,
      at: when(a.createdAt),
      kind: "cash_assignment",
      source: "cash_assignments",
      title: `Cash ${formatTaka(a.amount)} assigned to this invoice`,
      detail:
        `Owner decision${a.actorName ? ` by ${a.actorName}` : ""}: ${a.reason} ` +
        `The linked payment record (${payNo.has(a.allocationPaymentId ?? a.paymentId) ? `payment ${payNo.get(a.allocationPaymentId ?? a.paymentId)} above` : "the cash receipt"}) carries the balance change, so this assignment is not counted a second time. ` +
        `Remaining after assignment was recorded as ${formatTaka(a.remaining)}.`,
      amount: a.amount,
      effect: "none",
    });
  }

  for (const a of records.adjustments) {
    const approved = a.status === "approved";
    const pending = a.status === "submitted";
    push({
      key: `adjustment-${a.id}`,
      // An approved note moves the balance when it is decided, not
      // when it was drafted; other states sit at their creation.
      at: when(approved && a.decidedAt ? a.decidedAt : a.createdAt),
      kind: "adjustment",
      source: "invoice_adjustments",
      title: `Credit note ${a.reference} ${formatTaka(a.amount)} — ${a.status}`,
      detail:
        `${a.category.replace(/_/g, " ")}: ${a.description} Reason recorded: ${a.reason}` +
        (a.decisionNote ? ` Decision note: ${a.decisionNote}` : "") +
        (approved
          ? " Approved credit notes reduce the amount owed; they are not cash received."
          : pending
            ? " Waiting for a decision; not subtracted yet."
            : " Not approved, so it never changed the balance."),
      amount: a.amount,
      effect: approved ? "reduces" : pending ? "pending" : "none",
    });
  }

  for (const r of records.reversals) {
    push({
      key: `reversal-${r.paymentId}`,
      at: when(r.createdAt),
      kind: "reversal",
      source: "allocation_reversals",
      title: `Allocation reversed — ${formatTaka(r.originalAmount)} restored`,
      detail:
        `Payment #${r.paymentId} was un-allocated${r.actorName ? ` by ${r.actorName}` : ""}. Reason recorded: ${r.reason} ` +
        "The amount is owed again until an owner review decides otherwise.",
      amount: r.originalAmount,
      effect: "restores",
    });
  }

  for (const e of records.invoiceEvents) {
    if (e.kind === "bill note") {
      push({ key: `event-${e.id}`, at: when(e.effectiveAt), kind: "invoice_event", source: "invoice_events", title: "Goods or note on the bill", amount: null, effect: "none", detail: `${String(e.details?.note ?? "")}` });
      continue;
    }
    if (e.kind === "copied from khata") {
      const d = e.details ?? {}, t = (x: unknown) => (typeof x === "number" ? formatTaka(x) : "nothing");
      push({
        key: `event-${e.id}`, at: when(e.effectiveAt), kind: "invoice_event", source: "invoice_events", title: "Copied from a khata photo", amount: null, effect: "none",
        detail: `The page said: ${typeof d.date === "string" ? formatDateBD(d.date) : "no date"}, baki ${t(d.baki)}, paid ${t(d.paid)}, balance ${t(d.balance)}.${typeof d.note === "string" && d.note ? ` Note: ${d.note}.` : ""} A person checked it before it was saved. It changes no balance by itself.`,
      });
      continue;
    }
    const reason =
      e.details && typeof e.details.reason === "string" && e.details.reason
        ? ` Reason recorded: ${e.details.reason}`
        : "";
    push({
      key: `event-${e.id}`,
      at: when(e.effectiveAt),
      kind: "invoice_event",
      source: "invoice_events",
      title: `Recorded event — ${e.kind}`,
      detail: `Actor: ${e.actor}.${reason} Audit entry only; the balance change, if any, is carried by the payment, credit note or reversal record it refers to.`,
      amount:
        e.details && typeof e.details.amount === "number" ? e.details.amount : null,
      effect: "none",
    });
  }

  entries.sort((a, b) => {
    if (a.at !== b.at) return a.at < b.at ? -1 : 1;
    const byKind = KIND_ORDER[a.kind] - KIND_ORDER[b.kind];
    if (byKind !== 0) return byKind;
    return a.key < b.key ? -1 : a.key > b.key ? 1 : 0;
  });

  // Running balance over the entries that move it, in timeline order.
  let running = invoice.amount;
  for (const e of entries) {
    if (e.effect === "original") {
      e.balanceAfter = running;
    } else if (e.effect === "reduces" && e.amount !== null) {
      running -= e.amount;
      e.balanceAfter = running;
    } else if (e.effect === "restores" && e.amount !== null) {
      running += e.amount;
      e.balanceAfter = running;
    }
  }

  const verifiedReceived = records.payments
    .filter((p) => p.allocated)
    .reduce((s, p) => s + p.amount, 0);
  const approvedCredits = records.adjustments
    .filter((a) => a.status === "approved")
    .reduce((s, a) => s + a.amount, 0);
  const pendingCashRows = records.payments.filter(
    (p) => !p.matched && !p.reversed && p.source === "CASH"
  );
  const pendingCash = pendingCashRows.reduce((s, p) => s + p.amount, 0);
  const pendingCredits = records.adjustments
    .filter((a) => a.status === "submitted")
    .reduce((s, a) => s + a.amount, 0);
  const reversedTotal = records.reversals.reduce((s, r) => s + r.originalAmount, 0);
  const openPromises = records.promises.filter((p) => p.status === "LOCKED");
  const promisedOpen = openPromises.reduce((s, p) => s + p.amount, 0);
  const promisedTotal = records.promises.reduce((s, p) => s + p.amount, 0);
  const writtenOff = Math.max(0, invoice.writtenOff ?? 0);
  const stillOwed = invoice.amount - verifiedReceived - approvedCredits - writtenOff;

  const notCounted: string[] = [];
  if (pendingCash > 0)
    notCounted.push(
      `${formatTaka(pendingCash)} cash is recorded but not yet owner-confirmed, so it is not subtracted.`
    );
  if (pendingCredits > 0)
    notCounted.push(
      `${formatTaka(pendingCredits)} of credit notes are waiting for a decision, so they are not subtracted.`
    );
  if (promisedOpen > 0)
    notCounted.push(
      `${formatTaka(promisedOpen)} is promised but not yet received; a promise is not money.`
    );
  if (reversedTotal > 0)
    notCounted.push(
      `${formatTaka(reversedTotal)} was reversed and is owed again; it is not counted as received.`
    );
  // v0.26.0: records that cannot all be true at once are named, not hidden.
  const anomalies: string[] = [];
  for (const p of records.payments) if (p.amount > invoice.amount && !p.reversed)
    anomalies.push(`Payment ${payNo.get(p.id)} (${formatTaka(p.amount)}) is larger than the whole invoice (${formatTaka(invoice.amount)}) — reject it with a reason or move the money to cash with no bill.`);
  if (verifiedReceived + approvedCredits > invoice.amount)
    anomalies.push(`Verified payments and credits (${formatTaka(verifiedReceived + approvedCredits)}) are more than the invoice (${formatTaka(invoice.amount)}) by ${formatTaka(verifiedReceived + approvedCredits - invoice.amount)} — reverse the extra allocation with a reason; nothing is changed automatically.`);
  if (notCounted.length === 0)
    notCounted.push("Nothing is pending: every recorded taka is either verified, credited, or still owed.");

  const summary: EvidenceSummary = {
    original: invoice.amount,
    verifiedReceived,
    approvedCredits,
    recordedCreditedTotal: invoice.creditedTotal,
    creditsMatchRecorded: approvedCredits === invoice.creditedTotal,
    pendingCash,
    pendingCashCount: pendingCashRows.length,
    pendingCredits,
    reversedTotal,
    reversedCount: records.reversals.length,
    promisedOpen,
    promisedOpenCount: openPromises.length,
    promisedTotal,
    writtenOff,
    keptPromises: records.promises.filter((p) => p.status === "KEPT").length,
    brokenPromises: records.promises.filter((p) => p.status === "BROKEN").length,
    stillOwed,
    status: invoice.status,
    explanation:
      `${formatTaka(invoice.amount)} original − ${formatTaka(verifiedReceived)} verified payments` +
      ` − ${formatTaka(approvedCredits)} approved credit notes` +
      (writtenOff > 0 ? ` − ${formatTaka(writtenOff)} written off` : "") +
      ` = ${formatTaka(stillOwed)} still owed` +
      (invoice.status === "OPEN"
        ? "."
        : ` (invoice status ${invoice.status}; collection follows that status, not this arithmetic alone).`),
    notCounted,
    anomalies,
  };

  return { invoice, timeline: entries, summary };
}
