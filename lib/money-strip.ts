// The Overview money strip (v0.15.0, Batch 4, audit J-P1-01).
// One centred strip, each figure defined ONCE, from the same rows
// the page already lists — no figure repeats elsewhere on the page,
// and disputed money is never mixed into "outstanding to chase".
//
// The six figures:
// - Outstanding: remaining on OPEN invoices (non-settled,
//   non-disputed) — the money to chase.
// - Overdue: remaining on OPEN invoices past their due date.
// - Disputed: remaining on DISPUTED invoices ("no ask" — the
//   distributor does not chase money under dispute).
// - Promised: LOCKED total, with the earliest LOCKED promised date —
//   excluding EXPIRED promises (v0.17.0, F-01): a LOCKED promise
//   whose date passed unpaid counts as broken, not promised.
// - Collected: matched payments only; simulated/seeded Stripe
//   payments (STRIPE_SIM, STRIPE) never count as real money.
// - Attention: distinct shops with at least one overdue OPEN
//   invoice that has NO locked promise on that invoice. A shop
//   whose overdue invoice is covered by a locked promise is being
//   handled; a disputed invoice never counts — and an invoice
//   covered only by an EXPIRED promise counts again (v0.17.0, F-01),
//   because the promise is broken and nobody is handling it.
//
// Pure function of the rows + the Dhaka date, so the definitions
// are pinned by tests/money-strip-0150.test.ts without a database.
import { isPromiseExpired } from "./dates.ts";
export interface MoneyStripInvoice {
  id: number;
  shop_id: number;
  amount: number;
  /** v0.22.0: approved credit notes (never counted as collected). */
  credited_total?: number | string | null;
  due_date: string;
  status: string;
}

export interface MoneyStripPayment {
  invoice_id: number | null;
  amount: number;
  source: string;
  matched: number;
}

export interface MoneyStripPromise {
  invoice_id: number;
  amount: number;
  promised_date: string;
  status: string;
}

export interface MoneyStrip {
  outstanding: number;
  overdue: number;
  disputed: number;
  promised: number;
  /** Earliest promised_date among LOCKED promises, ISO date, or null. */
  promisedEarliest: string | null;
  collected: number;
  attention: number;
}

/** Simulated/seeded payments are not real money (v0.12.0, §16 item
 *  14 — same rule as app/dashboard/ui.tsx isSimulatedPayment). */
export function isSimulatedPaymentSource(source: string): boolean {
  return source === "STRIPE_SIM" || source === "STRIPE";
}

export function computeMoneyStrip(
  invoices: MoneyStripInvoice[],
  payments: MoneyStripPayment[],
  promises: MoneyStripPromise[],
  todayISO: string
): MoneyStrip {
  const paidByInvoice = new Map<number, number>();
  for (const p of payments) {
    if (p.matched !== 1 || isSimulatedPaymentSource(p.source) || p.invoice_id === null) continue;
    paidByInvoice.set(p.invoice_id, (paidByInvoice.get(p.invoice_id) ?? 0) + p.amount);
  }
  const remaining = (inv: MoneyStripInvoice): number =>
    Math.max(0, inv.amount - Number(inv.credited_total ?? 0) - (paidByInvoice.get(inv.id) ?? 0));

  const lockedByInvoice = new Set<number>();
  let promised = 0;
  let promisedEarliest: string | null = null;
  for (const p of promises) {
    if (p.status !== "LOCKED") continue;
    // Expired (v0.17.0, F-01): a LOCKED promise whose date passed
    // unpaid is broken, not promised — it counts no money here and
    // it does not suppress attention for its invoice.
    if (isPromiseExpired(p.status, p.promised_date, todayISO)) continue;
    lockedByInvoice.add(p.invoice_id);
    promised += p.amount;
    if (promisedEarliest === null || p.promised_date < promisedEarliest) {
      promisedEarliest = p.promised_date;
    }
  }

  let outstanding = 0;
  let overdue = 0;
  let disputed = 0;
  const attentionShops = new Set<number>();
  for (const inv of invoices) {
    if (inv.status === "SETTLED") continue;
    if (inv.status === "DISPUTED") {
      disputed += remaining(inv);
      continue;
    }
    if (inv.status !== "OPEN") continue;
    const left = remaining(inv);
    outstanding += left;
    if (inv.due_date < todayISO) {
      overdue += left;
      if (!lockedByInvoice.has(inv.id)) attentionShops.add(inv.shop_id);
    }
  }

  let collected = 0;
  for (const p of payments) {
    if (p.matched !== 1 || p.invoice_id===null) continue;
    if (isSimulatedPaymentSource(p.source)) continue;
    collected += p.amount;
  }

  return { outstanding, overdue, disputed, promised, promisedEarliest, collected, attention: attentionShops.size };
}
