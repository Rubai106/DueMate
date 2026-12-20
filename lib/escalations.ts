import { getPool, getUserByUsername } from "./db.ts";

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
  return { assignee: user.username };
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
 *  after a lost response is safe. */
export async function resolveEscalation(
  distributorId: number,
  escalationId: number
): Promise<{ id: number; status: "DONE"; alreadyResolved: boolean } | null> {
  const pool = getPool();
  const closed = await pool.query(
    `UPDATE escalations e SET status = 'DONE'
       FROM invoices i JOIN shops s ON s.id = i.shop_id
      WHERE e.id = $1 AND e.invoice_id = i.id AND s.distributor_id = $2 AND e.status = 'OPEN'
      RETURNING e.id`,
    [escalationId, distributorId]
  );
  if (closed.rowCount) return { id: escalationId, status: "DONE", alreadyResolved: false };
  const existing = await pool.query(
    `SELECT e.status FROM escalations e
       JOIN invoices i ON i.id = e.invoice_id JOIN shops s ON s.id = i.shop_id
      WHERE e.id = $1 AND s.distributor_id = $2`,
    [escalationId, distributorId]
  );
  if (!existing.rowCount) return null;
  return { id: escalationId, status: "DONE", alreadyResolved: true };
}
