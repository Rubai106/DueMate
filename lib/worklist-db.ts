// What "Who to contact" reads: unpaid bills only, however long the workspace's
// history is. Read only, one workspace at a time.
import { getPool, type InvoiceRow, type PromiseRow } from "./db.ts";

/** The rows listInvoices() gives, without bills that are finished. A bill
 *  stored as SETTLED can still be open for review (the view then says
 *  HISTORICAL_REVIEW), so those with a historical case are looked at too. */
export async function unsettledInvoices(distributorId: number): Promise<InvoiceRow[]> {
  const { rows } = await getPool().query(
    `SELECT f.*, EXISTS (SELECT 1 FROM escalations e WHERE e.invoice_id = f.id AND e.status = 'OPEN') AS human_help
       FROM (SELECT i.id FROM invoices i JOIN shops s ON s.id = i.shop_id
              WHERE i.distributor_id = $1 AND s.distributor_id = $1
                AND (i.status <> 'SETTLED' OR EXISTS (SELECT 1 FROM historical_cases h WHERE h.invoice_id = i.id))) mine
      CROSS JOIN LATERAL (SELECT v.* FROM invoice_financial_state v WHERE v.id = mine.id) f
      WHERE f.status <> 'SETTLED' AND f.accounting_remainder > 0
      ORDER BY f.due_date, f.id`, [distributorId]);
  return rows;
}

/** Per shop: promises kept, and promises ever confirmed, on ALL its bills
 *  (settled ones too: that is where most kept promises are). */
export async function promiseCounts(distributorId: number): Promise<Map<number, { kept: number; total: number }>> {
  const { rows } = await getPool().query(
    `SELECT i.shop_id, count(*)::int AS total, (count(*) FILTER (WHERE p.status = 'KEPT'))::int AS kept
       FROM promises p JOIN invoices i ON i.id = p.invoice_id
      WHERE i.distributor_id = $1 GROUP BY i.shop_id`, [distributorId]);
  return new Map(rows.map((r) => [Number(r.shop_id), { kept: Number(r.kept), total: Number(r.total) }]));
}

/** Confirmed promises whose day has not passed: these bills wait. */
export async function lockedPromises(distributorId: number, todayISO: string): Promise<Pick<PromiseRow, "invoice_id" | "promised_date">[]> {
  const { rows } = await getPool().query(
    `SELECT p.invoice_id, p.promised_date::text AS promised_date
       FROM promises p JOIN invoices i ON i.id = p.invoice_id
      WHERE i.distributor_id = $1 AND p.status = 'LOCKED' AND p.promised_date >= $2::date
      ORDER BY p.id DESC`, [distributorId, todayISO]);
  return rows;
}
