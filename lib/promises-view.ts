// Reads behind the Promises page. One query for all shops' delivery rules and
// one for the latest deliveries, instead of several lookups for each promise.
import { coveredByPromise, getPool, type DeliveryRow } from "./db.ts";
import { parseDeliveryRule, type DeliveryRule } from "./rules.ts";

/** The delivery rule of each shop and the newest delivery of each promise,
 *  this workspace only. A promise without a delivery is not in the map. */
export async function promiseFacts(tenant: number, promises: { id: number; shop_id?: number }[]): Promise<{ ruleOf: (shopId?: number) => DeliveryRule; deliveries: Map<number, DeliveryRow> }> {
  const shops = [...new Set(promises.map((p) => p.shop_id).filter((id): id is number => !!id))];
  const [rules, last] = promises.length === 0 ? [{ rows: [] }, { rows: [] }] : await Promise.all([
    getPool().query("SELECT id, delivery_rule FROM shops WHERE distributor_id = $1 AND id = ANY($2::int[])", [tenant, shops]),
    getPool().query(
      `SELECT DISTINCT ON (d.promise_id) d.* FROM deliveries d
         JOIN promises p ON p.id = d.promise_id JOIN invoices i ON i.id = p.invoice_id
        WHERE i.distributor_id = $1 AND d.promise_id = ANY($2::int[]) ORDER BY d.promise_id, d.id DESC`,
      [tenant, promises.map((p) => p.id)]),
  ]);
  const byShop = new Map<number, string>(rules.rows.map((r) => [Number(r.id), String(r.delivery_rule ?? "")]));
  return {
    ruleOf: (shopId) => parseDeliveryRule(shopId ? byShop.get(shopId) : undefined),
    deliveries: new Map((last.rows as DeliveryRow[]).map((d) => [Number(d.promise_id), d])),
  };
}

/** Verified money behind each promise of these bills (lib/bill-coverage.ts is
 *  the one definition). It takes a transaction for each bill, so ask only for
 *  bills where the answer changes what can be done, a few at a time. */
export async function coverageOfBills(invoiceIds: number[]): Promise<Map<number, number>> {
  const all = new Map<number, number>(), ids = [...new Set(invoiceIds)];
  for (let i = 0; i < ids.length; i += 4)
    for (const one of await Promise.all(ids.slice(i, i + 4).map(coveredByPromise)))
      for (const [promise, taka] of one) all.set(promise, taka);
  return all;
}
