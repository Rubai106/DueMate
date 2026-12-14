import { NextResponse } from "next/server";
import {
  admitSignupAttempt,
  createSession,
  createWorkspaceWithOwner,
  getUserByUsername,
} from "@/lib/db";
import { clientIpFromHeaders } from "@/lib/client-ip";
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
import { recordFunnelEventSafe } from "@/lib/funnel";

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
//
// v0.21.1: the attempt check and the attempt record are one atomic step
// (admitSignupAttempt — advisory lock + count + insert in a transaction),
// so a burst of simultaneous requests cannot slip past the cap; the client
// address comes from the trusted proxy hop only (lib/client-ip.ts), never
// the client-written first X-Forwarded-For entry; and a global hourly cap
// bounds abuse when the address is unknown. The mobile number entered here
// is an UNVERIFIED contact detail and sign-in name — nothing treats it as
// proof of possession; a platform admin records a verification before
// approval (decideWorkspace) and can release a squatted number.
const SIGNUP_LIMITS = {
  perIpHour: 5,
  perMobileHour: 3,
  globalHour: Number(process.env.DUEMATE_SIGNUP_GLOBAL_HOURLY_CAP ?? "60") || 60,
};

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

  const ip = clientIpFromHeaders(req.headers);
  const refusedBy = await admitSignupAttempt(ip, mobile, SIGNUP_LIMITS);
  if (refusedBy) {
    return NextResponse.json(
      {
        error:
          refusedBy === "global"
            ? "DueMate is receiving many signups right now — please try again in an hour"
            : "too many signup attempts — please wait an hour and try again",
      },
      { status: 429 }
    );
  }

  if (await getUserByUsername(mobile)) {
    return NextResponse.json(
      { error: "this mobile number already has a DueMate account — sign in instead. If it is your number and you did not create that account, contact DueMate support: an unverified account can be released." },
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
        { error: "this mobile number already has a DueMate account — sign in instead. If it is your number and you did not create that account, contact DueMate support: an unverified account can be released." },
        { status: 409 }
      );
    }
    throw e;
  }

  // v0.23.1 onboarding funnel (aggregate, no PII; failure-safe).
  await recordFunnelEventSafe(created.distributorId, "workspace_created");
  const token = newSessionToken();
  const expiresAt = new Date(Date.now() + SESSION_TTL_MS).toISOString();
  await createSession(created.userId, hashToken(token), expiresAt);
  const res = NextResponse.json(
    {
      username: mobile,
      role: "admin",
      distributorId: created.distributorId,
      workspace: { name: businessName, status: "trial", trialEndsAt },
      contact: { mobile, verified: false },
    },
    { status: 201 }
  );
  res.headers.set("Set-Cookie", sessionCookie(token));
  return res;
}
