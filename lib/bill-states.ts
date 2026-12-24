// All bills of one workspace as the ledger view (invoice_financial_state)
// shows them, read in one pass. The view works a bill out by asking for its
// payments, declarations, credits and history one bill at a time: right for
// one bill, slow for ten thousand.
//
// Same formula, same columns, same order. A bill that ever had a historical
// case or reconciliation is still read from the view itself, so its rules live
// in one place. tests/bill-states.test.ts compares the two, column by column.
//
// Bills and money are stacked and added up per bill, not joined. Just after a
// big import the database still thinks the business is tiny, and a join would
// go through all the money again for every bill (4,000 bills: half a minute).
// The shop's owner is looked up bill by bill for the same reason. The same
// test file guards this.
//
// SQL text only. $1 is the workspace; `shops` may name a parameter holding the
// shop ids to keep (null: all).
export function billStates(shops?: `$${number}`): string {
  const mine = `i.distributor_id = $1${shops ? ` AND (${shops}::int[] IS NULL OR i.shop_id = ANY(${shops}::int[]))` : ""}`;
  const ours = `${mine} AND (SELECT own.distributor_id FROM shops own WHERE own.id = i.shop_id) = $1`;
  const history = "(EXISTS (SELECT FROM historical_cases h WHERE h.invoice_id = i.id) OR EXISTS (SELECT FROM historical_reconciliations r WHERE r.invoice_id = i.id))";
  const noBill = "NULL, NULL, NULL, NULL, NULL, NULL, NULL";
  return `(
    SELECT b.id, b.shop_id, b.number, b.amount, b.due_date, b.balance_version, b.status AS stored_status,
           b.paid AS allocated_total, b.reported AS pending_declarations, 0::bigint AS historical_amount,
           b.amount - b.paid - b.credited_total AS accounting_remainder,
           false AS historical_hold, 0::bigint AS historical_open, 0::bigint AS historical_cases, NULL::text AS historical_reconciliation,
           0::bigint AS written_off, b.credited_total, b.credits AS pending_adjustments, b.status AS status,
           CASE WHEN b.status = 'OPEN' THEN greatest(b.amount - b.paid - b.credited_total, 0) ELSE 0 END AS collectible,
           NULL::text AS historical_stage
      FROM (SELECT x.id, max(x.shop_id) AS shop_id, max(x.number) AS number, max(x.amount) AS amount, max(x.due_date) AS due_date,
                   max(x.balance_version) AS balance_version, max(x.status) AS status, max(x.credited_total) AS credited_total,
                   coalesce(sum(x.paid), 0)::bigint AS paid, coalesce(sum(x.reported), 0)::bigint AS reported, coalesce(sum(x.credits), 0)::bigint AS credits
              FROM (SELECT i.id, i.shop_id, i.number, i.amount, i.due_date, i.balance_version, i.status, i.credited_total,
                           NULL::bigint AS paid, NULL::bigint AS reported, NULL::bigint AS credits
                      FROM invoices i WHERE ${ours} AND NOT ${history}
                    UNION ALL
                    SELECT a.invoice_id, ${noBill}, a.amount, NULL, NULL
                      FROM allocated_payments a JOIN invoices i ON i.id = a.invoice_id WHERE ${mine}
                    UNION ALL
                    SELECT p.invoice_id, ${noBill}, NULL, p.amount, NULL
                      FROM payments p JOIN invoices i ON i.id = p.invoice_id WHERE ${mine} AND p.source = 'CASH' AND NOT p.matched
                       AND NOT EXISTS (SELECT FROM allocation_reversals r WHERE r.payment_id = p.id)
                    UNION ALL
                    SELECT n.invoice_id, ${noBill}, NULL, NULL, n.amount
                      FROM invoice_adjustments n JOIN invoices i ON i.id = n.invoice_id WHERE ${mine} AND n.status = 'submitted') x
             GROUP BY x.id
            HAVING max(x.shop_id) IS NOT NULL) b -- money whose bill is not in the first part is not ours to show here
    UNION ALL
    SELECT v.* FROM (SELECT i.id FROM invoices i WHERE ${ours} AND ${history} OFFSET 0) held
      CROSS JOIN LATERAL (SELECT f.* FROM invoice_financial_state f WHERE f.id = held.id) v
  )`;
}
