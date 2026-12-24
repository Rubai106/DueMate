import { positiveInt } from "@/lib/api-helpers";
import { NextResponse } from "next/server";
import { getUserById, setUserActive, disableUserIfNotSoleAdmin, deleteSessionsForUser, toPublicUser, getWorkspace } from "@/lib/db";
import { requireAdminUser } from "@/lib/auth";
import { requireCsrf } from "@/lib/csrf";

export const runtime = "nodejs";

// Admin-only: enable or disable one staff account.
// PATCH /api/users/:id { active: boolean }. Disabling an account also
// deletes its sessions, so it is signed out everywhere at once. An
// admin cannot disable their own account.
//
// v0.11.16, tenant isolation (review P0): the target account must
// belong to the admin's own distributor — another distributor's
// account answers 404, the same as a missing one, so it can neither
// be read nor disabled from here.
export async function PATCH(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const session = await requireAdminUser(req);
  if (session instanceof Response) return session;
  const csrf = requireCsrf(req);
  if (csrf) return csrf;
  const { id } = await params;
  const userId = positiveInt(id) ?? 0;
  if (!userId) {
    return NextResponse.json({ error: "user id is required" }, { status: 400 });
  }
  const user = await getUserById(userId);
  if (!user || (user.distributor_id ?? 1) !== session.distributorId) {
    return NextResponse.json({ error: "user not found" }, { status: 404 });
  }
  const body = await req.json().catch(() => null);
  const active = body?.active;
  if (typeof active !== "boolean") {
    return NextResponse.json(
      { error: "active (boolean) is required" },
      { status: 400 }
    );
  }
  // v0.23.5: a platform admin account can only be disabled by another
  // platform admin — a co-admin of the workspace must not lock the
  // platform operator out.
  if (!active && user.is_platform_admin === 1 && session.isPlatformAdmin !== true) {
    return NextResponse.json(
      { error: "a platform admin account can only be disabled by a platform admin" },
      { status: 403 }
    );
  }
  // v0.21.2 (final audit B12): the workspace owner (the account created
  // at signup) cannot be disabled by another admin of the workspace — an
  // invited admin could otherwise lock the owner out of their own business.
  if (!active && session.id !== userId) {
    const ws = await getWorkspace(session.distributorId);
    if (ws?.owner_mobile && user.username === ws.owner_mobile) {
      return NextResponse.json(
        { error: "the workspace owner's account cannot be disabled by another admin" },
        { status: 403 }
      );
    }
  }
  if (!active && session.id === userId) {
    return NextResponse.json(
      { error: "you cannot disable your own account" },
      { status: 400 }
    );
  }
  // The workspace must always keep an active admin: disabling the
  // only one (whoever asks) would leave nobody able to manage
  // accounts, verify cash or change settings. Checked atomically in
  // disableUserIfNotSoleAdmin so concurrent disables cannot race
  // past it. Add another admin first, then disable this one.
  if (!active) {
    const disabled = await disableUserIfNotSoleAdmin(userId, session.distributorId);
    if (!disabled) {
      return NextResponse.json(
        { error: "This is the only active admin — add another admin before disabling this account, or nobody could manage the workspace." },
        { status: 409 }
      );
    }
  } else {
    await setUserActive(userId, active);
  }
  if (!active) await deleteSessionsForUser(userId);
  const updated = await getUserById(userId);
  return NextResponse.json({ user: updated ? toPublicUser(updated) : null });
}
