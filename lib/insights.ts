// Daily figures behind the charts. Read only, one workspace at a time.
import { getPool } from "./db.ts";

export interface ReceivedDay { day: string; amount: number; count: number }

/** Verified money received on each day, both ends included. Counts exactly
 *  what verifiedReceived() in lib/money.ts counts (owner-confirmed allocations
 *  by the date the money arrived), split by day, so the days add up to its
 *  total. Cash put on several bills is one payment. A day without money is
 *  there with 0. */
export async function receivedByDay(tenant: number, fromISO: string, toISO: string): Promise<ReceivedDay[]> {
  const { rows } = await getPool().query(
    `SELECT d.day::date::text AS day, coalesce(r.amount,0)::bigint AS amount, coalesce(r.count,0)::int AS count
       FROM generate_series($2::date::timestamp, $3::date::timestamp, interval '1 day') AS d(day)
       LEFT JOIN (SELECT a.paid_at::date AS day, sum(a.amount) AS amount, count(DISTINCT coalesce(ca.payment_id, a.id)) AS count
                    FROM allocated_payments a JOIN invoices i ON i.id = a.invoice_id
                    LEFT JOIN cash_assignments ca ON ca.allocation_payment_id = a.id
                   WHERE i.distributor_id = $1 AND a.paid_at BETWEEN $2::date AND $3::date
                   GROUP BY a.paid_at::date) r ON r.day = d.day::date
      ORDER BY d.day`,
    [tenant, fromISO, toISO]);
  return rows.map((r) => ({ day: String(r.day), amount: Number(r.amount), count: Number(r.count) }));
}

export interface AgreedDate { id: number; day: string; amount: number; number: string; shopId: number; shopName: string }

/** Confirmed promises due from today to `toISO`, every one of them, and what
 *  was promised for days that passed without payment (`missed`: the same bills
 *  as "commitments-missed" in lib/today.ts). A promise is not a payment. */
export async function agreedDates(tenant: number, todayISO: string, toISO: string): Promise<{ list: AgreedDate[]; missed: { count: number; amount: number } }> {
  const [coming, missed] = await Promise.all([
    getPool().query(
      `SELECT p.id, p.promised_date::text AS day, p.amount, i.number, s.id AS shop_id, s.name
         FROM promises p JOIN invoices i ON i.id = p.invoice_id JOIN shops s ON s.id = i.shop_id
        WHERE i.distributor_id = $1 AND p.status = 'LOCKED' AND p.promised_date BETWEEN $2::date AND $3::date
        ORDER BY p.promised_date, p.amount DESC, p.id`, [tenant, todayISO, toISO]),
    getPool().query(
      `SELECT count(*)::int AS count, coalesce(sum(p.amount),0)::bigint AS amount
         FROM promises p JOIN invoices i ON i.id = p.invoice_id
        WHERE i.distributor_id = $1 AND i.status = 'OPEN' AND p.promised_date < $2::date
          AND (p.status = 'LOCKED' OR (p.status = 'BROKEN' AND p.expired_at IS NOT NULL))
          AND NOT EXISTS (SELECT 1 FROM promises p2 WHERE p2.invoice_id = p.invoice_id AND p2.id > p.id)
          AND NOT EXISTS (SELECT 1 FROM follow_up_reviews fr WHERE fr.distributor_id = $1 AND fr.invoice_id = p.invoice_id
                            AND (fr.created_at AT TIME ZONE 'Asia/Dhaka')::date > p.promised_date)
          AND (SELECT f.collectible FROM invoice_financial_state f WHERE f.id = p.invoice_id) > 0`, [tenant, todayISO]),
  ]);
  return {
    list: coming.rows.map((r) => ({ id: Number(r.id), day: String(r.day), amount: Number(r.amount), number: String(r.number), shopId: Number(r.shop_id), shopName: String(r.name) })),
    missed: { count: Number(missed.rows[0]?.count ?? 0), amount: Number(missed.rows[0]?.amount ?? 0) },
  };
}

/** What one SR noted today: every visit, not only the ones on the screen. */
export async function visitsToday(tenant: number, userId: number, todayISO: string): Promise<{ count: number; shopIds: number[] }> {
  const { rows } = await getPool().query(
    `SELECT shop_id, count(*)::int AS n FROM field_visits
      WHERE distributor_id = $1 AND recorded_by = $2 AND (created_at AT TIME ZONE 'Asia/Dhaka')::date = $3::date GROUP BY shop_id`, [tenant, userId, todayISO]);
  return { count: rows.reduce((n, r) => n + Number(r.n), 0), shopIds: rows.map((r) => Number(r.shop_id)) };
}

/** The first day a snapshot of what is owed was kept. */
export async function firstSavedDay(tenant: number): Promise<string | null> {
  return (await getPool().query("SELECT min(business_date)::text AS day FROM receivables_snapshots WHERE distributor_id = $1", [tenant])).rows[0].day;
}
