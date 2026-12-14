import { NextResponse } from "next/server";
import { listWorkspacesForPlatform } from "@/lib/db";
import { requirePlatformAdminUser } from "@/lib/auth";
import { trialDaysLeft, workspaceStatus } from "@/lib/workspace";
import { effectivePlanSummaries } from "@/lib/plans";

export const runtime = "nodejs";

// Platform workspace list (v0.21.0) — PLATFORM ADMIN ONLY. A
// workspace owner is an admin of their own distributor and is
// refused here exactly like staff (requirePlatformAdminUser): the
// cross-tenant view never comes with a self-serve signup.
export async function GET(req: Request) {
  const session = await requirePlatformAdminUser(req);
  if (session instanceof Response) return session;
  const workspaces = await listWorkspacesForPlatform();
  const plans = await effectivePlanSummaries(workspaces.map((w) => w.id));
  return NextResponse.json({
    workspaces: workspaces.map((w) => ({
      plan: plans.get(w.id) ?? null,
      id: w.id,
      name: w.name,
      status: workspaceStatus(w),
      ownerName: w.owner_name ?? "",
      ownerMobile: w.owner_mobile ?? "",
      // v0.21.1: a number typed at signup is not proof of possession.
      ownerContactVerified: Boolean(w.owner_mobile_verified_at),
      createdAt: w.created_at,
      trialEndsAt: w.trial_ends_at,
      trialDaysLeft: trialDaysLeft(w),
      approvedAt: w.approved_at,
      suspendedAt: w.suspended_at,
      shops: Number(w.shop_count),
      invoices: Number(w.invoice_count),
      users: Number(w.user_count),
    })),
  });
}
