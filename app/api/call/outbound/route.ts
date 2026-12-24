import { positiveInt } from "@/lib/api-helpers";
import { NextResponse } from "next/server";
import { requireStaffUser } from "@/lib/auth";
import { requestPhoneCall } from "@/lib/phone";
import { requireCsrf } from "@/lib/csrf";

export const runtime = "nodejs";

// Place a real phone call to a retail shop about an unpaid invoice.
// Staff-only. The work lives in lib/phone.ts (unit-testable); this route
// only checks the staff session and translates the result to HTTP. The gates
// run in order and Twilio is only ever reached after all of them pass:
// the invoice must be OPEN with no dispute and the shop must allow calls
// (403 before any Twilio call), inside call hours, and Twilio configured
// (otherwise a clean 503, never a crash and never a pretend call).
// Body: { invoiceId, mode? } — mode "media-stream" places a live-duplex
// call through the Media Streams bridge (Twilio gets a <Stream> instead
// of the Gather loop); anything else is the Gather loop, unchanged.
//
// v0.11.16, tenant isolation (review P0): the invoice's shop must
// belong to the caller's distributor — the tenant check runs inside
// requestPhoneCall (lib/phone.ts) before any gate or Twilio call, so
// another distributor's retailer is never phoned from here.
export async function POST(req: Request) {
  const session = await requireStaffUser(req);
  if (session instanceof Response) return session;
  const csrf = requireCsrf(req);
  if (csrf) return csrf;
  const body = await req.json().catch(() => null);
  const result = await requestPhoneCall(positiveInt(body?.invoiceId) ?? 0, req, body?.mode, "manual", session.distributorId, { actor: `staff:${session.username}` });
  return NextResponse.json(result.body, { status: result.status });
}
