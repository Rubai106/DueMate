import { NextResponse } from "next/server";
import { twilioConfigured } from "@/lib/twilio";
import { bkashConfigured, bkashSandbox, bkashBaseUrl } from "@/lib/bkash";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// Provider health (v0.11.16, review item 9) — GET /api/health.
//
// A stage check for demo day and deploys: per provider, whether its
// credentials are configured and whether its endpoint is reachable.
// PUBLIC by design (like any health endpoint a load balancer or a
// deploy check hits) — and the response carries NO secret, key, token
// or credential value, only booleans, the bKash sandbox/live mode and
// a timestamp. Never add a credential value here, even redacted
// halfway: the shape is booleans only on purpose.
//
// "Reachable" is a plain unauthenticated GET with a 3 s timeout: ANY
// HTTP response — even a 401 or 404 — proves DNS, TLS and HTTP to the
// provider work. No credential is sent with the probe, so an
// unconfigured provider can still report reachable:true (the network
// is fine, the key is what's missing) and a configured one can report
// reachable:false (the key is set, the provider is not answering).
// `status` is "ok" when every CONFIGURED provider is reachable;
// "degraded" when any configured provider is not. An unconfigured
// provider is reported, not treated as a failure — the app runs in
// demo mode without providers by design.
//
// AppLink is deliberately absent: this app does not use it (it is
// the DealCraft integration, not DueMate's).
const PROBE_TIMEOUT_MS = 3000;

async function probe(url: string): Promise<boolean> {
  try {
    await fetch(url, { method: "GET", signal: AbortSignal.timeout(PROBE_TIMEOUT_MS), redirect: "manual" });
    return true;
  } catch {
    return false;
  }
}

export async function GET() {
  const [groqReachable, twilioReachable, bkashReachable] = await Promise.all([
    probe("https://api.groq.com/openai/v1/models"),
    probe("https://api.twilio.com/"),
    probe(bkashBaseUrl()),
  ]);
  const groqConfigured = Boolean(process.env.GROQ_API_KEY);
  const twilioIsConfigured = twilioConfigured();
  const bkashIsConfigured = bkashConfigured();
  const providers = {
    groq: { configured: groqConfigured, reachable: groqReachable },
    twilio: { configured: twilioIsConfigured, reachable: twilioReachable },
    bkash: {
      configured: bkashIsConfigured,
      reachable: bkashReachable,
      mode: bkashSandbox() ? "sandbox" : "live",
    },
  };
  const configuredUnreachable = (
    [
      [groqConfigured, groqReachable],
      [twilioIsConfigured, twilioReachable],
      [bkashIsConfigured, bkashReachable],
    ] as const
  ).some(([configured, reachable]) => configured && !reachable);
  return NextResponse.json({
    status: configuredUnreachable ? "degraded" : "ok",
    checkedAt: new Date().toISOString(),
    providers,
  });
}
