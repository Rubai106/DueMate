import { getPool } from "./db.ts";

/** The bill to open when none was chosen: of this workspace's 20 newest
 *  payments, promises, disputes and credit notes, the bill behind the latest
 *  one, a bill still owed first. Null when there are none. Only a pointer: no
 *  money is counted here. */
export async function latestChangedBill(distributorId: number): Promise<string | null> {
  const newest = (table: string) => `(SELECT x.invoice_id, x.created_at FROM ${table} x JOIN invoices i ON i.id = x.invoice_id
    WHERE i.distributor_id = $1 ORDER BY x.id DESC LIMIT 20)`;
  const { rows } = await getPool().query<{ invoice_id: number }>(
    `SELECT invoice_id FROM (${["payments", "promises", "disputes", "invoice_adjustments"].map(newest).join(" UNION ALL ")}) r
     GROUP BY invoice_id ORDER BY max(created_at) DESC`, [distributorId]);
  if (rows.length === 0) return null;
  const ids = rows.map((r) => r.invoice_id);
  const r = await getPool().query<{ number: string }>(
    `SELECT f.number FROM invoice_financial_state f WHERE f.id = ANY($1::int[])
     ORDER BY (f.status <> 'SETTLED') DESC, array_position($1::int[], f.id) LIMIT 1`, [ids]);
  return r.rows[0]?.number ?? null;
}
