// v0.24.0 — the retailer relationship profile: one shop's money by
// verification state, its invoices, a chronological record of what
// happened on both sides, and the next steps. Staff of the same
// workspace only (the page reads its tenant through dashboard/tenant.ts).
import { getPool } from "./db.ts";

export interface ShopProfile {
  shop: { id: number; name: string; phone: string; created_at: string; route: string | null; sr: string | null; credit_limit: number | null;
    preferred_contact: string | null; contact_note: string | null; address: string | null;
    // The retailer's weekly limit figure: owner only (privacy promise —
    // staff/accountant never see the number). null for every other role,
    // and null is also what leaves the server in the page payload.
    weekly_cap: number | null;
    contact: { allowed: boolean; withdrawn: boolean; granted_by: string | null; granted_at: string | null;
      // Actual consent source, so labels never call a staff toggle
      // "allowed by the retailer" (lib/consent.ts consentKind reads these).
      channel: string | null; scope: string | null; consent_version: string | null;
      consent_granted_at: string | null; withdrawn_at: string | null } };
  money: { face: number; verified: number; credited: number; outstanding: number; disputed: number; pending_cash: number; pending_credits: number;
    overdue: number; open_invoices: number; committed: number };
  invoices: { id: number; number: string; amount: number; due_date: string; status: string; allocated: number; credited: number; remaining: number;
    days_overdue: number; dispute_reference: string | null; disputed_amount: number | null }[];
  timeline: { at: string; kind: string; title: string; detail: string; state: "verified" | "reported" | "disputed" | "agreed" | "proposed" | "unknown" | "ours" | "info" }[];
  next: { text: string; href: string }[];
}

