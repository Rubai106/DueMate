import { NextResponse } from "next/server";
import {
  countRecentSignupAttempts,
  createSession,
  createWorkspaceWithOwner,
  getUserByUsername,
  recordSignupAttempt,
} from "@/lib/db";
import {
  hashPassword,
  newSessionToken,
  hashToken,
  sessionCookie,
  SESSION_TTL_MS,
} from "@/lib/auth";
import { requireCsrf } from "@/lib/csrf";
import { canonicaliseBDPhone, isUsableBDPhone } from "@/lib/phones";
import { SIGNUP_CONSENT_VERSION, TRIAL_DAYS } from "@/lib/workspace";

export const runtime = "nodejs";

// Self-serve registration (v0.21.0): POST { businessName, ownerName,
// mobile, password, consent } creates a trial workspace (a new
// distributor) plus its owner account — username is the mobile
// number in canonical 01XXXXXXXXX form, so the existing
// username/password sign-in accepts it unchanged — records the
// terms/privacy consent with its version, and signs the owner in.
//
// Abuse control is layered, honestly: CSRF like every mutating
// route, a per-IP / per-mobile attempt cap (signup_attempts), and
// the approval gate — a fresh workspace can do bookkeeping at once,
// but AI calling and bKash payment links stay locked until the
// platform admin approves it (lib/workspace.ts). There is no OTP
// step: no SMS sender exists, and a faked verification would be
// worse than none.
const MAX_ATTEMPTS_PER_IP_HOUR = 5;
const MAX_ATTEMPTS_PER_MOBILE_HOUR = 3;

function clientIp(req: Request): string {
  const forwarded = req.headers.get("x-forwarded-for") ?? "";
  const first = forwarded.split(",")[0]?.trim();
  return first || (req.headers.get("x-real-ip") ?? "").trim();
}

export async function POST(req: Request) {
  const csrf = requireCsrf(req);
  if (csrf) return csrf;
  const body = await req.json().catch(() => null);
  const businessName = String(body?.businessName ?? "").trim();
  const ownerName = String(body?.ownerName ?? "").trim();
  const mobile = canonicaliseBDPhone(String(body?.mobile ?? ""));
  const password = String(body?.password ?? "");
  const consent = body?.consent === true;

  if (businessName.length < 2 || businessName.length > 120) {
    return NextResponse.json({ error: "business name is required (2–120 characters)" }, { status: 400 });
  }
  if (ownerName.length < 2 || ownerName.length > 80) {
    return NextResponse.json({ error: "your name is required (2–80 characters)" }, { status: 400 });
  }
  if (!isUsableBDPhone(mobile)) {
    return NextResponse.json(
      { error: "enter a valid Bangladeshi mobile number, like 01712345678" },
      { status: 400 }
    );
  }
  if (password.length < 8) {
    return NextResponse.json({ error: "password must be at least 8 characters" }, { status: 400 });
  }
  if (!consent) {
    return NextResponse.json(
      { error: "please accept the terms and privacy policy to create your workspace" },
      { status: 400 }
    );
  }

  const ip = clientIp(req);
  const attempts = await countRecentSignupAttempts(ip, mobile);
  if (attempts.byIp >= MAX_ATTEMPTS_PER_IP_HOUR || attempts.byMobile >= MAX_ATTEMPTS_PER_MOBILE_HOUR) {
    return NextResponse.json(
      { error: "too many signup attempts — please wait an hour and try again" },
      { status: 429 }
    );
  }
  await recordSignupAttempt(ip, mobile);

  if (await getUserByUsername(mobile)) {
    return NextResponse.json(
      { error: "this mobile number already has a DueMate account — sign in instead" },
      { status: 409 }
    );
  }

  const trialEndsAt = new Date(Date.now() + TRIAL_DAYS * 86400000).toISOString();
  let created: { distributorId: number; userId: number };
  try {
    created = await createWorkspaceWithOwner({
      businessName,
      ownerName,
      mobile,
      passwordHash: hashPassword(password),
      consentVersion: SIGNUP_CONSENT_VERSION,
      trialEndsAt,
    });
  } catch (e) {
    // Race backstop: two signups with one mobile at the same moment —
    // the unique username decides, the loser gets the same clear 409.
    if (typeof e === "object" && e !== null && (e as { code?: unknown }).code === "23505") {
      return NextResponse.json(
        { error: "this mobile number already has a DueMate account — sign in instead" },
        { status: 409 }
      );
    }
    throw e;
  }

  const token = newSessionToken();
  const expiresAt = new Date(Date.now() + SESSION_TTL_MS).toISOString();
  await createSession(created.userId, hashToken(token), expiresAt);
  const res = NextResponse.json(
    {
      username: mobile,
      role: "admin",
      distributorId: created.distributorId,
      workspace: { name: businessName, status: "trial", trialEndsAt },
    },
    { status: 201 }
  );
  res.headers.set("Set-Cookie", sessionCookie(token));
  return res;
}
