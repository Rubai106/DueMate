import { NextResponse } from "next/server";
import { getAdjustmentPolicy, setAdjustmentPolicy } from "@/lib/db";
import { requireAdminUser, requireStaffUser } from "@/lib/auth";
import { requireCsrf } from "@/lib/csrf";
import { bookkeepingGate } from "@/lib/workspace";

export const runtime = "nodejs";

// v0.22.0 — who approves credit notes in this workspace (owner only).
export async function GET(req: Request) {
  const session = await requireStaffUser(req);
  if (session instanceof Response) return session;
  return NextResponse.json(await getAdjustmentPolicy(session.distributorId));
}

export async function POST(req: Request) {
  const session = await requireAdminUser(req);
  if (session instanceof Response) return session;
  const csrf = requireCsrf(req);
  if (csrf) return csrf;
  const bkGate = await bookkeepingGate(session.distributorId);
  if (!bkGate.ok) return NextResponse.json({ error: bkGate.error }, { status: bkGate.status });
  const body = await req.json().catch(() => null);
  const policy = body?.adjustmentApproval;
  if (policy !== "owner_only" && policy !== "owner_or_accountant") {
    return NextResponse.json({ error: "adjustmentApproval must be owner_only or owner_or_accountant" }, { status: 400 });
  }
  await setAdjustmentPolicy(session.distributorId, policy, body?.ownerSelfApproval !== false);
  return NextResponse.json(await getAdjustmentPolicy(session.distributorId));
}
