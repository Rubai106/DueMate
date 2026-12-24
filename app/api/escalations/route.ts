import { positiveInt } from "@/lib/api-helpers";
import { NextResponse } from "next/server";
import { tenantInvoice } from "@/lib/db";
import { resolveAssignee, escalationNotify, openHumanReview } from "@/lib/escalations";
import { requireStaffUser } from "@/lib/auth";
import { requireCsrf } from "@/lib/csrf";
import { recordContactEvent } from "@/lib/intelligence-db";

export const runtime = "nodejs";

// Hand a case to a human. The summary is one line; a person takes it from
// the staff list, not the AI. Staff-only: escalation is an authorised-staff action.
//
// v0.11.8, gap 3: an escalation now has an ASSIGNEE — a staff username
// passed as `assignee` ('' or omitted = unassigned, visible to all
// staff). The assignee must name an ACTIVE staff/admin account, or the
// request is 400: handing a case to someone who cannot open it would
// lose it. The notify payload (lib/escalations.ts) names the dashboard
// channel: the assignee sees the case in their "Assigned to you" list.

// v0.11.16, tenant isolation (review P0): the invoice must belong
// to the caller's distributor (404 otherwise), and the assignee must
// name an active account in that same distributor.
export async function POST(req: Request) {
  const session = await requireStaffUser(req);
  if (session instanceof Response) return session;
  const csrf = requireCsrf(req);
  if (csrf) return csrf;
  const body = await req.json().catch(() => null);
  const invoiceId = positiveInt(body?.invoiceId) ?? 0;
  const summary = String(body?.summary ?? "").trim();
  if (!invoiceId || !summary) {
    return NextResponse.json({ error: "Choose the invoice and write a one-line summary." }, { status: 400 });
  }
  if (summary.length > 300) {
    return NextResponse.json({ error: "Keep the summary to 300 characters." }, { status: 400 });
  }
  const target = await tenantInvoice(invoiceId, session.distributorId);
  if (!target) {
    return NextResponse.json({ error: "invoice not found" }, { status: 404 });
  }
  const resolved = await resolveAssignee(body?.assignee, session.distributorId);
  if ("error" in resolved) {
    return NextResponse.json({ error: resolved.error }, { status: 400 });
  }
  const opened = await openHumanReview(invoiceId, summary, resolved.assignee);
  if (!opened.ok) {
    return NextResponse.json(
      { error: opened.withPerson ? "This bill is already with a person for human review." : `This bill is ${opened.status.toLowerCase().replaceAll("_", " ")} — it cannot be escalated again.` },
      { status: 409 }
    );
  }
  const { id } = opened;
  // Human-help routing is the policy's own escape hatch: recorded,
  // never blocked. Later initiations see the open escalation hold.
  try {
    await recordContactEvent(session.distributorId, target.shop_id, invoiceId,
      "human_help", `staff:${session.username}`, "blocked", "Routed to human review");
  } catch { /* audit best-effort */ }
  return NextResponse.json(
    { id, invoiceId, assignee: resolved.assignee, message: "With human review now.", notify: escalationNotify(resolved.assignee) },
    { status: 201 }
  );
}