export async function shopProfile(tenant: number, shopId: number, role = ""): Promise<ShopProfile | null> {
  const pool = getPool();
  const shop = (await pool.query(
    `SELECT s.id, s.name, s.phone, s.created_at, r.name AS route, u.username AS sr, s.credit_limit, s.preferred_contact, s.contact_note, s.address, b.weekly_cap,
            p.calls_allowed, p.withdrawn_at, p.captured_by, p.channel, p.scope, p.consent_version, p.consent_granted_at,
            coalesce(p.consent_granted_at, p.captured_at) AS granted_at
     FROM shops s JOIN businesses b ON b.id=s.business_id
     LEFT JOIN routes r ON r.id=s.route_id LEFT JOIN users u ON u.id=r.sr_user_id LEFT JOIN shop_permissions p ON p.shop_id=s.id
     WHERE s.id=$1 AND s.distributor_id=$2`, [shopId, tenant])).rows[0];
  if (!shop) return null;
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Dhaka" }).format(new Date());
  // Weekly-cap figures are owner-only (see weekly_cap above): the
  // full record shows THAT the cap changed to every staff role, but
  // the numbers only to the owner.
  const capDetail = role === "admin"
    ? `'৳' || coalesce(ce.details->>'prior', '?') || ' → ৳' || coalesce(ce.details->>'cap', '?') || ' · ' || ce.reason`
    : `ce.reason`;
  // Payment events follow the allocated_payments scope: operational
  // always; demo/sandbox only inside a demo scope (disposable
  // dataset or this tenant is a demo workspace) — the full record
  // used to hide a sample workspace's own payments entirely.
  const paymentEnv = `(p.environment='operational' OR p.environment IS NULL
    OR (p.environment IN ('demo','sandbox') AND ((SELECT disposable FROM dataset_settings)
        OR EXISTS (SELECT 1 FROM distributors WHERE id=$2 AND is_demo))))`;
  const [inv, timeline, proposals, ours, decisions, promises, unbilled] = await Promise.all([
    pool.query(
      `SELECT f.id, f.number, f.amount, f.due_date::text AS due_date, f.status, f.allocated_total AS allocated, f.credited_total AS credited,
              greatest(f.amount-f.allocated_total-f.credited_total,0) AS remaining,
              CASE WHEN EXISTS (SELECT 1 FROM escalations e WHERE e.invoice_id=f.id AND e.status='OPEN') THEN 0 ELSE f.collectible END AS collectible,
              EXISTS (SELECT 1 FROM escalations e WHERE e.invoice_id=f.id AND e.status='OPEN') AS human_help,
              f.pending_declarations, f.pending_adjustments,
              greatest($3::date - f.due_date, 0) AS days_overdue, d.reference AS dispute_reference, d.disputed_amount
       FROM invoice_financial_state f JOIN invoices i ON i.id=f.id
       LEFT JOIN LATERAL (SELECT reference, disputed_amount FROM disputes WHERE invoice_id=f.id AND status='OPEN' ORDER BY id DESC LIMIT 1) d ON true
       WHERE f.shop_id=$1 AND i.distributor_id=$2 ORDER BY (f.status IN ('OPEN','DISPUTED','HISTORICAL_REVIEW','RETAILER_HOLD','DELIVERY_REVIEW','ALLOCATION_REVIEW')) DESC, f.due_date DESC, f.id DESC LIMIT 300`,
      [shopId, tenant, today]),
    pool.query(
      `WITH inv AS (SELECT id, number FROM invoices WHERE shop_id=$1 AND distributor_id=$2)
       SELECT * FROM (
         SELECT i.created_at AS at, 'invoice' AS kind, 'Invoice ' || i.number || ' issued' AS title, '৳' || to_char(i.amount, 'FM999,999,999,990') || ' · due ' || i.due_date::text AS detail, 'info' AS state
           FROM invoices i WHERE i.shop_id=$1 AND i.distributor_id=$2
         UNION ALL
         SELECT p.created_at, 'payment', CASE WHEN p.matched THEN 'Payment verified' ELSE 'Payment reported — not verified' END,
                inv.number || ' · ' || '৳' || to_char(p.amount, 'FM999,999,999,990') || ' · ' || p.source, CASE WHEN p.matched THEN 'verified' ELSE 'reported' END
           FROM payments p JOIN inv ON inv.id=p.invoice_id WHERE ${paymentEnv}
         UNION ALL
         SELECT r.created_at, 'reversal', 'Payment allocation reversed', inv.number || ' · ' || '৳' || to_char(r.original_amount, 'FM999,999,999,990') || ' · ' || left(r.reason, 120), 'info'
           FROM allocation_reversals r JOIN payments p ON p.id=r.payment_id JOIN inv ON inv.id=p.invoice_id
         UNION ALL
         SELECT c.created_at, 'proposal', CASE c.status WHEN 'confirmed' THEN 'Proposal confirmed by the retailer' WHEN 'declined' THEN 'Proposal declined by the retailer'
                  WHEN 'awaiting_retailer' THEN 'Proposal awaiting the retailer' ELSE 'Proposal ' || c.status END,
                inv.number || ' · ' || '৳' || to_char(c.amount, 'FM999,999,999,990') || ' by ' || c.promised_date::text || ' · proposed by ' || c.proposed_by || ' · via ' || c.channel
                  || CASE WHEN c.retailer_said_yes THEN ' · said yes in conversation' ELSE '' END,
                CASE c.status WHEN 'confirmed' THEN 'agreed' ELSE 'proposed' END
           FROM commitment_proposals c JOIN inv ON inv.id=c.invoice_id
         UNION ALL
         SELECT pr.created_at, 'commitment', 'Commitment ' || lower(pr.status), inv.number || ' · ' || '৳' || to_char(pr.amount, 'FM999,999,999,990') || ' by ' || pr.promised_date::text
                || ' · confirmed via ' || replace(pr.confirmation_source, '-', ' '), 'agreed'
           FROM promises pr JOIN inv ON inv.id=pr.invoice_id
         UNION ALL
         SELECT fr.created_at, 'follow_up', 'Follow-up: ' || fr.result, inv.number || coalesce(' · ' || fr.channel, '') || coalesce(' · identity ' || fr.identity, '')
                || coalesce(' · ' || fr.note, ''), 'info'
           FROM follow_up_reviews fr JOIN inv ON inv.id=fr.invoice_id WHERE fr.channel IS DISTINCT FROM 'visit'
         UNION ALL
         SELECT e.created_at, 'dispute', 'Dispute ' || d.reference || ' · ' || e.event, inv.number || ' · ' || left(e.detail, 200), 'disputed'
           FROM dispute_events e JOIN disputes d ON d.id=e.dispute_id JOIN inv ON inv.id=d.invoice_id
         UNION ALL
         SELECT coalesce(a.decided_at, a.submitted_at, a.created_at), 'credit_note', 'Credit note ' || a.reference || ' · ' || a.status,
                inv.number || ' · ' || '৳' || to_char(a.amount, 'FM999,999,999,990') || ' · ' || a.category || ' · ' || left(a.reason, 120), CASE a.status WHEN 'approved' THEN 'verified' ELSE 'reported' END
           FROM invoice_adjustments a JOIN inv ON inv.id=a.invoice_id
         UNION ALL
         SELECT ev.created_at, 'our_commitment', 'Our commitment · ' || ev.event, dc.kind || ' · ' || left(dc.description, 120) || ' · due ' || dc.due_date::text, 'ours'
           FROM distributor_commitment_events ev JOIN distributor_commitments dc ON dc.id=ev.commitment_id WHERE dc.shop_id=$1 AND dc.distributor_id=$2
         UNION ALL
         SELECT v.created_at, 'visit', 'Field visit · ' || replace(v.outcome, '_', ' '),
                coalesce('৳' || to_char(v.proposed_amount, 'FM999,999,999,990') || ' by ' || v.proposed_date::text || ' (staff-entered) · ', '') || left(v.note, 120), 'info'
           FROM field_visits v WHERE v.shop_id=$1 AND v.distributor_id=$2
         UNION ALL
         -- Payment confirmation is its own moment (owner confirms
         -- reported cash): matched_at after created_at. A payment
         -- verified at recording has matched_at = created_at and is
         -- already the 'payment' entry above, not a second event.
         SELECT p.matched_at, 'payment_confirmation', 'Payment confirmed',
                inv.number || ' · ' || '৳' || to_char(p.amount, 'FM999,999,999,990') || ' · ' || p.source, 'verified'
           FROM payments p JOIN inv ON inv.id=p.invoice_id
          WHERE p.matched_at IS NOT NULL AND p.matched_at > p.created_at
            AND ${paymentEnv}
         UNION ALL
         SELECT c.created_at, 'balance_confirmation', 'Balance confirmed by the retailer',
                inv.number || ' · ' || '৳' || to_char(c.amount, 'FM999,999,999,990') || coalesce(' · ' || nullif(left(c.note, 120), ''), ''), 'agreed'
           FROM confirmations c JOIN inv ON inv.id=c.invoice_id
         UNION ALL
         SELECT ce.effective_at, 'cap', 'Weekly limit · ' || replace(ce.kind, '_', ' '),
                ${capDetail} || ' · by ' || ce.actor, 'info'
           FROM capacity_events ce JOIN shops s2 ON s2.id=ce.shop_id
          WHERE ce.shop_id=$1 AND s2.distributor_id=$2
         UNION ALL
         SELECT ce.recorded_at, 'consent',
                CASE WHEN ce.allowed THEN 'Call permission granted' ELSE 'Call permission switched off / withdrawn' END,
                'via ' || ce.channel || ' · ' || ce.scope || coalesce(' · version ' || ce.version, '') || ' · recorded by ' || ce.actor,
                CASE WHEN ce.allowed THEN 'agreed' ELSE 'disputed' END
           FROM consent_events ce JOIN shops s2 ON s2.id=ce.shop_id
          WHERE ce.shop_id=$1 AND s2.distributor_id=$2
         UNION ALL
         -- Contact attempts/outcomes. 'follow_up' rows duplicate the
         -- follow_up_reviews entry above, so they are not repeated.
         SELECT ce.created_at, 'contact', 'Contact · ' || replace(ce.event_type, '_', ' '),
                ce.outcome || coalesce(' · ' || nullif(left(ce.policy_result, 160), ''), '') || ' · by ' || ce.actor, 'info'
           FROM contact_events ce
          WHERE ce.shop_id=$1 AND ce.distributor_id=$2 AND ce.event_type <> 'follow_up'
         UNION ALL
         SELECT ca.valid_from, 'contact', 'Contact number recorded',
                CASE WHEN ca.valid_until IS NULL THEN 'current number on record' ELSE 'number since replaced' END, 'info'
           FROM contact_assignments ca JOIN shops s2 ON s2.id=ca.shop_id
          WHERE ca.shop_id=$1 AND s2.distributor_id=$2
         UNION ALL
         SELECT sc.created_at,
                CASE sc.field WHEN 'route' THEN 'route' WHEN 'name' THEN 'shop_change' ELSE 'contact' END,
                CASE sc.field WHEN 'route' THEN 'Route changed' WHEN 'name' THEN 'Shop name changed'
                              WHEN 'preferred_contact' THEN 'Preferred contact changed' WHEN 'address' THEN 'Address changed' ELSE 'Contact note changed' END,
                coalesce(nullif(left(sc.old_value, 120), ''), '(none)') || ' → ' || coalesce(nullif(left(sc.new_value, 120), ''), '(none)'), 'info'
           FROM shop_changes sc
          WHERE sc.shop_id=$1 AND sc.distributor_id=$2
       ) t ORDER BY at DESC LIMIT 300`, [shopId, tenant]),
    pool.query(`SELECT count(*)::int AS n FROM commitment_proposals WHERE shop_id=$1 AND distributor_id=$2 AND status='awaiting_retailer' AND promised_date >= (now() AT TIME ZONE 'Asia/Dhaka')::date AND created_at >= now() - interval '14 days'`, [shopId, tenant]),
    pool.query(`SELECT count(*) FILTER (WHERE due_date < $3::date)::int AS overdue, count(*)::int AS open FROM distributor_commitments
                WHERE shop_id=$1 AND distributor_id=$2 AND status='open'`, [shopId, tenant, today]),
    pool.query(`SELECT count(*)::int AS n FROM disputes d JOIN invoices i ON i.id=d.invoice_id WHERE i.shop_id=$1 AND i.distributor_id=$2 AND d.status='OPEN'`, [shopId, tenant]),
    pool.query(`SELECT coalesce(sum(p.amount),0)::int AS committed, count(*) FILTER (WHERE p.promised_date < $3::date)::int AS past_due
                FROM promises p JOIN invoices i ON i.id=p.invoice_id WHERE i.shop_id=$1 AND i.distributor_id=$2 AND p.status='LOCKED'`, [shopId, tenant, today]),
    // v0.28.0 (FIN-10): cash reported for this shop without naming a bill.
    pool.query(`SELECT coalesce(sum(p.amount),0)::bigint AS amount FROM payments p JOIN shops s ON s.id=p.shop_id
                WHERE p.shop_id=$1 AND s.distributor_id=$2 AND p.invoice_id IS NULL AND p.source='CASH' AND NOT p.matched
                  AND NOT EXISTS (SELECT 1 FROM allocation_reversals r WHERE r.payment_id=p.id)`, [shopId, tenant]),
  ]);
  const rows = inv.rows;
  const n = (v: unknown) => Number(v ?? 0);
  const openish = rows.filter((r) => r.status !== "SETTLED" && r.status !== "WRITTEN_OFF");
  const money = {
    face: rows.reduce((a, r) => a + n(r.amount), 0),
    verified: rows.reduce((a, r) => a + n(r.allocated), 0),
    credited: rows.reduce((a, r) => a + n(r.credited), 0),
    outstanding: rows.filter((r) => r.status === "OPEN").reduce((a, r) => a + n(r.collectible), 0),
    disputed: rows.filter((r) => r.status === "DISPUTED").reduce((a, r) => a + (r.disputed_amount ? Math.min(n(r.disputed_amount), n(r.remaining)) : n(r.remaining)), 0),
    pending_cash: rows.reduce((a, r) => a + n(r.pending_declarations), 0) + n(unbilled.rows[0]?.amount),
    pending_credits: rows.reduce((a, r) => a + n(r.pending_adjustments), 0),
    overdue: rows.filter((r) => r.status === "OPEN" && n(r.days_overdue) > 0).reduce((a, r) => a + n(r.collectible), 0),
    open_invoices: openish.length,
    committed: n(promises.rows[0]?.committed),
  };
  const next: { text: string; href: string }[] = [];
  if (n(decisions.rows[0]?.n) > 0) next.push({ text: `${decisions.rows[0].n} dispute${Number(decisions.rows[0].n) === 1 ? "" : "s"} waiting for a decision — no payment requests on those bills until decided`, href: "/dashboard/disputes" });
  if (money.pending_cash > 0) next.push({ text: `Verify reported cash before asking for more money`, href: "/dashboard/settlement#verify" });
  if (money.pending_credits > 0) next.push({ text: `A credit note is waiting for approval`, href: "/dashboard/adjustments" });
  if (n(ours.rows[0]?.overdue) > 0) next.push({ text: `${ours.rows[0].overdue} of our own commitments to this shop are overdue`, href: `#our-commitments` });
  if (n(proposals.rows[0]?.n) > 0) next.push({ text: `A proposal is waiting for the retailer's own answer — send their review link if they have not seen it`, href: `#agreements` });
  if (n(promises.rows[0]?.past_due) > 0) next.push({ text: `A confirmed commitment's date has passed without a verified payment — follow up`, href: "#agreements" });
  // v0.26.0: a bKash payment in flight is "pending" too — never tell staff
  // "nothing pending, follow up" while the retailer is paying.
  const inFlight = new Set((await getPool().query(`SELECT DISTINCT pa.invoice_id FROM payment_attempts pa JOIN invoices i ON i.id = pa.invoice_id
      WHERE i.shop_id = $1 AND i.distributor_id = $2 AND i.status <> 'SETTLED'
        AND (pa.status IN ('executed','pending_verification') OR (pa.status = 'created' AND pa.reserved_until > now()))`, [shopId, tenant])).rows.map((r) => Number(r.invoice_id)));
  if (inFlight.size > 0) next.push({ text: `A bKash payment is in progress — wait for bKash to confirm before asking again`, href: "#payments" });
  const urgent = rows.filter((r) => r.status === "OPEN" && !r.human_help && n(r.collectible) > 0 && n(r.pending_declarations) === 0 && n(r.pending_adjustments) === 0 && !inFlight.has(Number(r.id)))
    .sort((a, b) => n(b.days_overdue) - n(a.days_overdue) || n(b.collectible) - n(a.collectible))[0];
  if (money.overdue > 0 && next.length === 0 && urgent) next.push({ text: `This shop has a late bill — ask about ${urgent.number}`, href: `/dashboard/follow-up/${urgent.id}` });
  return {
    shop: { id: shop.id, name: shop.name, phone: shop.phone, created_at: new Date(shop.created_at).toISOString(), route: shop.route, sr: shop.sr,
      credit_limit: shop.credit_limit === null ? null : n(shop.credit_limit), preferred_contact: shop.preferred_contact, contact_note: shop.contact_note, address: shop.address ?? null,
      weekly_cap: role === "admin" ? n(shop.weekly_cap) : null,
      contact: { allowed: Boolean(shop.calls_allowed) && !shop.withdrawn_at, withdrawn: Boolean(shop.withdrawn_at), granted_by: shop.captured_by ?? null,
        granted_at: shop.granted_at ? String(shop.granted_at) : null,
        channel: shop.channel ?? null, scope: shop.scope ?? null, consent_version: shop.consent_version ?? null,
        consent_granted_at: shop.consent_granted_at ? new Date(shop.consent_granted_at).toISOString() : null,
        withdrawn_at: shop.withdrawn_at ? new Date(shop.withdrawn_at).toISOString() : null } },
    money,
    invoices: rows.map((r) => ({ id: r.id, number: r.number, amount: n(r.amount), due_date: r.due_date, status: r.status, allocated: n(r.allocated),
      credited: n(r.credited), remaining: n(r.remaining), days_overdue: n(r.days_overdue), dispute_reference: r.dispute_reference,
      disputed_amount: r.disputed_amount === null ? null : n(r.disputed_amount) })),
    timeline: timeline.rows.map((t) => ({ at: String(t.at instanceof Date ? t.at.toISOString() : t.at), kind: t.kind, title: t.title, detail: t.detail, state: t.state })),
    next,
  };
}

