// v0.25.0 — what needs a person today. Each item is a count of real rows
// with a link to exactly those rows; nothing is estimated or invented.
import { getPool, expireStaleBkashAttempts } from "./db.ts";

export interface TodayAction {
  key: string;
  count: number;
  amount?: number;
  text: string;
  href: string;
  roles?: string[];
}

export async function todayActions(tenant: number, todayISO: string, userId = 0): Promise<TodayAction[]> {
  // Clear stale "waiting for bKash" rows before counting them
  // (lib/db.ts expireStaleBkashAttempts) — the count must agree
  // with the Settlement panel, which sweeps the same way.
  await expireStaleBkashAttempts(tenant);
  const { rows } = await getPool().query(
    `SELECT
       (SELECT count(*)::int FROM (
          SELECT DISTINCT ON (r.invoice_id) r.invoice_id, r.review_on FROM follow_up_reviews r
           WHERE r.distributor_id=$1 ORDER BY r.invoice_id, r.id DESC) x
          JOIN invoices i ON i.id=x.invoice_id
         WHERE x.review_on IS NOT NULL AND x.review_on <= $2::date AND i.status='OPEN') AS callbacks,
       (SELECT count(*)::int FROM promises p JOIN invoices i ON i.id=p.invoice_id
         WHERE i.distributor_id=$1 AND p.status='LOCKED' AND p.promised_date = $2::date) AS commitments_today,
       (SELECT coalesce(sum(p.amount),0)::bigint FROM promises p JOIN invoices i ON i.id=p.invoice_id
         WHERE i.distributor_id=$1 AND p.status='LOCKED' AND p.promised_date = $2::date) AS commitments_today_sum,
       -- v0.28.0 (F10): missed until someone acts, whether or not the
       -- expiry sweep has already turned LOCKED into BROKEN + expired_at.
       -- One per bill (its newest promise), only while the bill is open
       -- with money owed; any follow-up after the promised day clears it.
       (SELECT count(*)::int FROM promises p JOIN invoices i ON i.id=p.invoice_id
         WHERE i.distributor_id=$1 AND i.status='OPEN' AND p.promised_date < $2::date
           AND (p.status='LOCKED' OR (p.status='BROKEN' AND p.expired_at IS NOT NULL))
           AND NOT EXISTS (SELECT 1 FROM promises p2 WHERE p2.invoice_id=p.invoice_id AND p2.id > p.id)
           AND NOT EXISTS (SELECT 1 FROM follow_up_reviews fr WHERE fr.distributor_id=$1 AND fr.invoice_id=p.invoice_id
                             AND (fr.created_at AT TIME ZONE 'Asia/Dhaka')::date > p.promised_date)
           AND (SELECT f.collectible FROM invoice_financial_state f WHERE f.id=p.invoice_id) > 0) AS commitments_missed,
       (SELECT count(*)::int FROM commitment_proposals
         WHERE distributor_id=$1 AND status='awaiting_retailer' AND promised_date >= $2::date AND created_at >= now() - interval '14 days') AS proposals,
       (SELECT count(*)::int FROM disputes d JOIN invoices i ON i.id=d.invoice_id
         WHERE i.distributor_id=$1 AND d.status='OPEN') AS disputes,
       (SELECT count(*)::int FROM disputes d JOIN invoices i ON i.id=d.invoice_id
         WHERE i.distributor_id=$1 AND d.status='OPEN' AND d.assigned_to IS NULL) AS disputes_unassigned,
       (SELECT count(*)::int FROM disputes d JOIN invoices i ON i.id=d.invoice_id
         WHERE i.distributor_id=$1 AND d.status='OPEN' AND d.assigned_to=$3 AND $3 > 0) AS disputes_mine,
       (SELECT count(*)::int FROM distributor_commitments
         WHERE distributor_id=$1 AND status='open' AND due_date <= $2::date) AS ours_due,
       -- v0.28.0 (FIN-10): the rows Settlement lists under "Cash to
       -- verify", including cash reported without naming a bill.
       (SELECT count(*)::int FROM payments p LEFT JOIN invoices i ON i.id=p.invoice_id JOIN shops s ON s.id=coalesce(i.shop_id,p.shop_id)
         WHERE s.distributor_id=$1 AND p.source='CASH' AND NOT p.matched
           AND NOT EXISTS (SELECT 1 FROM allocation_reversals r WHERE r.payment_id=p.id)) AS cash_n,
       (SELECT coalesce(sum(p.amount),0)::bigint FROM payments p LEFT JOIN invoices i ON i.id=p.invoice_id JOIN shops s ON s.id=coalesce(i.shop_id,p.shop_id)
         WHERE s.distributor_id=$1 AND p.source='CASH' AND NOT p.matched
           AND NOT EXISTS (SELECT 1 FROM allocation_reversals r WHERE r.payment_id=p.id)) AS cash_sum,
       (SELECT count(*)::int FROM invoice_adjustments WHERE distributor_id=$1 AND status='submitted') AS notes_n,
       (SELECT count(*)::int FROM field_visits WHERE distributor_id=$1 AND reviewed_at IS NULL) AS visits_n,
       (SELECT count(*)::int FROM escalations e JOIN invoices i ON i.id=e.invoice_id
         WHERE i.distributor_id=$1 AND e.status='OPEN') AS help_n,
       -- Same definition as the Money reconciliation panel (v0.25.6,
       -- D4): one row per bKash payment id, and an attempt already
       -- listed as an open reconciliation item is not counted again.
       (SELECT count(*)::int FROM (SELECT DISTINCT ON (pa.bkash_payment_id) pa.id
          FROM payment_attempts pa JOIN invoices i ON i.id=pa.invoice_id
         WHERE i.distributor_id=$1 AND pa.status='pending_verification'
           AND pa.bkash_payment_id IS NOT NULL
           AND NOT EXISTS (SELECT 1 FROM payment_reconciliations pr
                            WHERE pr.attempt_id=pa.id AND pr.status='OPEN')
         ORDER BY pa.bkash_payment_id, pa.id DESC) x) AS bkash_n,
       (SELECT coalesce(sum(amount),0)::bigint FROM (SELECT DISTINCT ON (pa.bkash_payment_id) pa.amount
          FROM payment_attempts pa JOIN invoices i ON i.id=pa.invoice_id
         WHERE i.distributor_id=$1 AND pa.status='pending_verification'
           AND pa.bkash_payment_id IS NOT NULL
           AND NOT EXISTS (SELECT 1 FROM payment_reconciliations pr
                            WHERE pr.attempt_id=pa.id AND pr.status='OPEN')
         ORDER BY pa.bkash_payment_id, pa.id DESC) y) AS bkash_sum`,
    [tenant, todayISO, userId]);
  const r = rows[0] ?? {};
  const n = (k: string) => Number(r[k] ?? 0);
  const s = (count: number, one: string, many: string) => `${count} ${count === 1 ? one : many}`;
  const all: TodayAction[] = [
    { key: "bkash-pending", count: n("bkash_n"), amount: n("bkash_sum"), roles: ["admin"],
      text: `${s(n("bkash_n"), "bKash payment is", "bKash payments are")} waiting for bKash to confirm — auto-rechecking, nothing recorded yet`, href: "/dashboard/settlement#bkash" },
    { key: "cash", count: n("cash_n"), amount: n("cash_sum"), roles: ["admin"],
      text: `${s(n("cash_n"), "cash entry is", "cash entries are")} reported but not verified`, href: "/dashboard/settlement#verify" },
    { key: "disputes-mine", count: n("disputes_mine"),
      text: `${s(n("disputes_mine"), "dispute is", "disputes are")} assigned to you`, href: "/dashboard/disputes" },
    { key: "disputes-unassigned", count: n("disputes_unassigned"), roles: ["admin", "accountant"],
      text: `${s(n("disputes_unassigned"), "open dispute has", "open disputes have")} no reviewer yet`, href: "/dashboard/disputes" },
    { key: "help", count: n("help_n"),
      text: `${s(n("help_n"), "retailer asked", "retailers asked")} for a person — collection paused`, href: "/dashboard/disputes" },
    { key: "callbacks", count: n("callbacks"),
      text: `${s(n("callbacks"), "callback or follow-up is", "callbacks or follow-ups are")} due`, href: "/dashboard/queue?due=1" },
    { key: "commitments-today", count: n("commitments_today"), amount: n("commitments_today_sum"),
      text: `${s(n("commitments_today"), "confirmed commitment is", "confirmed commitments are")} due today`, href: "/dashboard/promises#confirmed" },
    { key: "commitments-missed", count: n("commitments_missed"),
      text: `${s(n("commitments_missed"), "confirmed commitment passed", "confirmed commitments passed")} its date without a verified payment`, href: "/dashboard/promises#missed" },
    { key: "ours", count: n("ours_due"),
      text: `${s(n("ours_due"), "thing we promised a retailer is", "things we promised retailers are")} due or late`, href: "/dashboard/promises#ours" },
    { key: "notes", count: n("notes_n"), roles: ["admin", "accountant"],
      text: `${s(n("notes_n"), "credit note waits", "credit notes wait")} for approval`, href: "/dashboard/adjustments" },
    { key: "visits", count: n("visits_n"), roles: ["admin", "accountant"],
      text: `${s(n("visits_n"), "field visit report waits", "field visit reports wait")} for review`, href: "/dashboard/routes" },
    { key: "proposals", count: n("proposals"),
      text: `${s(n("proposals"), "proposal is", "proposals are")} waiting for the retailer's answer — nothing to do unless they ask`, href: "/dashboard/promises#proposals" },
  ];
  return all.filter((a) => a.count > 0);
}
