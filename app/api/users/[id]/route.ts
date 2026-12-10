import { NextResponse } from "next/server";
import { getUserById, setUserActive, deleteSessionsForUser, toPublicUser } from "@/lib/db";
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
  const userId = Number(id);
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
  if (!active && session.id === userId) {
    return NextResponse.json(
      { error: "you cannot disable your own account" },
      { status: 400 }
    );
  }
  await setUserActive(userId, active);
  if (!active) await deleteSessionsForUser(userId);
  const updated = await getUserById(userId);
  return NextResponse.json({ user: updated ? toPublicUser(updated) : null });
}
