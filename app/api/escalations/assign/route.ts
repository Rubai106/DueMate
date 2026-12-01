import { NextResponse } from "next/server";
import { getEscalationById, assignEscalation } from "@/lib/db";
import { requireStaff } from "@/lib/auth";
import { resolveAssignee, escalationNotify } from "@/lib/escalations";

export const runtime = "nodejs";

// Hand an existing escalation to a different staff member — or clear
// it back to unassigned with assignee "". Same assignee rule as
// creation (v0.11.8, gap 3): the name must belong to an ACTIVE
// staff/admin account. The notification is the same dashboard channel:
// the new assignee sees the case in their "Assigned to you" list.
export async function POST(req: Request) {
  const staff = requireStaff(req);
  if (staff) return staff;
  const body = await req.json().catch(() => null);
  const escalationId = Number(body?.escalationId);
  if (!escalationId) {
    return NextResponse.json({ error: "escalationId is required" }, { status: 400 });
  }
  const escalation = getEscalationById(escalationId);
  if (!escalation) {
    return NextResponse.json({ error: "escalation not found" }, { status: 404 });
  }
  const resolved = resolveAssignee(body?.assignee);
  if ("error" in resolved) {
    return NextResponse.json({ error: resolved.error }, { status: 400 });
  }
  assignEscalation(escalationId, resolved.assignee);
  return NextResponse.json({
    id: escalationId,
    assignee: resolved.assignee,
    message: resolved.assignee
      ? `Escalation assigned to ${resolved.assignee}.`
      : "Escalation unassigned — visible to all staff.",
    notify: escalationNotify(resolved.assignee),
  });
}
