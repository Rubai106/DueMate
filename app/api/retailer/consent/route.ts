import { NextResponse } from "next/server";
import { setPermission, permissionForShop, CONSENT_VERSION } from "@/lib/db";
import { requireRetailer } from "@/lib/retailer-links";
import { requireCsrf } from "@/lib/csrf";

export const runtime = "nodejs";

// Retailer call consent (v0.19.0, item A1 — strict consent): the
// retailer grants permission for DueMate to call them about their
// bills, on their OWN link page. Identity is the retailer session
// opened by a signed one-time link — the session's shop is the only
// shop this can grant for. No phone number is accepted, in the body
// or anywhere else: a phone number is not a credential.
//
// The grant is recorded with a consent version + timestamp
// (channel 'retailer-link'), which is what the call gate
// (lib/call.ts canPhoneCall) requires before any call. A staff
// toggle cannot record this: only the retailer, through this route,
// a call, or an in-person grant, can. Granting here never means
// agreeing to pay — it only allows the calls; the page says so.
export async function POST(req: Request) {
  const retailer = await requireRetailer(req);
  if (retailer instanceof Response) return retailer;
  const csrf = requireCsrf(req);
  if (csrf) return csrf;
  const body=await req.json().catch(()=>null);
  // v0.23.5: fail closed — a malformed body must never read as a grant.
  if (!body || typeof body.allowed !== "boolean") {
    return NextResponse.json({ error: "allowed (boolean) is required" }, { status: 400 });
  }
  const allowed=body.allowed;
  await setPermission(retailer.shopId, allowed, {
    capturedBy: "retailer",
    channel: "retailer-link",
  });
  const record = await permissionForShop(retailer.shopId);
  return NextResponse.json({
    ok: true, allowed,
    consentVersion: record?.consent_version ?? CONSENT_VERSION,
    consentGrantedAt: record?.consent_granted_at ?? null,
  });
}
