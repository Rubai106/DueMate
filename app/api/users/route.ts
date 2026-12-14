import { isRole } from "@/lib/roles";
import { NextResponse } from "next/server";
import {
  createUser,
  getUserByUsername,
  listUsers,
  toPublicUser,
} from "@/lib/db";
import { hashPassword, requireAdminUser } from "@/lib/auth";
import { requireCsrf } from "@/lib/csrf";
import { staffLimitGate } from "@/lib/workspace";

export const runtime = "nodejs";

// Admin-only staff accounts. New users start with password_changed_at
// NULL, so they must change their password at /login before any staff
// route answers. Responses never include a password hash.
//
// v0.11.16, tenant isolation (review P0): an admin lists and creates
// accounts in their OWN distributor only — another distributor's
// accounts are never listed, and a new account is created there.
// Usernames stay globally unique (sign-in is by username alone), so
// a name taken anywhere still answers 409; that reveals only that
// the name is taken, never whose account it is.
export async function GET(req: Request) {
  const session = await requireAdminUser(req);
  if (session instanceof Response) return session;
  return NextResponse.json({ users: (await listUsers(session.distributorId)).map(toPublicUser) });
}

const USERNAME_RE = /^[A-Za-z0-9_.-]{1,64}$/;

export async function POST(req: Request) {
  const session = await requireAdminUser(req);
  if (session instanceof Response) return session;
  const csrf = requireCsrf(req);
  if (csrf) return csrf;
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
  if (!isRole(role)) {
    return NextResponse.json(
      { error: "role must be admin (owner), accountant, staff or sr" },
      { status: 400 }
    );
  }
  const staffLimit = await staffLimitGate(session.distributorId);
  if (!staffLimit.ok) {
    return NextResponse.json({ error: staffLimit.error }, { status: staffLimit.status });
  }
  if (await getUserByUsername(username)) {
    return NextResponse.json(
      { error: "username already exists" },
      { status: 409 }
    );
  }
  const id = await createUser(username, hashPassword(password), role, session.distributorId);
  const created = (await listUsers(session.distributorId)).find((u) => u.id === id);
  return NextResponse.json(
    { user: created ? toPublicUser(created) : { id, username, role, active: true, passwordChanged: false } },
    { status: 201 }
  );
}
