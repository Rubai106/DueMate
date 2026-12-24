import { getPool, withTx, getUserByUsername, lockBillTx, releaseHoldTx } from "./db.ts";
import { NOT_ON_DASHBOARD } from "./commitments.ts";

// Escalation assignment helpers (v0.11.8, gap 3). These live here —
// not in app/api/escalations/route.ts — because Next.js route files
// may only export route handlers: any other export fails the build's
// route-type check. Both the create and the assign routes import from
// this module.

/** The assignee, validated: '' when unassigned, the canonical username
 *  when it names an active user — or an error string when it does not.
 *  v0.11.16, tenant isolation (review P0): when a distributor id is
 *  given, the assignee must belong to that distributor — assigning a
 *  case to another distributor's staff would hand them a case they
 *  cannot open, and would confirm that account exists. The error
 *  message stays the same either way, so no cross-tenant account is
 *  confirmed or denied. */
export async function resolveAssignee(raw: unknown, distributorId?: number): Promise<{ assignee: string } | { error: string }> {
  const assignee = String(raw ?? "").trim();
  if (!assignee) return { assignee: "" };
  const user = await getUserByUsername(assignee);
  if (!user) return { error: `no staff account named "${assignee}"` };
  if (user.active !== 1) return { error: `"${assignee}" is disabled` };
  if (distributorId !== undefined && (user.distributor_id ?? 1) !== distributorId) {
    return { error: `no staff account named "${assignee}"` };
  }
  // An SR signs in to /sr and never sees the case.
  if (user.role === "sr") return { error: NOT_ON_DASHBOARD };
  return { assignee: user.username };
}

/** Open a human-review case on a bill, once: the bill is locked while its
 *  status and any open case are checked, so two people asking together get
 *  one case. The caller has checked that the bill is the tenant's. */
export async function openHumanReview(
  invoiceId: number, summary: string, assignee: string
): Promise<{ ok: true; id: number } | { ok: false; withPerson: boolean; status: string }> {
  return withTx(async (c) => {
    await lockBillTx(c, invoiceId);
    const bill = (await c.query(
      "SELECT i.status, EXISTS (SELECT 1 FROM escalations e WHERE e.invoice_id = i.id AND e.status = 'OPEN') AS with_person FROM invoice_financial_state i WHERE i.id = $1",
      [invoiceId])).rows[0];
    if (bill.status !== "OPEN" || bill.with_person) return { ok: false, withPerson: bill.with_person, status: String(bill.status) };
    const { rows } = await c.query("INSERT INTO escalations (invoice_id, summary, assignee) VALUES ($1, $2, $3) RETURNING id", [invoiceId, summary, assignee]);
    return { ok: true, id: Number(rows[0].id) };
  });
}

// NOTIFY — the notification channel is the dashboard itself, the
// surface staff already work from (the call queue, the escalation
// list). Staff accounts hold no phone number and no SMS/push provider
// is wired, so there is no external send to claim: the response
// carries a `notify` object that says exactly where the assignee
// sees it — their "Assigned to you" list on the dashboard — and the
// dashboard highlights those rows for the signed-in user. Nothing
// here pretends a message was sent anywhere else.
export function escalationNotify(assignee: string): {
  channel: "dashboard";
  assignee: string | null;
  message: string;
} {
  if (!assignee) {
    return {
      channel: "dashboard",
      assignee: null,
      message: "Unassigned — visible to all staff on the dashboard.",
    };
  }
  return {
    channel: "dashboard",
    assignee,
    message: `Assigned to ${assignee} — it now shows in their "Assigned to you" list on the dashboard.`,
  };
}

/** Close a human-review case: the person has handled it, so the bill
 *  stops being paused for human review (status DONE, the same end
 *  state a dispute decision leaves escalations in). Tenant-scoped —
 *  another distributor's case answers null, like a missing one.
 *  Idempotent: closing an already-closed case reports
 *  alreadyResolved instead of erroring, so a double tap or a retry
 *  after a lost response is safe.
 *
 *  v0.28.0 (FIN-2): closing the case also releases the bill. It used to
 *  close only this row and leave the bill in RETAILER_HOLD, where cash is
 *  refused and nothing on the staff side could reopen it. Shop, bill,
 *  case — one transaction, resolveDispute's lock order and release rules.
 *  Only RETAILER_HOLD is released, and only when no other case is open:
 *  a dispute, a delivery or an allocation review keeps its own hold.
 *  Closing an already DONE case again releases a bill stranded that way
 *  before this release. */
