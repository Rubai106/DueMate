// What each of these bills owes now: amount − verified payments − approved
// credit notes (accounting_remainder, as in lib/money.ts). This workspace only.
import { getPool } from "./db.ts";

export async function billsOwe(tenant: number, invoiceIds: number[]): Promise<Map<number, number>> {
  if (invoiceIds.length === 0) return new Map();
  const { rows } = await getPool().query(
    `SELECT f.id, greatest(f.accounting_remainder, 0)::bigint AS owes FROM invoice_financial_state f
      WHERE f.id = ANY($2::int[]) AND f.id IN (SELECT id FROM invoices WHERE distributor_id = $1)`,
    [tenant, [...new Set(invoiceIds)]]);
  return new Map(rows.map((r) => [Number(r.id), Number(r.owes)]));
}
