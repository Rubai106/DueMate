import { positiveInt } from "@/lib/api-helpers";
import { NextResponse } from "next/server";
import { listShops, setPermissionByStaff } from "@/lib/db";
import { requireStaffUser } from "@/lib/auth";
import { requireCsrf } from "@/lib/csrf";
import { bookkeepingGate } from "@/lib/workspace";

export const runtime = "nodejs";

// Contact permission, per shop. OFF means DueMate never calls that shop —
// the call UI blocks. Staff-only: toggling a shop's call permission is
// an authorised-staff action, and it is recorded as exactly that — a
// STAFF-RECORDED grant, not verified retailer consent. Only a record
// whose channel shows the retailer themself granted it (e.g.
// 'retailer-phone', 'retailer-in-person') counts as retailer consent;
// a staff toggle never is. The grant records WHO did it, WHEN, through
// WHAT CHANNEL and for WHAT SCOPE (captured_by / captured_at / channel
// / scope on the row, v0.11.0 Phase 2 item 2d + v0.11.16 review P1
// item 5): the signed-in staff username from the session — never a
// client-supplied name. A revocation records withdrawn_at, so the
// history says when consent was withdrawn too. DEFAULT-DENY: a shop
// with no permission record is NOT callable; staff must grant it
// explicitly here.
// v0.28.0 (AUTH-1): a retailer's own opt-out outranks this switch — see
// setPermissionByStaff. ON answers 409, OFF changes nothing; only the owner
// may record a re-consent, and its evidence is kept (AUTH-5).
export async function POST(req: Request) {
  const session = await requireStaffUser(req);
  if (session instanceof Response) return session;
  const csrf = requireCsrf(req);
  if (csrf) return csrf;
  const body = await req.json().catch(() => null);
  const shopId = positiveInt(body?.shopId) ?? 0;
  const allowed = body?.allowed;
  if (!shopId || typeof allowed !== "boolean") {
    return NextResponse.json({ error: "Choose the shop and whether calls are allowed." }, { status: 400 });
  }
  // v0.11.16, tenant isolation (review P0): a distributor's staff may
  // only touch their own distributor's shops — another distributor's
  // shop answers 404, the same as a missing shop.
  if (!(await listShops(session.distributorId)).some((s) => s.id === shopId)) {
    return NextResponse.json({ error: "shop not found" }, { status: 404 });
  }
  // Staff-attested retailer consent: the retailer agreed in person or on
  // a call they started, and staff record that fact with evidence. This
  // is the actionable unblock besides the retailer-link grant. It is
  // labelled attested, never verified retailer consent.
  const attested = body?.attestedChannel;
  if (attested !== undefined) {
    if (!allowed || (attested !== "retailer-phone" && attested !== "retailer-in-person")) {
      return NextResponse.json({ error: "Attested consent needs allowed=true and channel retailer-phone or retailer-in-person." }, { status: 400 });
    }
    const evidence = typeof body?.evidence === "string" ? body.evidence.trim() : "";
    if (evidence.length < 8 || evidence.length > 500) {
      return NextResponse.json({ error: "Record how the retailer agreed (8-500 characters)." }, { status: 400 });
    }
    const gate = await bookkeepingGate(session.distributorId);
    if (!gate.ok) return NextResponse.json({ error: gate.error }, { status: gate.status });
    const r = await setPermissionByStaff({ shopId, allowed: true, capturedBy: session.username, isOwner: session.role === "admin", attested: { channel: attested, evidence } });
    if (!r.ok) return NextResponse.json({ error: r.error }, { status: r.status });
    return NextResponse.json({ shopId, allowed: true, capturedBy: session.username, channel: attested, scope: "ai-calls", attested: true });
  }
  const r = await setPermissionByStaff({ shopId, allowed, capturedBy: session.username, isOwner: session.role === "admin" });
  if (!r.ok) return NextResponse.json({ error: r.error }, { status: r.status });
  return NextResponse.json({ shopId, allowed, capturedBy: session.username, channel: r.channel, scope: "ai-calls", ...(r.unchanged ? { unchanged: true } : {}) });
}
