import { NextResponse } from "next/server";
import {
  acceptStaffInvite,
  createSession,
  getUserByUsername,
  getWorkspace,
} from "@/lib/db";
import {
  hashPassword,
  newSessionToken,
  hashToken,
  sessionCookie,
  SESSION_TTL_MS,
} from "@/lib/auth";
import { requireCsrf } from "@/lib/csrf";
import { peekStaffInvite } from "@/lib/invites";
import { workspaceStatus } from "@/lib/workspace";

export const runtime = "nodejs";

// Accept a staff invite (v0.21.0). GET peeks — link previews and
// scanners fetch every URL they see, so opening the link must not
// burn it; the peek reveals only the business name and the invited
// mobile. POST consumes the invite and creates the account in one
// transaction, then signs the new staff member in. One generic 404
// for every unusable token, so links cannot probe workspaces.
const INVALID = NextResponse.json(
  { error: "this invite link is invalid, expired or already used — ask your workspace owner for a new one" },
  { status: 404 }
);

export async function GET(req: Request) {
  const token = new URL(req.url).searchParams.get("token") ?? "";
  const peek = await peekStaffInvite(token);
  if (!peek) return INVALID.clone();
  return NextResponse.json({
    businessName: peek.businessName,
    mobile: peek.invite.mobile,
    role: peek.invite.role,
    expiresAt: peek.invite.expires_at,
  });
}

export async function POST(req: Request) {
  const csrf = requireCsrf(req);
  if (csrf) return csrf;
  const body = await req.json().catch(() => null);
  const token = String(body?.token ?? "");
  const name = String(body?.name ?? "").trim();
  const password = String(body?.password ?? "");
  if (name.length < 2 || name.length > 80) {
    return NextResponse.json({ error: "your name is required (2–80 characters)" }, { status: 400 });
  }
  if (password.length < 8) {
    return NextResponse.json({ error: "password must be at least 8 characters" }, { status: 400 });
  }
  const peek = await peekStaffInvite(token);
  if (!peek) return INVALID.clone();
  const workspace = await getWorkspace(peek.invite.distributor_id);
  if (workspaceStatus(workspace) === "suspended") {
    return NextResponse.json(
      { error: "this workspace is suspended — contact DueMate support" },
      { status: 403 }
    );
  }
  if (await getUserByUsername(peek.invite.mobile)) {
    return NextResponse.json(
      { error: "this mobile number already has a DueMate account — sign in instead" },
      { status: 409 }
    );
  }
  let userId: number | null;
  try {
    userId = await acceptStaffInvite({
      inviteId: peek.invite.id,
      username: peek.invite.mobile,
      passwordHash: hashPassword(password),
      displayName: name,
    });
  } catch (e) {
    if (typeof e === "object" && e !== null && (e as { code?: unknown }).code === "23505") {
      return NextResponse.json(
        { error: "this mobile number already has a DueMate account — sign in instead" },
        { status: 409 }
      );
    }
    throw e;
  }
  if (userId === null) return INVALID.clone();

  const sessionToken = newSessionToken();
  const expiresAt = new Date(Date.now() + SESSION_TTL_MS).toISOString();
  await createSession(userId, hashToken(sessionToken), expiresAt);
  const res = NextResponse.json(
    {
      username: peek.invite.mobile,
      role: peek.invite.role,
      distributorId: peek.invite.distributor_id,
      businessName: peek.businessName,
    },
    { status: 201 }
  );
  res.headers.set("Set-Cookie", sessionCookie(sessionToken));
  return res;
}
