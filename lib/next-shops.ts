// The shops to ask next, for the Today page: the top of "Who to contact".
// The same rules as that page (app/dashboard/queue/page.tsx statusOf, group
// "now") and the same order (lib/worklist.ts), limited to bills whose day has
// come. Read only. tests/next-shops.test.ts holds the two together.
import { getPool } from "./db.ts";
import { orderWorklist } from "./worklist.ts";
import { contactStatusForShops } from "./contact-status.ts";
import { policyStatesForInvoices } from "./intelligence-db.ts";

export interface NextShop {
  invoiceId: number;
  shopId: number;
  shopName: string;
  number: string;
  days: number;
  remaining: number;
  /** false: no usable phone number, so a visit. */
  phone: boolean;
}

export async function nextShops(tenant: number, todayISO: string, limit = 5): Promise<{ list: NextShop[]; closed: string | null }> {
  if (!(tenant > 0)) return { list: [], closed: null };
  const { rows } = await getPool().query(
    `SELECT i.id, i.shop_id, i.number, i.due_date::text AS due, s.name, f.accounting_remainder::bigint AS remaining,
            coalesce((SELECT bool_and(p.status='KEPT') FROM promises p JOIN invoices x ON x.id=p.invoice_id WHERE x.shop_id=i.shop_id), false) AS kept_all
       FROM invoices i JOIN shops s ON s.id=i.shop_id JOIN invoice_financial_state f ON f.id=i.id
      WHERE i.distributor_id=$1 AND i.status='OPEN' AND i.due_date <= $2::date AND f.accounting_remainder > 0
        AND f.pending_declarations = 0 AND f.pending_adjustments = 0
        AND NOT EXISTS (SELECT 1 FROM escalations e WHERE e.invoice_id=i.id AND e.status='OPEN')
        AND NOT EXISTS (SELECT 1 FROM disputes d WHERE d.invoice_id=i.id AND d.status='OPEN')
        AND NOT EXISTS (SELECT 1 FROM promises p WHERE p.invoice_id=i.id AND p.status='LOCKED' AND p.promised_date >= $2::date)
        AND NOT EXISTS (SELECT 1 FROM commitment_proposals c WHERE c.invoice_id=i.id AND c.distributor_id=$1 AND c.status='awaiting_retailer'
                          AND c.promised_date >= $2::date AND c.created_at >= now() - interval '14 days')
        AND NOT EXISTS (SELECT 1 FROM payment_attempts a WHERE a.invoice_id=i.id
                          AND ((a.status IN ('executed','pending_verification') AND a.created_at > now() - interval '2 hours') OR (a.status='created' AND a.reserved_until > now())))
        AND coalesce((SELECT r.review_on FROM follow_up_reviews r WHERE r.distributor_id=$1 AND r.invoice_id=i.id ORDER BY r.id DESC LIMIT 1), $2::date) <= $2::date
      ORDER BY i.due_date, f.accounting_remainder DESC LIMIT 60`, [tenant, todayISO]);
  const [contact, policy] = await Promise.all([
    contactStatusForShops(tenant, [...new Set(rows.map((r) => Number(r.shop_id)))]),
    policyStatesForInvoices(tenant, rows.map((r) => ({ invoiceId: Number(r.id), shopId: Number(r.shop_id) }))).catch(() => new Map()),
  ]);
  const free = rows.filter((r) => {
    const p = policy.get(Number(r.id));
    return !contact.get(Number(r.shop_id))?.optedOut && !(p && !p.allowed && /frequency|cooldown/i.test(p.reason));
  });
  const seen = new Set<number>(), list: NextShop[] = [];
  for (const r of orderWorklist(free.map((r) => ({ id: Number(r.id), group: "now" as const, dueDateISO: String(r.due).slice(0, 10), remaining: Number(r.remaining),
    keptAll: Boolean(r.kept_all), shopName: String(r.name), number: String(r.number), shopId: Number(r.shop_id) })))) {
    if (seen.has(r.shopId) || list.length >= limit) continue;
    seen.add(r.shopId);
    list.push({ invoiceId: r.id, shopId: r.shopId, shopName: r.shopName, number: r.number, remaining: r.remaining,
      days: Math.round((Date.parse(todayISO + "T00:00:00Z") - Date.parse(r.dueDateISO + "T00:00:00Z")) / 86400000),
      phone: contact.get(r.shopId)?.phoneState === "ok" });
  }
  const shut = [...contact.values()].find((c) => !c.insideHours);
  return { list, closed: shut ? shut.blocks.find((b) => b.key === "outside_hours")?.detail ?? "Outside contact hours." : null };
}
