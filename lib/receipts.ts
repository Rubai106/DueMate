import { clientIpFromHeaders } from "./client-ip.ts";
import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";

// PromiseProof receipt hashing — server-only (node:crypto). This module
// must never be imported by a client component; webpack cannot bundle
// node:crypto for the browser. The rules engine (lib/rules.ts) stays
// node-free for that reason.
//
// v0.11.0, Phase 3 item 3a: new receipts are HMAC-SHA256 over the
// receipt's own facts, keyed by RECEIPT_HMAC_SECRET from the
// environment — a plain hash is not a fingerprint anyone can trust,
// because anyone who knows the facts (code, promise, amount, date —
// all printed on the receipt itself) could recompute it. Receipts
// issued before this change carry the plain SHA-256 and still verify,
// reported as kind "legacy"; new receipts report kind "hmac".

export type ReceiptHashKind = "hmac" | "legacy";

let fallbackSecret: string | null = null;
let warnedFallback = false;

/** Log the dev-fallback warning once, at server startup (called from
 *  instrumentation.ts) and on first receipt use. Separated so startup
 *  logging does not mint the fallback secret earlier than needed —
 *  this only warns; the secret itself is still minted lazily. */
export function warnReceiptHmacSecretFallback(): void {
  if (process.env.RECEIPT_HMAC_SECRET || warnedFallback) return;
  warnedFallback = true;
  console.warn(
    "[DueMate] WARNING: RECEIPT_HMAC_SECRET is not set — using a random in-memory secret. " +
      "Receipts issued now will stop verifying when the server restarts. " +
      "Set RECEIPT_HMAC_SECRET to a long random value in production (see DEPLOY.md)."
  );
}

/** The HMAC secret. Env first; a random per-process fallback in dev,
 *  with a warning logged once so a deployment without the secret is
 *  impossible to miss. No secret is hardcoded here — there is no
 *  default value, only the env var or a random fallback. */
export function getReceiptHmacSecret(): string {
  const configured = process.env.RECEIPT_HMAC_SECRET;
  if (configured) return configured;
  if (!fallbackSecret) {
    fallbackSecret = randomBytes(32).toString("hex");
    warnReceiptHmacSecretFallback();
  }
  return fallbackSecret;
}

export function receiptHmacSecretIsConfigured(): boolean {
  return Boolean(process.env.RECEIPT_HMAC_SECRET);
}

/** The legacy fingerprint (pre-Phase-3): plain SHA-256 over the
 *  receipt's own facts. Kept so receipts issued before the HMAC
 *  change — e.g. the seeded DM-1042 — still verify. Never used for
 *  new receipts. */
export function legacyReceiptHash(
  code: string,
  promiseId: number,
  amount: number,
  promisedDate: string
): string {
  return createHash("sha256")
    .update(`${code}|${promiseId}|${amount}|${promisedDate}`)
    .digest("hex");
}

/** The receipt fingerprint for new receipts: HMAC-SHA256 over the
 *  receipt's own facts, keyed by RECEIPT_HMAC_SECRET. */
export function receiptHash(
  code: string,
  promiseId: number,
  amount: number,
  promisedDate: string
): string {
  return createHmac("sha256", getReceiptHmacSecret())
    .update(`${code}|${promiseId}|${amount}|${promisedDate}`)
    .digest("hex");
}

export function evidenceFingerprint(fields: (string | number)[], key = getReceiptHmacSecret()): string {
  return createHmac("sha256",key).update(JSON.stringify(["duemate-evidence-v1",...fields])).digest("hex");
}
export function evidenceMatches(fields:(string|number)[], hash:string):boolean {
  const keys=[getReceiptHmacSecret(), ...(process.env.RECEIPT_PREVIOUS_KEYS||"").split(",").filter(Boolean)];
  return keys.some(key=>timingSafeHexEqual(evidenceFingerprint(fields,key),hash));
}

function timingSafeHexEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  return timingSafeEqual(Buffer.from(a), Buffer.from(b));
}

/** Which fingerprint a stored hash is, or null when it matches
 *  neither. HMAC is tried first: a legacy hash can never collide
 *  with an HMAC of the same facts (different construction), so the
 *  order only matters for readability. */
export function verifyReceiptHashKind(
  code: string,
  promiseId: number,
  amount: number,
  promisedDate: string,
  hash: string
): ReceiptHashKind | null {
  if (timingSafeHexEqual(receiptHash(code, promiseId, amount, promisedDate), hash)) {
    return "hmac";
  }
  if (timingSafeHexEqual(legacyReceiptHash(code, promiseId, amount, promisedDate), hash)) {
    return "legacy";
  }
  return null;
}

