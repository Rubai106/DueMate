// Signed one-time retailer links (v0.11.0, Phase 1 item 1b).
//
// Phone numbers are never a credential and never appear in a URL.
// Staff generate a link per shop; the link carries an HMAC-signed
// token, expires after 24 hours, and is single-use — the retailer
// opens it, taps once on the confirmation page to use it, and that
// opens a retailer session (HttpOnly cookie) bound to that shop id.
// Every retailer route checks the session's shop owns the invoice; no
// phone matching happens anywhere.
//
// v0.11.2, review item 2c: opening the link (GET) does NOT consume
// it — link previews and scanners fetch every URL they see, and
// consuming on GET burned the retailer's one use before they ever
// tapped. GET only peeks (peekRetailerLinkToken); the POST from the
// confirmation page's button is what consumes it
// (consumeRetailerLinkToken).
//
// Secret: RETAILER_LINK_SECRET from the environment. When it is unset
// (local dev only) a random per-process secret is used and a loud
// warning is logged the first time it is needed — links minted with
// it stop working when the server restarts, which is the point: a
// deployment without the secret must not silently share one. No
// secret is hardcoded here.

import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import {
  createRetailerLink,
  getRetailerLinkByTokenHash,
  consumeRetailerLink,
  createRetailerSession,
  getRetailerSessionByTokenHash,
  deleteRetailerSession,
  shopWorkspace,
} from "./db.ts";

export const RETAILER_COOKIE = "duemate_retailer";
export const RETAILER_LINK_TTL_MS = 24 * 60 * 60 * 1000;
export const RETAILER_SESSION_TTL_MS = 24 * 60 * 60 * 1000;

let fallbackSecret: string | null = null;
let warnedFallback = false;

/** Log the dev-fallback warning once, at server startup (called from
 *  instrumentation.ts) and on first link use. Separated so startup
 *  logging does not mint the fallback secret earlier than needed —
 *  this only warns; the secret itself is still minted lazily. */
export function warnRetailerLinkSecretFallback(): void {
  if (process.env.RETAILER_LINK_SECRET || warnedFallback) return;
  warnedFallback = true;
  console.warn(
    "[DueMate] WARNING: RETAILER_LINK_SECRET is not set — using a random in-memory secret. " +
      "Retailer links will stop working when the server restarts. " +
      "Set RETAILER_LINK_SECRET to a long random value in production (see DEPLOY.md)."
  );
}

/** The HMAC secret. Env first; a random per-process fallback in dev,
 *  with a warning logged once so a deployment without the secret is
 *  impossible to miss. */
export function getRetailerLinkSecret(): string {
  const configured = process.env.RETAILER_LINK_SECRET;
  if (configured) return configured;
  if (!fallbackSecret) {
    fallbackSecret = randomBytes(32).toString("hex");
    warnRetailerLinkSecretFallback();
  }
  return fallbackSecret;
}

export function retailerLinkSecretIsConfigured(): boolean {
  return Boolean(process.env.RETAILER_LINK_SECRET);
}

function b64url(input: Buffer | string): string {
  return Buffer.from(input).toString("base64url");
}

function hashToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

/** Mint a one-time link token for a shop and store its hash. ttlMs is
 *  exposed so tests can mint an already-expired link; production callers
 *  leave it at the 24-hour default. Returns the token the staff member
 *  shares, plus its expiry. */
export async function mintRetailerLink(
  shopId: number,
  ttlMs: number = RETAILER_LINK_TTL_MS
): Promise<{ token: string; expiresAt: string }> {
  const secret = getRetailerLinkSecret();
  const nonce = randomBytes(16).toString("hex");
  const expiresAt = new Date(Date.now() + ttlMs).toISOString();
  const payload = b64url(JSON.stringify({ shopId, nonce, exp: expiresAt }));
  const sig = createHmac("sha256", secret).update(payload).digest("base64url");
  const token = `${payload}.${sig}`;
  await createRetailerLink(shopId, hashToken(token), expiresAt);
  return { token, expiresAt };
}

interface LinkPayload {
  shopId: number;
  nonce: string;
  exp: string;
}

/** Check the token's shape, expiry and HMAC. Returns the payload, or
 *  null when the token is malformed, expired, or not signed with the
 *  current secret. Does NOT check single-use — that is consume's job. */
