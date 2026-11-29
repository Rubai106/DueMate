import { NextResponse } from "next/server";
import {
  createUser,
  getUserByUsername,
  listUsers,
  toPublicUser,
} from "@/lib/db";
import { hashPassword, requireAdmin } from "@/lib/auth";

export const runtime = "nodejs";

// Admin-only staff accounts. New users start with password_changed_at
// NULL, so they must change their password at /login before any staff
// route answers. Responses never include a password hash.
export async function GET(req: Request) {
  const admin = requireAdmin(req);
  if (admin) return admin;
  return NextResponse.json({ users: listUsers().map(toPublicUser) });
}

const USERNAME_RE = /^[A-Za-z0-9_.-]{1,64}$/;

export async function POST(req: Request) {
  const admin = requireAdmin(req);
  if (admin) return admin;
  const body = await req.json().catch(() => null);
  const username = String(body?.username ?? "").trim();
  const password = String(body?.password ?? "");
  const role = String(body?.role ?? "staff");
  if (!USERNAME_RE.test(username)) {
    return NextResponse.json(
      { error: "username is required (letters, digits, _ . - only)" },
      { status: 400 }
    );
  }
  if (password.length < 8) {
    return NextResponse.json(
      { error: "password must be at least 8 characters" },
      { status: 400 }
    );
  }
  if (role !== "admin" && role !== "staff") {
    return NextResponse.json(
      { error: "role must be 'admin' or 'staff'" },
      { status: 400 }
    );
  }
  if (getUserByUsername(username)) {
    return NextResponse.json(
      { error: "username already exists" },
      { status: 409 }
    );
  }
  const id = createUser(username, hashPassword(password), role);
  const created = listUsers().find((u) => u.id === id);
  return NextResponse.json(
    { user: created ? toPublicUser(created) : { id, username, role, active: true, passwordChanged: false } },
    { status: 201 }
  );
}
