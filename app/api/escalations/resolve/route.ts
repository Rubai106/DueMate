import { positiveInt } from "@/lib/api-helpers";
import { NextResponse } from "next/server";
import { requireStaffUser } from "@/lib/auth";
import { requireCsrf } from "@/lib/csrf";
import { resolveEscalation } from "@/lib/escalations";
import { statusLabel } from "@/lib/dispute-labels";

export const runtime = "nodejs";

// Close a human-review case once a person has handled it. Until now
// an escalation could be created and assigned but never resolved
// from the dashboard — the bill stayed paused for human review
// unless a dispute decision happened to close it. Staff-only,
// tenant-scoped (another distributor's case is 404), idempotent on
// an already-closed case.
export async function POST(req: Request) {
  const session = await requireStaffUser(req);
  if (session instanceof Response) return session;
  const csrf = requireCsrf(req);
  if (csrf) return csrf;
  const body = await req.json().catch(() => null);
  const escalationId = positiveInt(body?.escalationId) ?? 0;
  if (!Number.isSafeInteger(escalationId) || escalationId <= 0) {
    return NextResponse.json({ error: "escalationId is required" }, { status: 400 });
  }
  const resolved = await resolveEscalation(session.distributorId, escalationId, "staff:" + session.id);
  if (!resolved) {
    return NextResponse.json({ error: "escalation not found" }, { status: 404 });
  }
  // v0.28.0 (FIN-2): say what the bill's state really is. "No longer
  // paused" used to be returned while the bill stayed on hold.
  const paused = resolved.otherOpenCases > 0;
  const closed = resolved.alreadyResolved && !resolved.released
    ? "This human-review case was already closed."
    : "Human-review case closed.";
  const next = paused
    ? " This bill is still paused: another human-review case is open on it."
    : resolved.alreadyResolved && !resolved.released
      ? ""
      : ["OPEN", "SETTLED"].includes(resolved.invoiceStatus)
        ? " This bill is no longer paused for human review."
        : ` This bill is no longer paused for human review, but it is still on hold: ${statusLabel(resolved.invoiceStatus)}.`;
  return NextResponse.json({ ...resolved, message: closed + next });
}