function verifyLinkToken(token: string): LinkPayload | null {
  const [payloadB64, sig] = token.split(".");
  if (!payloadB64 || !sig) return null;
  const expected = createHmac("sha256", getRetailerLinkSecret()).update(payloadB64).digest("base64url");
  if (sig.length !== expected.length) return null;
  if (!timingSafeEqual(Buffer.from(sig), Buffer.from(expected))) return null;
  let payload: LinkPayload;
  try {
    payload = JSON.parse(Buffer.from(payloadB64, "base64url").toString("utf8")) as LinkPayload;
  } catch {
    return null;
  }
  if (
    typeof payload.shopId !== "number" ||
    typeof payload.nonce !== "string" ||
    typeof payload.exp !== "string" ||
    new Date(payload.exp).getTime() <= Date.now()
  ) {
    return null;
  }
  return payload;
}

/** Check a link token WITHOUT consuming it: verify it, then confirm
 *  its row is still unused and unexpired. Returns the shop id, or null
 *  when the token is invalid, expired, already used, or unknown. This
 *  is what the link's GET page uses — a preview or scanner hitting the
 *  URL must leave the token usable for the retailer's real tap. */
export async function peekRetailerLinkToken(token: string): Promise<number | null> {
  const payload = verifyLinkToken(token);
  if (!payload) return null;
  // Suspended workspace: links do not open (v0.23.5).
  if ((await shopWorkspace(payload.shopId))?.status === "suspended") return null;
  const row = await getRetailerLinkByTokenHash(hashToken(token));
  if (!row || row.shop_id !== payload.shopId) return null;
  if (row.used_at !== null) return null;
  if (new Date(row.expires_at).getTime() <= Date.now()) return null;
  return payload.shopId;
}

/** Consume a link token: verify it, then mark its row used — exactly
 *  once. Returns the shop id, or null when the token is invalid,
 *  expired, already used, or unknown. */
export async function consumeRetailerLinkToken(token: string): Promise<number | null> {
  const payload = verifyLinkToken(token);
  if (!payload) return null;
  if ((await shopWorkspace(payload.shopId))?.status === "suspended") return null;
  const row = await getRetailerLinkByTokenHash(hashToken(token));
  if (!row || row.shop_id !== payload.shopId) return null;
  if (!(await consumeRetailerLink(row.id))) return null;
  return payload.shopId;
}

/** Open a retailer session for a shop. Returns the raw token for the
 *  cookie; only its SHA-256 is stored. */
export async function createRetailerSessionToken(shopId: number): Promise<string> {
  const token = randomBytes(32).toString("hex");
  const expiresAt = new Date(Date.now() + RETAILER_SESSION_TTL_MS).toISOString();
  await createRetailerSession(shopId, hashToken(token), expiresAt);
  return token;
}

export function retailerSessionCookie(token: string): string {
  const secure = process.env.NODE_ENV === "production" ? "; Secure" : "";
  return `${RETAILER_COOKIE}=${token}; HttpOnly; Path=/; SameSite=Lax; Max-Age=${RETAILER_SESSION_TTL_MS / 1000}${secure}`;
}

export function clearRetailerSessionCookie(): string {
  const secure = process.env.NODE_ENV === "production" ? "; Secure" : "";
  return `${RETAILER_COOKIE}=; HttpOnly; Path=/; SameSite=Lax; Max-Age=0${secure}`;
}

function retailerCookieToken(req: Request): string | null {
  const cookie = req.headers.get("cookie") ?? "";
  return (
    cookie
      .split(";")
      .map((s) => s.trim())
      .find((s) => s.startsWith(RETAILER_COOKIE + "="))
      ?.slice(RETAILER_COOKIE.length + 1) ?? null
  );
}

/** The shop id bound to the request's retailer session, or null.
 *  An expired session is deleted on sight. */
export async function getRetailerShopId(req: Request): Promise<number | null> {
  const token = retailerCookieToken(req);
  if (!token) return null;
  const session = await getRetailerSessionByTokenHash(hashToken(token));
  if (!session) return null;
  // Suspension revokes retailer access even for a session minted
  // before it (v0.23.5): the session is deleted on sight.
  if ((await shopWorkspace(session.shop_id))?.status === "suspended") {
    await deleteRetailerSession(hashToken(token));
    return null;
  }
  return session.shop_id;
}

export async function deleteRetailerSessionForRequest(req: Request): Promise<void> {
  const token = retailerCookieToken(req);
  if (token) await deleteRetailerSession(hashToken(token));
}

/** Returns null when the request carries a valid retailer session,
 *  otherwise a 401 Response the route should return directly. */
export async function requireRetailer(req: Request): Promise<{ shopId: number } | Response> {
  const shopId = await getRetailerShopId(req);
  if (shopId === null) {
    return new Response(
      JSON.stringify({ error: "a valid retailer link is required — ask your distributor for a new link" }),
      { status: 401, headers: { "Content-Type": "application/json" } }
    );
  }
  return { shopId };
}
