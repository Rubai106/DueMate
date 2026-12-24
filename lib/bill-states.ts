// All bills of one workspace as the ledger view (invoice_financial_state)
// shows them, read in one pass. The view works a bill out by asking for its
// payments, declarations, credits and history one bill at a time: right for
// one bill, slow for ten thousand.
//
// Same formula, same columns, same order. A bill that ever had a historical
// case or reconciliation is still read from the view itself, so its rules live
// in one place. tests/bill-states.test.ts compares the two, column by column.
//
// SQL text only. $1 is the workspace; `shops` may name a parameter holding the
// shop ids to keep (null: all).
export function billStates(shops?: `$${number}`): string {
  const ours = (i: string) => `${i}.distributor_id = $1${shops ? ` AND (${shops}::int[] IS NULL OR ${i}.shop_id = ANY(${shops}::int[]))` : ""}`;
  const history = (i: string) => `(EXISTS (SELECT FROM historical_cases h WHERE h.invoice_id = ${i}.id) OR EXISTS (SELECT FROM historical_reconciliations r WHERE r.invoice_id = ${i}.id))`;
  return `(
    SELECT i.id, i.shop_id, i.number, i.amount, i.due_date, i.balance_version, i.status AS stored_status,
           coalesce(ap.total, 0)::bigint AS allocated_total, coalesce(pp.total, 0)::bigint AS pending_declarations, 0::bigint AS historical_amount,
           i.amount - coalesce(ap.total, 0)::bigint - i.credited_total AS accounting_remainder,
           false AS historical_hold, 0::bigint AS historical_open, 0::bigint AS historical_cases, NULL::text AS historical_reconciliation,
           0::bigint AS written_off, i.credited_total, coalesce(adj.pending, 0)::bigint AS pending_adjustments, i.status AS status,
           CASE WHEN i.status = 'OPEN' THEN greatest(i.amount - coalesce(ap.total, 0)::bigint - i.credited_total, 0) ELSE 0 END AS collectible,
           NULL::text AS historical_stage
      FROM invoices i JOIN shops own ON own.id = i.shop_id AND own.distributor_id = $1
      LEFT JOIN (SELECT a.invoice_id, sum(a.amount) AS total FROM allocated_payments a JOIN invoices b ON b.id = a.invoice_id
                  WHERE ${ours("b")} GROUP BY a.invoice_id) ap ON ap.invoice_id = i.id
      LEFT JOIN (SELECT p.invoice_id, sum(p.amount) AS total FROM payments p JOIN invoices b ON b.id = p.invoice_id
                  WHERE ${ours("b")} AND p.source = 'CASH' AND NOT p.matched
                    AND NOT EXISTS (SELECT FROM allocation_reversals r WHERE r.payment_id = p.id) GROUP BY p.invoice_id) pp ON pp.invoice_id = i.id
      LEFT JOIN (SELECT n.invoice_id, sum(n.amount) AS pending FROM invoice_adjustments n JOIN invoices b ON b.id = n.invoice_id
                  WHERE ${ours("b")} AND n.status = 'submitted' GROUP BY n.invoice_id) adj ON adj.invoice_id = i.id
     WHERE ${ours("i")} AND NOT ${history("i")}
    UNION ALL
    SELECT v.* FROM (SELECT i.id FROM invoices i JOIN shops own ON own.id = i.shop_id AND own.distributor_id = $1
                      WHERE ${ours("i")} AND ${history("i")} OFFSET 0) held
      CROSS JOIN LATERAL (SELECT f.* FROM invoice_financial_state f WHERE f.id = held.id) v
  )`;
}
