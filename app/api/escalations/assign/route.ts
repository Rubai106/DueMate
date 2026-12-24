import { positiveInt } from "@/lib/api-helpers";
import { NextResponse } from "next/server";
import { listEscalations, assignEscalation } from "@/lib/db";
import { requireStaffUser } from "@/lib/auth";
import { resolveAssignee, escalationNotify } from "@/lib/escalations";
import { requireCsrf } from "@/lib/csrf";

export const runtime = "nodejs";

// Hand an existing escalation to a different staff member — or clear
// it back to unassigned with assignee "". Same assignee rule as
// creation (v0.11.8, gap 3): the name must belong to an ACTIVE
// staff/admin account. The notification is the same dashboard channel:
// the new assignee sees the case in their "Assigned to you" list.
//
// v0.11.16, tenant isolation (review P0): the escalation must belong
// to the caller's distributor, and the assignee must name an active
// account in that same distributor. Another distributor's escalation
// answers 404, the same as a missing one.
export async function POST(req: Request) {
  const session = await requireStaffUser(req);
  if (session instanceof Response) return session;
  const csrf = requireCsrf(req);
  if (csrf) return csrf;
  const body = await req.json().catch(() => null);
  const escalationId = positiveInt(body?.escalationId) ?? 0;
  if (!escalationId) {
    return NextResponse.json({ error: "escalationId is required" }, { status: 400 });
  }
  const escalation = (await listEscalations(session.distributorId)).find((e) => e.id === escalationId);
  if (!escalation) {
    return NextResponse.json({ error: "escalation not found" }, { status: 404 });
  }
  if (escalation.status !== "OPEN") {
    return NextResponse.json({ error: "This human-review case is already closed." }, { status: 409 });
  }
  const resolved = await resolveAssignee(body?.assignee, session.distributorId);
  if ("error" in resolved) {
    return NextResponse.json({ error: resolved.error }, { status: 400 });
  }
  await assignEscalation(escalationId, resolved.assignee);
  return NextResponse.json({
    id: escalationId,
    assignee: resolved.assignee,
    message: resolved.assignee
      ? `Escalation assigned to ${resolved.assignee}.`
      : "Escalation unassigned — visible to all staff.",
    notify: escalationNotify(resolved.assignee),
  });
}
