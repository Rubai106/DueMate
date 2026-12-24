import { getPool } from "./db.ts";

export interface Found { shops: { id: number; name: string; phone: string }[]; bills: { id: number; shopId: number; number: string; shop: string; settled: boolean }[] }

/** Shops and bills of one workspace that match a few typed letters. Eight of
 *  each at most: this is a shortcut to a page, not a report. */
export async function findRecords(tenant: number, typed: string): Promise<Found> {
  const text = typed.normalize("NFC").trim().toLowerCase().slice(0, 60);
  if (!text) return { shops: [], bills: [] };
  const like = `%${text.replace(/[\\%_]/g, "\\$&")}%`, digits = text.replace(/\D/g, "");
  const [shops, bills] = await Promise.all([
    getPool().query(`SELECT id, name, coalesce(phone,'') AS phone FROM shops
       WHERE distributor_id = $1 AND (lower(name) LIKE $2 OR ($3 <> '' AND length($3) >= 3 AND phone LIKE '%' || $3 || '%'))
       ORDER BY (lower(name) LIKE $4) DESC, name, id LIMIT 8`, [tenant, like, digits, like.slice(1)]),
    getPool().query(`SELECT i.id, i.shop_id, i.number, s.name AS shop, i.status = 'SETTLED' AS settled
       FROM invoices i JOIN shops s ON s.id = i.shop_id
      WHERE i.distributor_id = $1 AND (lower(i.number) LIKE $2 OR lower(s.name) LIKE $2)
      ORDER BY (lower(i.number) = $3) DESC, (i.status = 'SETTLED'), i.due_date, i.id LIMIT 8`, [tenant, like, text]),
  ]);
  return { shops: shops.rows, bills: bills.rows.map((r) => ({ id: r.id, shopId: r.shop_id, number: r.number, shop: r.shop, settled: r.settled })) };
}