// v0.25.0 — the profile's record lists, each in plain words. Tenant-scoped
// through the shop (the caller has already loaded the shop for this tenant).
export interface ShopRecords {
  payments: { id: number; at: string; invoice: string | null; amount: number; source: string; state: "verified" | "reported" | "rejected" | "reversed"; receiptCode: string | null }[];
  commitments: { id: number; invoice: string; amount: number; date: string; status: string; source: string | null }[];
  proposals: { id: number; invoice: string; invoiceId: number; amount: number; date: string; status: string; channel: string; by: string; at: string; decidedVia: string | null }[];
  disputes: { id: number; reference: string; invoice: string; status: string; amount: number | null; remaining: number; category: string; outcome: string | null; reason: string | null; decision: string | null; decidedAt: string | null; at: string }[];
  followUps: { id: number; at: string; invoice: string; result: string; channel: string | null; by: string; initiatedBy: string; reviewOn: string | null; note: string | null }[];
  bkashAttempts: BkashAttemptView[];
  unallocated: { id: number; amount: number; unallocated: number; paidAt: string; reference: string }[];
}

/** A bKash payment attempt as the retailer page shows it.
 *  pending   — started; bKash has not confirmed. Not money yet.
 *  stale     — still marked pending, but the bill is already settled:
 *              nothing to collect; the owner checks it on Money → Payments.
 *  abandoned — checkout opened and expired without payment.
 *  failed    — bKash said it failed or was cancelled.
 *  confirmed — bKash confirmed it and the payment was recorded. */
