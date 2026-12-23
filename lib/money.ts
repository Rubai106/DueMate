// v0.25.0 — one definition of a distributor's money position, used by the
// Today page, the Retailers list and the retailer profile, so the same
// figure never has two values on two screens.
//
// Every figure comes from invoice_financial_state, where
//   remaining = invoice amount − verified (allocated) payments − approved credit notes.
//
//   owed         remaining on every invoice that is not settled.
//   collectible  remaining on OPEN invoices with no open human-help
//                escalation and no open dispute — the only money
//                anyone may ask for. A bill a person is handling
//                (collection paused), a disputed bill, and every
//                held/paused status (RETAILER_HOLD, *_REVIEW) is
//                on_hold/disputed, never collectible, even while its
//                stored status is still OPEN. This is THE definition:
//                Today, Retailers, routes, ageing, impact and the
//                profile all exclude the same set, and overdue
//                amount + invoice count are the same set.
//   overdue      the part of collectible past its due date (Dhaka date).
//   disputed     on DISPUTED invoices: the amount in dispute (all of the
//                remaining when the whole bill is disputed).
//   on_hold      the rest of owed — the undisputed part of a partly
//                disputed bill, help requests, delivery/allocation and
//                historical reviews. Not asked for until the hold ends.
//                owed = collectible + disputed + on_hold, always.
//   reported     cash staff or SRs reported that the owner has not verified,
//                including cash reported without naming a bill (v0.28.0).
//                Never part of any total above until verified.
//   committed    confirmed (retailer-locked) commitments not yet past their date.
//   proposed     proposals waiting for the retailer's own answer.
import { getPool } from "./db.ts";

export interface MoneyPosition {
  owed: number;
  collectible: number;
  overdue: number;
  disputed: number;
  on_hold: number;
  reported: number;
  pending_credits: number;
  committed: number;
  proposed: number;
  proposals: number;
  open_invoices: number;
  overdue_invoices: number;
}

const POSITION_SQL = `
  WITH f AS (
    SELECT f.shop_id, f.status, f.due_date,
           CASE WHEN f.status = 'SETTLED' THEN 0 ELSE greatest(f.accounting_remainder, 0) END AS remaining,
           CASE WHEN f.status <> 'OPEN'
                  OR EXISTS (SELECT 1 FROM escalations e WHERE e.invoice_id = f.id AND e.status = 'OPEN')
                  OR EXISTS (SELECT 1 FROM disputes d WHERE d.invoice_id = f.id AND d.status = 'OPEN')
                THEN 0 ELSE f.collectible END AS collectible,
           f.pending_declarations, f.pending_adjustments,
           (SELECT d.disputed_amount FROM disputes d WHERE d.invoice_id = f.id AND d.status = 'OPEN' ORDER BY d.id DESC LIMIT 1) AS disputed_amount,
           EXISTS (SELECT 1 FROM disputes d WHERE d.invoice_id = f.id AND d.status = 'OPEN') AS has_open_dispute
      FROM invoice_financial_state f JOIN shops s ON s.id = f.shop_id
     WHERE s.distributor_id = $1 AND ($3::int[] IS NULL OR f.shop_id = ANY($3::int[]))
       AND f.id IN (SELECT id FROM invoices WHERE distributor_id = $1) -- start from our own bills, not everyone's
  ), m AS (
    SELECT shop_id,
           sum(remaining) AS owed,
           sum(collectible) AS collectible,
           sum(collectible) FILTER (WHERE collectible > 0 AND due_date < $2::date) AS overdue,
           sum(CASE WHEN status = 'DISPUTED' OR has_open_dispute THEN least(coalesce(disputed_amount, remaining), remaining) ELSE 0 END) AS disputed,
           sum(pending_declarations) AS reported,
           sum(pending_adjustments) AS pending_credits,
           count(*) FILTER (WHERE remaining > 0) AS open_invoices,
           count(*) FILTER (WHERE collectible > 0 AND due_date < $2::date) AS overdue_invoices
      FROM f GROUP BY shop_id
  ), u AS (
    -- v0.28.0 (FIN-10): pending cash with no bill; f only sees bills.
    SELECT p.shop_id, sum(p.amount) AS reported FROM payments p JOIN shops s ON s.id = p.shop_id
     WHERE s.distributor_id = $1 AND p.invoice_id IS NULL AND p.source = 'CASH' AND NOT p.matched
       AND NOT EXISTS (SELECT 1 FROM allocation_reversals r WHERE r.payment_id = p.id)
       AND ($3::int[] IS NULL OR p.shop_id = ANY($3::int[])) GROUP BY p.shop_id
  ), c AS (
    SELECT i.shop_id, sum(p.amount) AS committed FROM promises p JOIN invoices i ON i.id = p.invoice_id
     WHERE i.distributor_id = $1 AND p.status = 'LOCKED' AND p.promised_date >= $2::date
       AND ($3::int[] IS NULL OR i.shop_id = ANY($3::int[])) GROUP BY i.shop_id
  ), q AS (
    SELECT shop_id, sum(amount) AS proposed, count(*) AS proposals FROM commitment_proposals
     WHERE distributor_id = $1 AND status = 'awaiting_retailer' AND promised_date >= $2::date AND created_at >= now() - interval '14 days'
       AND ($3::int[] IS NULL OR shop_id = ANY($3::int[])) GROUP BY shop_id
  )
  SELECT s.id AS shop_id,
         coalesce(m.owed,0)::bigint AS owed, coalesce(m.collectible,0)::bigint AS collectible,
         coalesce(m.overdue,0)::bigint AS overdue, coalesce(m.disputed,0)::bigint AS disputed,
         (coalesce(m.reported,0) + coalesce(u.reported,0))::bigint AS reported, coalesce(m.pending_credits,0)::bigint AS pending_credits,
         coalesce(c.committed,0)::bigint AS committed, coalesce(q.proposed,0)::bigint AS proposed,
         coalesce(q.proposals,0)::int AS proposals,
         coalesce(m.open_invoices,0)::int AS open_invoices, coalesce(m.overdue_invoices,0)::int AS overdue_invoices
    FROM shops s LEFT JOIN m ON m.shop_id = s.id LEFT JOIN u ON u.shop_id = s.id LEFT JOIN c ON c.shop_id = s.id LEFT JOIN q ON q.shop_id = s.id
   WHERE s.distributor_id = $1 AND ($3::int[] IS NULL OR s.id = ANY($3::int[]))`;