export async function resolveEscalation(
  distributorId: number,
  escalationId: number,
  actor = "system"
): Promise<{ id: number; status: "DONE"; alreadyResolved: boolean; released: boolean; invoiceStatus: string; otherOpenCases: number } | null> {
  return withTx(async (c) => {
    const found = (await c.query(
      `SELECT e.invoice_id FROM escalations e
         JOIN invoices i ON i.id = e.invoice_id JOIN shops s ON s.id = i.shop_id
        WHERE e.id = $1 AND s.distributor_id = $2`,
      [escalationId, distributorId]
    )).rows[0];
    const bill = found && await lockBillTx(c, Number(found.invoice_id));
    if (!bill) return null;
    const closed = await c.query("UPDATE escalations SET status = 'DONE' WHERE id = $1 AND status = 'OPEN'", [escalationId]);
    const otherOpenCases = Number((await c.query(
      "SELECT count(*)::int AS n FROM escalations WHERE invoice_id = $1 AND status = 'OPEN'", [bill.invoice.id])).rows[0].n);
    const released = bill.invoice.status === "RETAILER_HOLD" && otherOpenCases === 0;
    if (released) {
      const { status } = await releaseHoldTx(c, bill.invoice, bill.weeklyCap);
      await c.query("INSERT INTO invoice_events(invoice_id,actor,kind,details) VALUES($1,$2,'human help closed',$3)",
        [bill.invoice.id, actor, JSON.stringify({ escalationId, from: "RETAILER_HOLD", status })]);
    }
    const invoiceStatus = String((await c.query("SELECT status FROM invoice_financial_state WHERE id = $1", [bill.invoice.id])).rows[0].status);
    return { id: escalationId, status: "DONE" as const, alreadyResolved: closed.rowCount !== 1, released, invoiceStatus, otherOpenCases };
  });
}

export interface StrandedHold { invoiceId: number; shopName: string; number: string; owed: number; escalationId: number | null }

/** v0.28.0 (FIN-2/FIN-3): bills an earlier version left on hold although
 *  their case is closed. Staff release them on the Disputes page:
 *  resolveEscalation and resolveDispute each release their own kind and
 *  refuse a bill that something still holds. */
export async function strandedHolds(distributorId: number): Promise<StrandedHold[]> {
  const { rows } = await getPool().query(
    `SELECT i.id, i.number, s.name, f.accounting_remainder AS owed,
        CASE WHEN i.status = 'RETAILER_HOLD' THEN (SELECT max(e.id) FROM escalations e WHERE e.invoice_id = i.id) END AS escalation
       FROM invoices i JOIN shops s ON s.id = i.shop_id JOIN invoice_financial_state f ON f.id = i.id
      WHERE s.distributor_id = $1 AND (
        (i.status = 'RETAILER_HOLD' AND EXISTS (SELECT FROM escalations e WHERE e.invoice_id = i.id)
          AND NOT EXISTS (SELECT FROM escalations e WHERE e.invoice_id = i.id AND e.status = 'OPEN'))
        OR (i.status = 'DELIVERY_REVIEW' AND EXISTS (SELECT FROM disputes d WHERE d.invoice_id = i.id)
          AND NOT EXISTS (SELECT FROM disputes d WHERE d.invoice_id = i.id AND d.status = 'OPEN')
          AND NOT EXISTS (SELECT FROM promises p JOIN LATERAL (SELECT decision FROM deliveries d WHERE d.promise_id = p.id ORDER BY d.id DESC LIMIT 1) d ON true
                WHERE p.invoice_id = i.id AND p.status = 'REVIEW' AND (d.decision->>'collectionHold')::boolean)))
      ORDER BY i.id`, [distributorId]);
  return rows.map((r) => ({ invoiceId: Number(r.id), shopName: String(r.name), number: String(r.number), owed: Math.max(0, Number(r.owed)), escalationId: r.escalation === null ? null : Number(r.escalation) }));
}
