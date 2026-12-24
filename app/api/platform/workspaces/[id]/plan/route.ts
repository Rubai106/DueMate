import { positiveInt, optionalId } from "@/lib/api-helpers";
import { NextResponse } from "next/server";
import { getWorkspace } from "@/lib/db";
import { requirePlatformAdminUser } from "@/lib/auth";
import { requireCsrf } from "@/lib/csrf";
import {
  aiCostReport, assignPlan, effectivePlan, planAssignmentHistory,
  planPriceLabel, PlanAdminError, type EffectivePlan,
} from "@/lib/plans";
import { workspaceUsage } from "@/lib/intelligence-db";

export const runtime = "nodejs";

// Per-workspace plan assignment — PLATFORM ADMIN ONLY.
// GET: effective plan (assigned or status-derived), assignment
//   history, measured usage, and this workspace's AI cost report.
// POST { planId | planCode, reason? }: assign that plan version.
//   Audited in plan_assignment_audit. Assignment changes
//   entitlements only — no billing, no charge — and never unlocks
//   AI calling/bKash for an unapproved trial or overrides
//   suspension (lib/workspace.ts gates).

function publicEffective(ep: EffectivePlan) {
  return {
    plan: { ...ep.plan, priceLabel: planPriceLabel(ep.plan) },
    source: ep.source,
    status: ep.status,
    trialEndsAt: ep.trialEndsAt,
    assignedAt: ep.assignedAt,
    assignedBy: ep.assignedBy,
  };
}

async function workspaceIdOf(params: Promise<{ id: string }>): Promise<number | null> {
  const id = positiveInt((await params).id) ?? 0;
  return Number.isInteger(id) && id > 0 ? id : null;
}

export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const session = await requirePlatformAdminUser(req);
  if (session instanceof Response) return session;
  const workspaceId = await workspaceIdOf(params);
  if (!workspaceId) return NextResponse.json({ error: "workspace id is required" }, { status: 400 });
  if (!(await getWorkspace(workspaceId))) {
    return NextResponse.json({ error: "workspace not found" }, { status: 404 });
  }
  const [ep, history, usage, aiCost] = await Promise.all([
    effectivePlan(workspaceId),
    planAssignmentHistory(workspaceId),
    workspaceUsage(workspaceId),
    aiCostReport({ distributorId: workspaceId }),
  ]);
  return NextResponse.json({ ...publicEffective(ep), history, usage, aiCost });
}

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const session = await requirePlatformAdminUser(req);
  if (session instanceof Response) return session;
  const csrf = requireCsrf(req);
  if (csrf) return csrf;
  const workspaceId = await workspaceIdOf(params);
  if (!workspaceId) return NextResponse.json({ error: "workspace id is required" }, { status: 400 });
  const body = await req.json().catch(() => null);
  try {
    const ep = await assignPlan({
      distributorId: workspaceId,
      planId: optionalId(body?.planId) ?? undefined,
      planCode: body?.planCode ? String(body.planCode) : undefined,
      actor: `platform:${session.username}`,
      reason: String(body?.reason ?? ""),
    });
    return NextResponse.json(publicEffective(ep));
  } catch (e) {
    if (e instanceof PlanAdminError) {
      return NextResponse.json({ error: e.message }, { status: e.status });
    }
    throw e;
  }
}