const n = (v: unknown) => Number(v ?? 0);

function toPosition(r: Record<string, unknown>): MoneyPosition {
  const owed = n(r.owed), collectible = n(r.collectible), disputed = n(r.disputed);
  return {
    owed, collectible, overdue: n(r.overdue), disputed,
    on_hold: Math.max(0, owed - collectible - disputed),
    reported: n(r.reported), pending_credits: n(r.pending_credits),
    committed: n(r.committed), proposed: n(r.proposed), proposals: n(r.proposals),
    open_invoices: n(r.open_invoices), overdue_invoices: n(r.overdue_invoices),
  };
}

export const EMPTY_POSITION: MoneyPosition = toPosition({});

/** Per-shop money positions for a workspace (optionally only some shops). */
export async function moneyByShop(tenant: number, todayISO: string, shopIds: number[] | null = null): Promise<Map<number, MoneyPosition>> {
  const { rows } = await getPool().query(POSITION_SQL, [tenant, todayISO, shopIds]);
  return new Map(rows.map((r) => [Number(r.shop_id), toPosition(r)]));
}

/** The workspace total: the sum of every shop's position. */
export function totalPosition(byShop: Iterable<MoneyPosition>): MoneyPosition {
  const t = { ...EMPTY_POSITION };
  for (const p of byShop) for (const k of Object.keys(t) as (keyof MoneyPosition)[]) t[k] += p[k];
  return t;
}

/** Verified money received in a period — the ONE definition every
 *  surface uses (Today, impact, plan, close-out, routes, ageing):
 *  owner-confirmed allocations in allocated_payments (the view already
 *  scopes sandbox/demo money to sample workspaces and excludes
 *  simulated payments), bucketed by paid_at, the Dhaka business date
 *  the money arrived. Settled invoices count — verified money does
 *  not disappear when a bill finishes. */
export async function verifiedReceived(tenant: number, fromISO: string, toISO: string): Promise<{ amount: number; count: number }> {
  const { rows } = await getPool().query(
    `SELECT coalesce(sum(a.amount),0)::bigint AS amount, count(*)::int AS count
       FROM allocated_payments a JOIN invoices i ON i.id = a.invoice_id
      WHERE i.distributor_id = $1
        AND a.paid_at BETWEEN $2::date AND $3::date`,
    [tenant, fromISO, toISO]);
  return { amount: n(rows[0]?.amount), count: n(rows[0]?.count) };
}

/** One shop-status label from the money position (Retailers list).
 *  "On hold" only when every open bill is held/paused/with a person
 *  (nothing collectible); a shop with collectible overdue money reads
 *  Overdue even if another bill is held, and a fully held shop never
 *  reads Overdue just because the held bill is past its due date. */
export function shopStatusLabel(p: MoneyPosition): { text: string; tone: "red" | "amber" | "green" | "grey" } {
  if (p.owed <= 0) return { text: "Nothing owed", tone: "grey" };
  if (p.collectible <= 0 && p.disputed > 0 && p.on_hold <= 0) return { text: "Disputed", tone: "red" };
  if (p.collectible <= 0 && (p.on_hold > 0 || p.disputed > 0)) return { text: "On hold", tone: "amber" };
  if (p.overdue > 0) return { text: "Overdue", tone: "amber" };
  if (p.disputed > 0) return { text: "Disputed", tone: "red" };
  if (p.on_hold > 0) return { text: "On hold", tone: "amber" };
  if (p.reported > 0) return { text: "Cash to verify", tone: "amber" };
  if (p.committed > 0) return { text: "Committed", tone: "green" };
  if (p.proposals > 0) return { text: "Proposal sent", tone: "grey" };
  if (p.collectible > 0) return { text: "Not yet due", tone: "grey" };
  return { text: "Nothing owed", tone: "grey" };
}
