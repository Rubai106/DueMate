import { getUserByUsername } from "./db.ts";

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
