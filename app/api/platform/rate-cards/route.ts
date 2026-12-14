import { NextResponse } from "next/server";
import { requirePlatformAdminUser } from "@/lib/auth";
import { requireCsrf } from "@/lib/csrf";
import { createRateCard, listRateCards, PlanAdminError } from "@/lib/plans";

export const runtime = "nodejs";

// Provider rate cards — PLATFORM ADMIN ONLY. Configuring a card is
// how AI cost reporting becomes complete: usage recorded from then
// on is priced from it (earlier events stay unpriced, honestly).
// Rates are operator-entered from the provider's published pricing
// (`source` records where from); the app never invents a rate.

export async function GET(req: Request) {
  const session = await requirePlatformAdminUser(req);
  if (session instanceof Response) return session;
  return NextResponse.json({ rateCards: await listRateCards() });
}

export async function POST(req: Request) {
  const session = await requirePlatformAdminUser(req);
  if (session instanceof Response) return session;
  const csrf = requireCsrf(req);
  if (csrf) return csrf;
  const body = await req.json().catch(() => null);
  try {
    const rateCard = await createRateCard({
      provider: String(body?.provider ?? ""),
      model: String(body?.model ?? ""),
      currency: body?.currency ?? undefined,
      source: String(body?.source ?? ""),
      inputPerMillionMinor: body?.inputPerMillionMinor ?? null,
      outputPerMillionMinor: body?.outputPerMillionMinor ?? null,
      audioPerHourMinor: body?.audioPerHourMinor ?? null,
      createdBy: `platform:${session.username}`,
    });
    return NextResponse.json({ rateCard }, { status: 201 });
  } catch (e) {
    if (e instanceof PlanAdminError) {
      return NextResponse.json({ error: e.message }, { status: e.status });
    }
    throw e;
  }
}
