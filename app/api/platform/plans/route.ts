import { NextResponse } from "next/server";
import { requirePlatformAdminUser } from "@/lib/auth";
import { requireCsrf } from "@/lib/csrf";
import {
  aiCostReport, createPlanVersion, listPlans, listRateCards,
  planPriceLabel, PlanAdminError,
} from "@/lib/plans";

export const runtime = "nodejs";

// Plan catalogue administration — PLATFORM ADMIN ONLY.
// GET: latest version of every plan (price may be unset), the
//   configured provider rate cards, and the platform-wide AI cost
//   completeness report.
// POST: create a new plan version { code, name, maxShops?,
//   maxInvoices?, maxStaff?, maxAiPerMonth?, features?, priceMinor?,
//   currency?, graceDays? }. Limits/price omitted or null mean
//   unlimited / pricing-not-set. There is no billing: creating or
//   assigning a plan never charges anyone.

function publicPlan(p: Awaited<ReturnType<typeof listPlans>>[number]) {
  return { ...p, priceLabel: planPriceLabel(p) };
}

export async function GET(req: Request) {
  const session = await requirePlatformAdminUser(req);
  if (session instanceof Response) return session;
  const [plans, rateCards, aiCost] = await Promise.all([
    listPlans(), listRateCards(), aiCostReport(),
  ]);
  return NextResponse.json({ plans: plans.map(publicPlan), rateCards, aiCost });
}

export async function POST(req: Request) {
  const session = await requirePlatformAdminUser(req);
  if (session instanceof Response) return session;
  const csrf = requireCsrf(req);
  if (csrf) return csrf;
  const body = await req.json().catch(() => null);
  try {
    const plan = await createPlanVersion({
      code: String(body?.code ?? ""),
      name: String(body?.name ?? ""),
      maxShops: body?.maxShops ?? null,
      maxInvoices: body?.maxInvoices ?? null,
      maxStaff: body?.maxStaff ?? null,
      maxAiPerMonth: body?.maxAiPerMonth ?? null,
      features: body?.features ?? undefined,
      priceMinor: body?.priceMinor ?? null,
      currency: body?.currency ?? undefined,
      graceDays: body?.graceDays ?? undefined,
      createdBy: `platform:${session.username}`,
    });
    return NextResponse.json(
      { plan: { ...plan, priceLabel: planPriceLabel(plan) } }, { status: 201 });
  } catch (e) {
    if (e instanceof PlanAdminError) {
      return NextResponse.json({ error: e.message }, { status: e.status });
    }
    throw e;
  }
}
