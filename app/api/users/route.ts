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
import { withPlanLock } from "@/lib/plan-locks";
import { canonicaliseBDPhone } from "@/lib/phones";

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
  // v0.28.0 (AUTH-7): login folds +880/880/01 spellings into one name, so an
  // account stored as typed (8801…) could never be found again.
  const username = canonicaliseBDPhone(String(body?.username ?? "").trim());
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
  // Hash before the lock (CPU work must not serialise other
  // creates), then gate + username check + create under the
  // per-workspace plan lock (lib/plan-locks.ts) so concurrent
  // creates cannot both pass the staff count check and land over
  // the cap.
  const passwordHash = hashPassword(password);
  const outcome = await withPlanLock(session.distributorId, async () => {
    const staffLimit = await staffLimitGate(session.distributorId, { countPendingInvites: true });
    if (!staffLimit.ok) return { ok: false as const, staffLimit };
    // An older account may still be stored as 880…; a new 01… one would shadow it.
    const older = canonicaliseBDPhone("88" + username) === username ? await getUserByUsername("88" + username) : null;
    if (older || (await getUserByUsername(username))) return { ok: false as const, duplicate: true as const };
    const id = await createUser(username, passwordHash, role, session.distributorId);
    return { ok: true as const, id };
  });
  if (!outcome.ok && "duplicate" in outcome) {
    return NextResponse.json(
      { error: "username already exists" },
      { status: 409 }
    );
  }
  if (!outcome.ok) {
    return NextResponse.json({ error: outcome.staffLimit.error }, { status: outcome.staffLimit.status });
  }
  const id = outcome.id;
  const created = (await listUsers(session.distributorId)).find((u) => u.id === id);
  return NextResponse.json(
    { user: created ? toPublicUser(created) : { id, username, role, active: true, passwordChanged: false } },
    { status: 201 }
  );
}
