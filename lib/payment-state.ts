// One payment, one state: Recorded, Confirmed, Matched or Settled —
// never two at once. The plain-language meanings live in exactly one
// place: the legend paragraph in Settlement's "Payments on record".
//   Recorded — written down, but not yet confirmed or matched: it
//     counts for nothing yet. (Unmatched cash.)
//   Confirmed — cash the owner confirmed but has not linked to any
//     invoice yet: only assigned cash reduces an invoice.
//   Matched — verified and linked to an invoice: it counts against
//     what is still owed. A partially allocated receipt (some of it
//     linked, a remainder still unallocated) is Matched too — the
//     linked part counts, and the row shows the remainder.
//   Settled — this payment closed the invoice: nothing more is owed
//     on it.
// v0.22.3: matched cash linked to an invoice is Matched, not
// Confirmed — the old rule labelled partial cash "Confirmed" until
// the invoice settled, contradicting the legend's own definition.
export type PaymentState = "Recorded" | "Confirmed" | "Matched" | "Settled";

export function paymentState(p: {
  source: string;
  matched: number;
  invoice_id: number | null;
  /** Split allocation (v0.22.3): taka of this receipt already linked
   *  to invoices through allocation lines. */
  allocated_amount?: number | null;
}, invoiceSettled: boolean): PaymentState {
  if (p.matched !== 1) return "Recorded";
  if (invoiceSettled && p.invoice_id !== null) return "Settled";
  if (p.invoice_id !== null) return "Matched";
  if (Number(p.allocated_amount ?? 0) > 0) return "Matched";
  return "Confirmed";
}
