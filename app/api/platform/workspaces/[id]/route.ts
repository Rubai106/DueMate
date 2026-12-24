import { positiveInt } from "@/lib/api-helpers";
import { NextResponse } from "next/server";
import {
  decideWorkspace,
  getWorkspace,
  listWorkspaceEvents,
  WorkspaceDecisionError,
  type VerificationMethod,
  type WorkspaceAction,
} from "@/lib/db";
import { requirePlatformAdminUser } from "@/lib/auth";
import { requireCsrf } from "@/lib/csrf";
import { workspaceStatus } from "@/lib/workspace";

export const runtime = "nodejs";

// Platform workspace actions — PLATFORM ADMIN ONLY.
// POST { action, reason?, verification? }
//   approve        — trial/suspended → approved. Requires
//                    verification: { method: "phone_callback" | "in_person"
//                    | "trade_document", note } — the record of HOW the
//                    platform admin confirmed the owner controls the
//                    business and the number (there is no OTP).
//   suspend        — sign-in blocked and live sessions deleted.
//   unsuspend      — back to approved if it was ever approved, else trial.
//   release_mobile — never-approved, unverified workspaces only: the
//                    owner's sign-in name is moved aside so the genuine
//                    holder of the number can register; the workspace is
//                    suspended. Requires a reason.
// Every action is appended to workspace_status_events with the actor
// (v0.21.1, migration 0012). The platform admin cannot suspend or
// release their own workspace — that would lock the only account that
// can undo it.
// GET returns the workspace's decision history.

const ACTIONS: WorkspaceAction[] = ["approve", "suspend", "unsuspend", "release_mobile"];
const METHODS: VerificationMethod[] = ["phone_callback", "in_person", "trade_document"];

export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const session = await requirePlatformAdminUser(req);
  if (session instanceof Response) return session;
  const workspaceId = positiveInt((await params).id) ?? 0;
  if (!Number.isInteger(workspaceId) || workspaceId <= 0) {
    return NextResponse.json({ error: "workspace id is required" }, { status: 400 });
  }
  if (!(await getWorkspace(workspaceId))) {
    return NextResponse.json({ error: "workspace not found" }, { status: 404 });
  }
  return NextResponse.json({ events: await listWorkspaceEvents(workspaceId) });
}

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const session = await requirePlatformAdminUser(req);
  if (session instanceof Response) return session;
  const csrf = requireCsrf(req);
  if (csrf) return csrf;
  const { id } = await params;
  const workspaceId = positiveInt(id) ?? 0;
  if (!Number.isInteger(workspaceId) || workspaceId <= 0) {
    return NextResponse.json({ error: "workspace id is required" }, { status: 400 });
  }
  const body = await req.json().catch(() => null);
  const action = String(body?.action ?? "") as WorkspaceAction;
  if (!ACTIONS.includes(action)) {
    return NextResponse.json(
      { error: "action must be 'approve', 'suspend', 'unsuspend' or 'release_mobile'" },
      { status: 400 }
    );
  }
  const reason = String(body?.reason ?? "").trim().slice(0, 500);
  let verification: { method: VerificationMethod; note: string } | null = null;
  if (action === "approve") {
    const method = String(body?.verification?.method ?? "") as VerificationMethod;
    const note = String(body?.verification?.note ?? "").trim();
    if (!METHODS.includes(method) || note.length < 5 || note.length > 500) {
      return NextResponse.json(
        {
          error:
            "approval needs a verification record: choose how you confirmed the owner " +
            "(phone call-back, in person, trade document) and add a short note (5–500 characters)",
        },
        { status: 400 }
      );
    }
    verification = { method, note };
  }
  if (action === "release_mobile" && reason.length < 5) {
    return NextResponse.json(
      { error: "releasing a number needs a reason (who contested it and how you checked)" },
      { status: 400 }
    );
  }
  if ((action === "suspend" || action === "release_mobile") && workspaceId === session.distributorId) {
    return NextResponse.json({ error: "you cannot suspend your own workspace" }, { status: 400 });
  }
  const workspace = await getWorkspace(workspaceId);
  if (!workspace) {
    return NextResponse.json({ error: "workspace not found" }, { status: 404 });
  }
  try {
    await decideWorkspace({
      distributorId: workspaceId,
      actorUserId: session.id,
      action,
      reason: reason || (verification ? `verified by ${verification.method}` : ""),
      verification,
    });
  } catch (e) {
    if (e instanceof WorkspaceDecisionError) {
      return NextResponse.json({ error: e.message }, { status: e.status });
    }
    throw e;
  }
  const updated = await getWorkspace(workspaceId);
  return NextResponse.json({
    id: workspaceId,
    name: workspace.name,
    status: workspaceStatus(updated),
    ownerContactVerified: Boolean(updated?.owner_mobile_verified_at),
  });
}
