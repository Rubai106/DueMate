import { NextResponse } from "next/server";
import { getWorkspace, setWorkspaceStatus } from "@/lib/db";
import { requirePlatformAdminUser } from "@/lib/auth";
import { requireCsrf } from "@/lib/csrf";
import { workspaceStatus } from "@/lib/workspace";

export const runtime = "nodejs";

// Platform workspace actions (v0.21.0) — PLATFORM ADMIN ONLY.
// POST { action: "approve" | "suspend" | "unsuspend" }.
//   approve   — trial → approved: limits lifted, AI calling and
//               bKash payment links unlocked.
//   suspend   — sign-in blocked and live sessions deleted
//               (setWorkspaceStatus does both in one transaction).
//   unsuspend — back to approved if it was approved before, else
//               back to trial (the approval gate still applies).
// The platform admin cannot suspend their own workspace — that
// would lock the only account that can undo it.
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const session = await requirePlatformAdminUser(req);
  if (session instanceof Response) return session;
  const csrf = requireCsrf(req);
  if (csrf) return csrf;
  const { id } = await params;
  const workspaceId = Number(id);
  if (!workspaceId) {
    return NextResponse.json({ error: "workspace id is required" }, { status: 400 });
  }
  const body = await req.json().catch(() => null);
  const action = String(body?.action ?? "");
  if (action !== "approve" && action !== "suspend" && action !== "unsuspend") {
    return NextResponse.json(
      { error: "action must be 'approve', 'suspend' or 'unsuspend'" },
      { status: 400 }
    );
  }
  const workspace = await getWorkspace(workspaceId);
  if (!workspace) {
    return NextResponse.json({ error: "workspace not found" }, { status: 404 });
  }
  if (action === "suspend" && workspaceId === session.distributorId) {
    return NextResponse.json(
      { error: "you cannot suspend your own workspace" },
      { status: 400 }
    );
  }
  const next =
    action === "approve"
      ? "approved"
      : action === "suspend"
        ? "suspended"
        : workspace.approved_at
          ? "approved"
          : "trial";
  await setWorkspaceStatus(workspaceId, next);
  const updated = await getWorkspace(workspaceId);
  return NextResponse.json({
    id: workspaceId,
    name: workspace.name,
    status: workspaceStatus(updated),
  });
}
