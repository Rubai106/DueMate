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

// Receipt codes are random, never sequential: DM- + 6 random
// alphanumerics (ambiguous 0/O/1/I left out so a code read off paper
// cannot be mis-copied into a different valid code). The receipts.code
// UNIQUE constraint is the backstop — closePromise retries on
// collision — so codes are unguessable and never repeat.
const CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

export function generateReceiptCode(): string {
  const bytes = randomBytes(6);
  let code = "DM-";
  for (const b of bytes) code += CODE_ALPHABET[b % CODE_ALPHABET.length];
  return code;
}
