// v0.28.0 — reads one bill's promises and money for lib/promise-coverage.ts.
// Shared by the settle paths (lib/db.ts) and the read-only ledger listing.
import type { DbClient } from "./db.ts";
import { needOf, promiseCoverage, promiseNeeds, type CoveragePayment, type CoveragePromise } from "./promise-coverage.ts";

/** A promise in REVIEW (alias p) that verified money may still keep: it was
 *  kept once and lost its money (it has a receipt), or it was set aside only
 *  because it no longer fitted the bill or the limit. One that waits for a
 *  delivery decision, or was moved by a dispute decision, is for a person. */
export const REKEEPABLE_SQL = `(p.status='REVIEW'
  AND (EXISTS(SELECT FROM receipts r WHERE r.promise_id=p.id)
    OR EXISTS(SELECT FROM invoice_events e WHERE e.invoice_id=p.invoice_id AND e.kind='promise set aside' AND e.details->>'promiseId'=p.id::text))
  AND (SELECT (d.decision->>'collectionHold')::boolean FROM deliveries d WHERE d.promise_id=p.id ORDER BY d.id DESC LIMIT 1) IS NOT TRUE)`;

export type BillPayment = CoveragePayment & {
  /** Counts in the balance right now. */
  live: boolean;
  /** Reversed, and the owner has not decided the review yet. */
  underReview: boolean;
  /** When this row itself was put on the bill (a restated row keeps the
   *  first payment's verifiedAt). */
  bookedAt: number;
  /** When it was reversed; null when it never was. */
  reversedAt: number | null;
};
export type BillPromise = CoveragePromise & { expired_at: string | null };

/** Promises and money of one bill, in the shape lib/promise-coverage.ts
 *  reads. A derived row (split line, reviewed re-allocation, cash kept from
 *  a review, substantiated old payment) is dated by the ORIGINAL payment:
 *  re-booking money does not make it new money. A promise kept before
 *  v0.28.0 has only its receipt's time, which is when that transaction
 *  STARTED; a minute is allowed for the wait on the bill's lock. */
const LEGACY_WAIT = 60_000_000;
export type BillCoverage = { promises: BillPromise[]; payments: BillPayment[]; payable: number };
export async function billCoverageTx(client: DbClient, invoiceId: number, lock = false): Promise<BillCoverage> {
  if (lock) await client.query("SELECT id FROM promises WHERE invoice_id=$1 ORDER BY id FOR UPDATE", [invoiceId]);
  const us = (column: string) => `(extract(epoch FROM ${column})*1000000)::bigint`;
  const booked = us("greatest(p.matched_at,(SELECT max(ca.created_at) FROM cash_assignments ca WHERE ca.payment_id=p.id AND ca.allocation_payment_id IS NULL))");
  const promises = (await client.query(`SELECT p.id,p.amount,p.status,p.promised_date::text AS "promisedDate",p.expired_at,
      p.expired_at IS NOT NULL AS expired,${us("p.created_at")} AS "createdAt",p.kept_at IS NULL AS "legacyKept",
      ${us("coalesce(p.kept_at,(SELECT max(r.issued_at)+interval '1 minute' FROM receipts r WHERE r.promise_id=p.id))")} AS "keptAt",
      ${REKEEPABLE_SQL} AS unkept
    FROM promises p WHERE p.invoice_id=$1 ORDER BY p.id`, [invoiceId])).rows as BillPromise[];
  const payments = (await client.query(`WITH RECURSIVE origins(child,parent,restates) AS (
      SELECT allocation_payment_id,payment_id,false FROM cash_assignments WHERE allocation_payment_id IS NOT NULL
      UNION ALL SELECT new_payment,original_payment,true FROM allocation_reviews WHERE new_payment IS NOT NULL
      UNION ALL SELECT remainder_payment,original_payment,false FROM allocation_reviews WHERE remainder_payment IS NOT NULL
      UNION ALL SELECT d.posting_id,h.payment_id,false FROM historical_decisions d JOIN historical_cases h ON h.id=d.case_id WHERE d.posting_id IS NOT NULL
    ), back(leaf,id,same) AS (
      SELECT id,id,true FROM payments WHERE invoice_id=$1 AND matched_at IS NOT NULL
      UNION SELECT b.leaf,o.parent,b.same AND o.restates FROM back b JOIN origins o ON o.child=b.id
    )
    SELECT m.id,m.amount,min(${us("p.created_at")}) AS "receivedAt",
      min(${booked})
        FILTER (WHERE b.same) AS "verifiedAt",
      EXISTS(SELECT FROM allocated_payments a WHERE a.id=m.id) AS live,
      EXISTS(SELECT FROM allocation_reversals r WHERE r.payment_id=m.id)
        AND NOT EXISTS(SELECT FROM allocation_reviews v WHERE v.original_payment=m.id) AS "underReview",
      (SELECT ${us("r.created_at")} FROM allocation_reversals r WHERE r.payment_id=m.id) AS "reversedAt",
      min(${booked}) FILTER (WHERE p.id=m.id) AS "bookedAt"
    FROM back b JOIN payments m ON m.id=b.leaf JOIN payments p ON p.id=b.id GROUP BY m.id`, [invoiceId])).rows
    // Matched rows that never count here (simulated, sandbox) are not money.
    .filter((p) => p.live || p.reversedAt !== null) as BillPayment[];
  const bill = (await client.query("SELECT amount,credited_total FROM invoices WHERE id=$1", [invoiceId])).rows[0];
  return { promises, payments, payable: bill ? Number(bill.amount) - Number(bill.credited_total ?? 0) : 0 };
}

/** Coverage of a bill by the payments `use` accepts, with each promise's
 *  need under exactly that money. */
export function coverageOf(bill: BillCoverage, use: (p: BillPayment) => boolean = (p) => p.live) {
  const money = bill.payments.filter(use);
  const promises = promiseNeeds(bill.promises, money, bill.payable);
  const covered = promiseCoverage(promises, money);
  return { covered, whole: new Set(promises.filter((p) => covered.get(p.id)! >= needOf(p)).map((p) => p.id)) };
}

/** How a KEPT promise stands: was verified money behind it when it was kept,
 *  is it still, and is some of that money waiting for the owner's review?
 *  "When it was kept" is the money on the bill at that moment: an entry
 *  already reversed by then says nothing about the promise. With no kept
 *  time on record at all, every payment is taken as having been there. */
export function keptStanding(bill: BillCoverage, promise: BillPromise) {
  const covers = (use: (p: BillPayment) => boolean) => coverageOf(bill, use).whole.has(promise.id);
  const at = promise.keptAt === null ? Infinity : Number(promise.keptAt), reversedAfter = promise.keptAt === null ? -Infinity : promise.legacyKept ? at - LEGACY_WAIT : at;
  return {
    backed: covers((p) => p.bookedAt <= at && (p.reversedAt === null || p.reversedAt > reversedAfter)),
    covered: covers((p) => p.live), coveredIfRestored: covers((p) => p.live || p.underReview),
  };
}