export interface BkashAttemptView {
  id: number; amount: number; invoice: string; at: string; environment: string; status: string;
  state: "pending" | "stale" | "abandoned" | "failed" | "confirmed" | string; reconciling: boolean;
}

export async function shopRecords(tenant: number, shopId: number): Promise<ShopRecords> {
  const pool = getPool();
  const iso = (v: unknown) => (v instanceof Date ? v.toISOString() : String(v));
  const [pay, prom, prop, disp, fu, att, unalloc] = await Promise.all([
    pool.query(`SELECT p.id, p.created_at, i.number, p.amount, p.source, p.matched, p.matched_at,
                       EXISTS (SELECT 1 FROM allocation_reversals r WHERE r.payment_id = p.id) AS reversed,
                       (SELECT e.code FROM agreement_evidence e WHERE e.payment_id = p.id AND e.kind = 'payment' ORDER BY e.issued_at DESC LIMIT 1) AS receipt_code
                  FROM payments p LEFT JOIN invoices i ON i.id = p.invoice_id
                  JOIN shops s ON s.id = coalesce(p.shop_id, i.shop_id)
                 WHERE coalesce(p.shop_id, i.shop_id) = $1 AND s.distributor_id = $2 AND p.source NOT IN ('STRIPE_SIM','STRIPE')
                 ORDER BY p.id DESC LIMIT 100`, [shopId, tenant]),
    pool.query(`SELECT p.id, i.number, p.amount, p.promised_date::text AS d, p.status, p.confirmation_source
                  FROM promises p JOIN invoices i ON i.id = p.invoice_id
                 WHERE i.shop_id = $1 AND i.distributor_id = $2 ORDER BY p.id DESC LIMIT 50`, [shopId, tenant]),
    pool.query(`SELECT c.id, i.number, c.invoice_id, c.amount, c.promised_date::text AS d, c.status, c.channel, u.username, c.created_at, c.decided_via
                  FROM commitment_proposals c JOIN invoices i ON i.id = c.invoice_id JOIN users u ON u.id = c.recorded_by
                 WHERE c.shop_id = $1 AND c.distributor_id = $2 ORDER BY c.id DESC LIMIT 50`, [shopId, tenant]),
    pool.query(`SELECT d.id, d.reference, i.number, d.status, d.disputed_amount, d.category, d.reason, x.outcome, x.decision, x.decided_at, d.created_at,
                       greatest(f.accounting_remainder - coalesce(f.written_off,0), 0)::int AS remaining
                  FROM disputes d JOIN invoices i ON i.id = d.invoice_id
                  JOIN invoice_financial_state f ON f.id = i.id
                  LEFT JOIN dispute_decisions x ON x.dispute_id = d.id
                 WHERE i.shop_id = $1 AND i.distributor_id = $2 ORDER BY d.id DESC LIMIT 50`, [shopId, tenant]),
    pool.query(`SELECT r.id, r.created_at, i.number, r.result, r.channel, u.username, r.initiated_by, r.review_on::text AS review_on, r.note
                  FROM follow_up_reviews r JOIN invoices i ON i.id = r.invoice_id JOIN users u ON u.id = r.actor_id
                 WHERE i.shop_id = $1 AND r.distributor_id = $2 ORDER BY r.id DESC LIMIT 50`, [shopId, tenant]),
    // v0.26.0: bKash payment attempts — started by the retailer, NOT
    // money until bKash confirms and the payment is recorded. Shown on
    // the retailer page so nobody chases a bill whose payment is in
    // flight; one row per bKash payment id (a retried checkout reuses it).
    pool.query(`SELECT DISTINCT ON (coalesce(pa.bkash_payment_id, pa.id::text)) pa.id, pa.amount, pa.status, pa.environment, pa.created_at,
                       i.number, i.status AS invoice_status, pa.reserved_until,
                       EXISTS (SELECT 1 FROM payment_reconciliations pr WHERE pr.attempt_id = pa.id AND pr.status = 'OPEN') AS reconciling
                  FROM payment_attempts pa JOIN invoices i ON i.id = pa.invoice_id
                 WHERE i.shop_id = $1 AND i.distributor_id = $2
                 ORDER BY coalesce(pa.bkash_payment_id, pa.id::text), pa.id DESC`, [shopId, tenant]),
    // Confirmed cash with no bill named yet: the receipt minus every
    // still-matched split line. Receipt and allocation stay separate rows.
    pool.query(`SELECT p.id, p.amount, p.paid_at::text AS paid_at, p.reference,
                       p.amount - coalesce((SELECT sum(c.amount) FROM cash_assignments ca JOIN payments c ON c.id = ca.allocation_payment_id
                                             WHERE ca.payment_id = p.id AND c.matched), 0) AS unallocated
                  FROM payments p JOIN shops s ON s.id = p.shop_id
                 WHERE p.shop_id = $1 AND s.distributor_id = $2 AND p.invoice_id IS NULL AND p.matched AND p.source = 'CASH'
                   AND NOT EXISTS (SELECT 1 FROM allocation_reversals r WHERE r.payment_id = p.id)
                 ORDER BY p.id`, [shopId, tenant]),
  ]);
  return {
    payments: pay.rows.map((r) => ({ receiptCode: r.receipt_code ?? null, id: r.id, at: iso(r.created_at), invoice: r.number ?? null, amount: Number(r.amount), source: String(r.source),
      state: r.reversed ? (r.matched_at ? "reversed" : "rejected") : r.matched ? "verified" : "reported" })),
    commitments: prom.rows.map((r) => ({ id: r.id, invoice: r.number, amount: Number(r.amount), date: r.d, status: r.status, source: r.confirmation_source })),
    proposals: prop.rows.map((r) => ({ id: r.id, invoice: r.number, invoiceId: r.invoice_id, amount: Number(r.amount), date: r.d, status: r.status, channel: r.channel,
      by: r.username, at: iso(r.created_at), decidedVia: r.decided_via })),
    // Amount in dispute is frozen at opening; remaining is separate.
    disputes: disp.rows.map((r) => ({ id: r.id, reference: r.reference, invoice: r.number, status: r.status,
      amount: r.disputed_amount === null ? null : Number(r.disputed_amount),
      remaining: Number(r.remaining),
      category: r.category, outcome: r.outcome, reason: r.reason ?? null, decision: r.decision ?? null, decidedAt: r.decided_at ? iso(r.decided_at) : null, at: iso(r.created_at) })),
    bkashAttempts: att.rows.map((r) => {
      const pending = ["created", "executed", "pending_verification"].includes(String(r.status));
      const settledBill = String(r.invoice_status) === "SETTLED";
      return { id: Number(r.id), amount: Number(r.amount), invoice: String(r.number), at: iso(r.created_at), environment: String(r.environment),
        status: String(r.status),
        // created + reservation expired = abandoned checkout, not pending.
        state: r.status === "verified" ? "confirmed" : r.status === "failed" ? "failed"
          : r.status === "created" && r.reserved_until && new Date(r.reserved_until) < new Date() ? "abandoned"
          : pending && settledBill ? "stale" : pending ? "pending" : String(r.status),
        reconciling: r.reconciling === true } as BkashAttemptView;
    }).sort((a, b) => b.at.localeCompare(a.at)),
    unallocated: unalloc.rows.map((r) => ({ id: Number(r.id), amount: Number(r.amount), unallocated: Number(r.unallocated), paidAt: String(r.paid_at), reference: String(r.reference ?? "") }))
      .filter((r) => r.unallocated > 0),
    followUps: fu.rows.map((r) => ({ id: r.id, at: iso(r.created_at), invoice: r.number, result: r.result, channel: r.channel, by: r.username,
      initiatedBy: r.initiated_by, reviewOn: r.review_on, note: r.note })),
  };
}
