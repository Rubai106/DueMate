import { NextResponse } from "next/server";
import { requireAdminUser } from "@/lib/auth";
import { requireCsrf } from "@/lib/csrf";
import { listWebhookEndpoints, registerWebhookEndpoint } from "@/lib/partner";

export const runtime = "nodejs";

// Partner webhook endpoints (v0.23.1): OWNER-authenticated management.
// Registering an endpoint is a workspace-owner (admin) action behind
// the staff session + CSRF — a partner key can never register, list,
// or alter endpoints, and deliveries are outbound notifications only
// (nothing here can write the ledger). The signing secret is returned
// exactly once, in the POST response.
export async function GET(req: Request) {
  const session = await requireAdminUser(req);
  if (session instanceof Response) return session;
  const endpoints = await listWebhookEndpoints(session.distributorId);
  return NextResponse.json({ data: endpoints });
}

export async function POST(req: Request) {
  const session = await requireAdminUser(req);
  if (session instanceof Response) return session;
  const csrf = requireCsrf(req);
  if (csrf) return csrf;
  const body = await req.json().catch(() => null);
  const url = String(body?.url ?? "");
  const events = Array.isArray(body?.events) ? body.events.map(String) : undefined;
  try {
    const ep = await registerWebhookEndpoint({
      distributorId: session.distributorId,
      url,
      events,
      createdBy: `owner:${session.username}`,
    });
    return NextResponse.json(
      { id: ep.id, url: ep.url, events: ep.events, secret: ep.secret, secretShownOnce: true },
      { status: 201 }
    );
  } catch (e) {
    const message = e instanceof Error ? e.message : "could not register webhook endpoint";
    // Missing server encryption key is a deployment problem (503),
    // a bad URL/event is the caller's (400). Neither stores anything.
    const status = message.includes("DUEMATE_PARTNER_SECRET_KEY") ? 503 : 400;
    return NextResponse.json({ error: message }, { status });
  }
}
