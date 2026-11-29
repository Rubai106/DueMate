import { NextResponse } from "next/server";
import {
  getUserById,
  setUserActive,
  deleteSessionsForUser,
  toPublicUser,
} from "@/lib/db";
import { getSessionUser, requireAdmin } from "@/lib/auth";

export const runtime = "nodejs";

// Admin-only: enable or disable one staff account.
// PATCH /api/users/:id { active: boolean }. Disabling an account also
// deletes its sessions, so it is signed out everywhere at once. An
// admin cannot disable their own account.
export async function PATCH(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const admin = requireAdmin(req);
  if (admin) return admin;
  const { id } = await params;
  const userId = Number(id);
  if (!userId) {
    return NextResponse.json({ error: "user id is required" }, { status: 400 });
  }
  const user = getUserById(userId);
  if (!user) {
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
  const session = getSessionUser(req);
  if (!active && session?.id === userId) {
    return NextResponse.json(
      { error: "you cannot disable your own account" },
      { status: 400 }
    );
  }
  setUserActive(userId, active);
  if (!active) deleteSessionsForUser(userId);
  const updated = getUserById(userId);
  return NextResponse.json({ user: updated ? toPublicUser(updated) : null });
}