export function verifyReceiptHash(
  code: string,
  promiseId: number,
  amount: number,
  promisedDate: string,
  hash: string
): boolean {
  return verifyReceiptHashKind(code, promiseId, amount, promisedDate, hash) !== null;
}

// Receipt codes are random, never sequential: DM- + 16 random
// alphanumerics (v0.11.16, review item 10 — up from 6: a 6-character
// code is short enough to guess by trying codes against the public
// verifier). Ambiguous 0/O/1/I are left out so a code read off paper
// cannot be mis-copied into a different valid code. The receipts.code
// UNIQUE constraint is the backstop — closePromise retries on
// collision — so codes are unguessable and never repeat.
const CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

export function generateReceiptCode(): string {
  const bytes = randomBytes(16);
  let code = "DM-";
  for (const b of bytes) code += CODE_ALPHABET[b % CODE_ALPHABET.length];
  return code;
}

// ---------------------------------------------------------------------------
// Receipt-verifier rate limit (v0.11.16, review item 10). Lives here —
// not in the route — because a route file may only export handlers:
// Next's route-type check rejects any other export. The verifier is
// PUBLIC by design, so a short code could be guessed by trying codes
// against it. The longer 16-character codes above are the main defence;
// this limiter is the second: 30 checks per 10 minutes per client, then
// a clear 429 with Retry-After, never a silent failure.
//
// The AI-endpoint limiter (lib/ai-rate-limit.ts) does NOT fit: it keys
// on a staff session, and the verifier has no session — an
// unauthenticated caller never reaches its counter. So this keeps its
// own small in-memory limiter, keyed on the client IP our own proxy saw
// (lib/client-ip.ts) with "unknown" as the fallback. It is
// per-process and resets on restart — enough to stop casual guessing
// against a public demo verifier, not a defence against a distributed
// flood (that needs an edge rate limit, out of scope here).

/** Checks allowed per client per window. */
export const RECEIPT_VERIFY_RATE_LIMIT_MAX = 30;
/** Window length in milliseconds (10 minutes). */
export const RECEIPT_VERIFY_RATE_LIMIT_WINDOW_MS = 10 * 60 * 1000;

/** Most clients tracked at once; the oldest is dropped past this. */
export const RECEIPT_VERIFY_MAX_CLIENTS = 5000;

const verifyAttempts = new Map<string, { windowStart: number; count: number }>();

/** Test-only reset: clears all counters so tests can hammer the limit
 *  without leaking state into the next test. */
export function resetReceiptVerifyRateLimiter(): void {
  verifyAttempts.clear();
}

/** Clients currently tracked (tests). */
export function receiptVerifyClientCount(): number {
  return verifyAttempts.size;
}

/** The client a verify attempt is counted against. v0.28.0 (AUTH-10): the
 *  address our trusted proxy saw, not the first x-forwarded-for entry,
 *  which the caller types. With DUEMATE_TRUSTED_PROXY_HOPS=0 or a wrong
 *  hop count every caller can share one bucket of 30 checks per window. */
export function receiptVerifyClientKey(req: Request): string {
  return clientIpFromHeaders(req.headers) || "unknown";
}

export function checkReceiptVerifyRateLimit(
  key: string,
  now: number = Date.now()
): { allowed: boolean; resetAt: number } {
  const row = verifyAttempts.get(key);
  if (!row || now - row.windowStart >= RECEIPT_VERIFY_RATE_LIMIT_WINDOW_MS) {
    // v0.28.0 (AUTH-10): Map order is window-start order (re-inserted
    // below), so expired entries are always at the front.
    verifyAttempts.delete(key);
    for (const [k, r] of verifyAttempts) {
      if (now - r.windowStart < RECEIPT_VERIFY_RATE_LIMIT_WINDOW_MS && verifyAttempts.size < RECEIPT_VERIFY_MAX_CLIENTS) break;
      verifyAttempts.delete(k);
    }
    verifyAttempts.set(key, { windowStart: now, count: 1 });
    return { allowed: true, resetAt: now + RECEIPT_VERIFY_RATE_LIMIT_WINDOW_MS };
  }
  if (row.count >= RECEIPT_VERIFY_RATE_LIMIT_MAX) {
    // Over the limit: deny WITHOUT incrementing, so a flood cannot
    // push the window further out.
    return { allowed: false, resetAt: row.windowStart + RECEIPT_VERIFY_RATE_LIMIT_WINDOW_MS };
  }
  row.count += 1;
  return { allowed: true, resetAt: row.windowStart + RECEIPT_VERIFY_RATE_LIMIT_WINDOW_MS };
}
