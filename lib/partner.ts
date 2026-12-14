// Partner integration (v0.23.1) — read-only API keys + outbound
// webhook notifications for one tenant (distributor/workspace).
//
// Boundaries, by design:
// - Keys are READ-ONLY. The only scope that exists is "invoices:read";
//   there is no write scope to grant, accidentally or otherwise.
// - Keys are stored only as SHA-256 hashes, are tenant-scoped, and
//   are revocable (and optionally expiring). The raw key is returned
//   exactly once, at issue time.
// - Webhooks are OUTBOUND notifications only. There is no inbound
//   webhook handler, and a delivery result can never create, settle,
//   or otherwise control a ledger entry — it only updates the
//   delivery record's own status.
// - Webhook signing secrets are stored AES-256-GCM-encrypted under
//   DUEMATE_PARTNER_SECRET_KEY (32 bytes, hex or base64). Without that
//   env var, endpoint registration refuses (fail closed) rather than
//   storing a plaintext or hash-equivalent secret.
// - Emit = record. emitPartnerEvent writes one pending delivery row
//   per subscribed endpoint, idempotently. The HTTP sender worker
//   (lib/webhook-sender.ts, CLI scripts/webhook-deliver.ts) claims due
//   rows and POSTs buildDeliveryRequest's signed request, recording
//   the outcome through markDeliveryResult. No mandatory worker
//   process: run the CLI on a schedule, or rely on the opportunistic
//   trigger after invoice creation (docs/PARTNER-INTEGRATION.md).

import {
  createCipheriv, createDecipheriv, createHash, createHmac,
  randomBytes, timingSafeEqual,
} from "node:crypto";
import { getPool } from "./db.ts";
import { DEFAULT_MARKET, wholeMajorToMinor } from "./market.ts";
import { isLoopbackHost, isPrivateOrReservedIp } from "./ip-safety.ts";

export const PARTNER_SCOPES = ["invoices:read"] as const;
export type PartnerScope = (typeof PARTNER_SCOPES)[number];

export const PARTNER_EVENTS = ["invoice.created"] as const;
export type PartnerEvent = (typeof PARTNER_EVENTS)[number];

/** Signature replay window: receivers should reject older signatures. */
export const WEBHOOK_REPLAY_WINDOW_SECONDS = 300;
export const WEBHOOK_MAX_ATTEMPTS = 5;

const q = async <T>(sql: string, p: unknown[] = []) =>
  (await getPool().query(sql, p as never[])).rows as T[];
const one = async <T>(sql: string, p: unknown[] = []) => (await q<T>(sql, p))[0] ?? null;

const sha256Hex = (s: string) => createHash("sha256").update(s).digest("hex");

// --- Partner API keys -------------------------------------------------

export interface IssuedPartnerKey {
  id: number;
  distributorId: number;
  label: string;
  scopes: PartnerScope[];
  /** The raw key — shown once, never stored, never recoverable. */
  key: string;
  keyPrefix: string;
  expiresAt: string | null;
}

function validateScopes(scopes: readonly string[]): PartnerScope[] {
  const out = [...new Set(scopes)];
  if (out.length === 0) throw new Error("at least one scope is required");
  for (const s of out) {
    if (!(PARTNER_SCOPES as readonly string[]).includes(s)) {
      throw new Error(`unknown partner scope: ${s} (only read-only scopes exist)`);
    }
  }
  return out as PartnerScope[];
}

/** Issue a tenant-scoped, read-only partner key. Operator/owner action;
 *  there is deliberately no public self-serve key endpoint. */
export async function issuePartnerKey(input: {
  distributorId: number;
  label?: string;
  scopes?: readonly string[];
  createdBy?: string;
  expiresAt?: string | null;
}): Promise<IssuedPartnerKey> {
  const scopes = validateScopes(input.scopes ?? ["invoices:read"]);
  const key = `dm_live_${randomBytes(24).toString("hex")}`;
  const keyPrefix = key.slice(0, 16); // "dm_live_" + 8 hex — identification only
  const row = await one<{ id: number }>(
    `INSERT INTO partner_keys(distributor_id,label,key_prefix,key_hash,scopes,created_by,expires_at)
     VALUES($1,$2,$3,$4,$5,$6,$7) RETURNING id`,
    [input.distributorId, String(input.label ?? "").slice(0, 120), keyPrefix,
     sha256Hex(key), JSON.stringify(scopes), input.createdBy ?? "operator",
     input.expiresAt ?? null]
  );
  return {
    id: Number(row!.id), distributorId: input.distributorId,
    label: String(input.label ?? ""), scopes, key, keyPrefix,
    expiresAt: input.expiresAt ?? null,
  };
}

export interface VerifiedPartnerKey {
  keyId: number;
  distributorId: number;
  scopes: PartnerScope[];
}

/** Verify a raw key. Returns null for unknown / revoked / expired —
 *  one indistinguishable answer, no oracle. Touches last_used_at. */
export async function verifyPartnerKey(raw: string | null | undefined): Promise<VerifiedPartnerKey | null> {
  const key = String(raw ?? "").trim();
  if (!key.startsWith("dm_live_") || key.length < 24) return null;
  const hash = sha256Hex(key);
  const row = await one<{
    id: number; distributor_id: number; key_hash: string; scopes: string[];
    revoked_at: string | null; expires_at: string | null; workspace_status: string | null;
  }>(`SELECT k.id,k.distributor_id,k.key_hash,k.scopes,k.revoked_at,k.expires_at,
        d.status AS workspace_status
      FROM partner_keys k LEFT JOIN distributors d ON d.id=k.distributor_id
      WHERE k.key_hash=$1`, [hash]);
  if (!row) return null;
  const a = Buffer.from(hash, "hex"), b = Buffer.from(row.key_hash, "hex");
  if (a.length !== b.length || !timingSafeEqual(a, b)) return null;
  if (row.revoked_at) return null;
  // Suspension pauses partner keys (v0.23.5); restoring resumes them.
  if (row.workspace_status === "suspended") return null;
  if (row.expires_at && new Date(row.expires_at).getTime() <= Date.now()) return null;
  await getPool().query(`UPDATE partner_keys SET last_used_at=now() WHERE id=$1`, [row.id]);
  const scopes = (row.scopes ?? []).filter(
    (s): s is PartnerScope => (PARTNER_SCOPES as readonly string[]).includes(s)
  );
  return { keyId: Number(row.id), distributorId: Number(row.distributor_id), scopes };
}

/** Revoke a key. Tenant-scoped: another tenant's key id answers false,
 *  exactly like a missing one. */
export async function revokePartnerKey(distributorId: number, keyId: number): Promise<boolean> {
  const res = await getPool().query(
    `UPDATE partner_keys SET revoked_at=now()
     WHERE id=$1 AND distributor_id=$2 AND revoked_at IS NULL`,
    [keyId, distributorId]
  );
  return (res.rowCount ?? 0) > 0;
}

/** List a tenant's keys — metadata only, never hashes. */
export async function listPartnerKeys(distributorId: number) {
  return q(
    `SELECT id,label,key_prefix,scopes,created_by,created_at,last_used_at,expires_at,revoked_at
     FROM partner_keys WHERE distributor_id=$1 ORDER BY created_at DESC, id DESC`,
    [distributorId]
  );
}

// --- Webhook endpoints ------------------------------------------------

function partnerSecretKey(): Buffer {
  const raw = (process.env.DUEMATE_PARTNER_SECRET_KEY ?? "").trim();
  if (!raw) {
    throw new Error(
      "DUEMATE_PARTNER_SECRET_KEY is not set — webhook registration is disabled " +
      "rather than storing a signing secret unencrypted (see docs/PARTNER-INTEGRATION.md)"
    );
  }
  const buf = /^[0-9a-fA-F]{64}$/.test(raw) ? Buffer.from(raw, "hex") : Buffer.from(raw, "base64");
  if (buf.length !== 32) {
    throw new Error("DUEMATE_PARTNER_SECRET_KEY must decode to 32 bytes (64 hex chars or base64)");
  }
  return buf;
}

/** Fail-closed check for the sender worker: throws when
 *  DUEMATE_PARTNER_SECRET_KEY is unset/malformed, so a delivery run
 *  refuses before claiming rows or making any HTTP call rather than
 *  sending unsigned or burning retry attempts. */
export function assertPartnerSecretKeyConfigured(): void {
  partnerSecretKey();
}

function encryptSecret(secret: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", partnerSecretKey(), iv);
  const ct = Buffer.concat([cipher.update(secret, "utf8"), cipher.final()]);
  return [iv.toString("hex"), cipher.getAuthTag().toString("hex"), ct.toString("hex")].join(":");
}

function decryptSecret(stored: string): string {
  const [ivHex, tagHex, ctHex] = stored.split(":");
  const decipher = createDecipheriv("aes-256-gcm", partnerSecretKey(), Buffer.from(ivHex, "hex"));
  decipher.setAuthTag(Buffer.from(tagHex, "hex"));
  return Buffer.concat([decipher.update(Buffer.from(ctHex, "hex")), decipher.final()]).toString("utf8");
}

function validateWebhookUrl(raw: string): string {
  let url: URL;
  try { url = new URL(String(raw ?? "").trim()); } catch { throw new Error("webhook url must be a valid URL"); }
  const host = url.hostname.toLowerCase();
  const isLocal = isLoopbackHost(host);
  // Loopback endpoints are a development convenience only: in
  // production they are refused at registration, and the sender
  // re-checks at send time (lib/webhook-sender.ts) for endpoints
  // registered before deployment.
  if (isLocal && process.env.NODE_ENV === "production") {
    throw new Error("webhook url must not point at loopback in production");
  }
  if (url.protocol !== "https:" && !(url.protocol === "http:" && isLocal)) {
    throw new Error("webhook url must be https (http allowed only for localhost development)");
  }
  if (url.username || url.password) throw new Error("webhook url must not embed credentials");
  // Same literal-address predicate as the sender (lib/ip-safety.ts):
  // private/reserved IP literals — including IPv4-mapped IPv6 in
  // hex form (::ffff:7f00:1), which URL parsing produces from the
  // dotted spelling — are refused at registration, not just at send
  // time. Dev loopback over http stays allowed outside production.
  if (host === "metadata.google.internal" || host.endsWith(".internal")) {
    throw new Error("webhook url points at an internal hostname");
  }
  const bare = host.replace(/^\[|\]$/g, "");
  const isIpLiteral = /^\d{1,3}(\.\d{1,3}){3}$/.test(bare) || bare.includes(":");
  if (isIpLiteral && !isLocal && isPrivateOrReservedIp(bare)) {
    throw new Error("webhook url points at a private address");
  }
  return url.toString();
}

function validateEvents(events: readonly string[]): PartnerEvent[] {
  const out = [...new Set(events)];
  if (out.length === 0) throw new Error("at least one webhook event is required");
  for (const e of out) {
    if (!(PARTNER_EVENTS as readonly string[]).includes(e)) throw new Error(`unknown partner event: ${e}`);
  }
  return out as PartnerEvent[];
}

export interface RegisteredWebhookEndpoint {
  id: number;
  distributorId: number;
  url: string;
  events: PartnerEvent[];
  /** Signing secret — shown once; stored only encrypted. */
  secret: string;
}

export async function registerWebhookEndpoint(input: {
  distributorId: number;
  url: string;
  events?: readonly string[];
  createdBy?: string;
}): Promise<RegisteredWebhookEndpoint> {
  const url = validateWebhookUrl(input.url);
  const events = validateEvents(input.events ?? ["invoice.created"]);
  const secret = `whsec_${randomBytes(24).toString("hex")}`;
  const row = await one<{ id: number }>(
    `INSERT INTO webhook_endpoints(distributor_id,url,events,secret_prefix,secret_ciphertext,created_by)
     VALUES($1,$2,$3,$4,$5,$6) RETURNING id`,
    [input.distributorId, url, JSON.stringify(events), secret.slice(0, 14),
     encryptSecret(secret), input.createdBy ?? "owner"]
  );
  return { id: Number(row!.id), distributorId: input.distributorId, url, events, secret };
}

/** List a tenant's endpoints — no secret material, encrypted or not. */
export async function listWebhookEndpoints(distributorId: number) {
  return q(
    `SELECT id,url,events,secret_prefix,active,created_by,created_at,disabled_at
     FROM webhook_endpoints WHERE distributor_id=$1 ORDER BY created_at DESC, id DESC`,
    [distributorId]
  );
}

export async function disableWebhookEndpoint(distributorId: number, endpointId: number): Promise<boolean> {
  const res = await getPool().query(
    `UPDATE webhook_endpoints SET active=false, disabled_at=now()
     WHERE id=$1 AND distributor_id=$2 AND active`,
    [endpointId, distributorId]
  );
  return (res.rowCount ?? 0) > 0;
}

// --- Signing ------------------------------------------------------------

/** Stripe-style signature header: `t=<unix>,v1=<hmac-sha256 hex>` over
 *  `${t}.${body}`. Receivers verify with verifyWebhookSignature. */
export function signWebhookPayload(secret: string, body: string, timestampSeconds: number): string {
  const sig = createHmac("sha256", secret).update(`${timestampSeconds}.${body}`).digest("hex");
  return `t=${timestampSeconds},v1=${sig}`;
}

/** Verify a signature header against the exact raw body. Rejects
 *  timestamps outside the replay window (default 5 minutes) so a
 *  captured delivery cannot be replayed later. */
export function verifyWebhookSignature(
  secret: string,
  body: string,
  header: string | null | undefined,
  opts: { nowSeconds?: number; toleranceSeconds?: number } = {}
): boolean {
  const parts = Object.fromEntries(
    String(header ?? "").split(",").map((p) => {
      const i = p.indexOf("=");
      return i === -1 ? [p.trim(), ""] : [p.slice(0, i).trim(), p.slice(i + 1).trim()];
    })
  );
  const t = Number(parts.t);
  if (!Number.isSafeInteger(t) || !/^[0-9a-f]{64}$/.test(parts.v1 ?? "")) return false;
  const now = opts.nowSeconds ?? Math.floor(Date.now() / 1000);
  const tolerance = opts.toleranceSeconds ?? WEBHOOK_REPLAY_WINDOW_SECONDS;
  if (Math.abs(now - t) > tolerance) return false;
  const expected = createHmac("sha256", secret).update(`${t}.${body}`).digest();
  const actual = Buffer.from(parts.v1, "hex");
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

// --- Emit + delivery records -------------------------------------------

export interface EmittedDelivery { deliveryId: number; endpointId: number; created: boolean }

/** Record one pending delivery per active endpoint subscribed to the
 *  event. Idempotent per (endpoint, idempotencyKey): re-emitting the
 *  same event returns the existing delivery instead of duplicating
 *  it. This never sends HTTP and never touches the ledger. */
export async function emitPartnerEvent(input: {
  distributorId: number;
  event: PartnerEvent;
  payload: Record<string, unknown>;
  idempotencyKey: string;
}): Promise<EmittedDelivery[]> {
  validateEvents([input.event]);
  const idem = String(input.idempotencyKey ?? "").trim();
  if (!idem || idem.length > 200) throw new Error("idempotencyKey is required (max 200 chars)");
  const endpoints = await q<{ id: number; events: string[] }>(
    `SELECT id,events FROM webhook_endpoints WHERE distributor_id=$1 AND active`,
    [input.distributorId]
  );
  const out: EmittedDelivery[] = [];
  for (const ep of endpoints) {
    if (!ep.events.includes(input.event)) continue;
    const inserted = await one<{ id: number }>(
      `INSERT INTO webhook_deliveries(distributor_id,endpoint_id,event_type,idempotency_key,payload)
       VALUES($1,$2,$3,$4,$5) ON CONFLICT(endpoint_id,idempotency_key) DO NOTHING RETURNING id`,
      [input.distributorId, ep.id, input.event, idem, JSON.stringify(input.payload)]
    );
    if (inserted) {
      out.push({ deliveryId: Number(inserted.id), endpointId: Number(ep.id), created: true });
    } else {
      const existing = await one<{ id: number }>(
        `SELECT id FROM webhook_deliveries WHERE endpoint_id=$1 AND idempotency_key=$2`,
        [ep.id, idem]
      );
      if (existing) out.push({ deliveryId: Number(existing.id), endpointId: Number(ep.id), created: false });
    }
  }
  return out;
}

/** Payload for invoice.created — ids and money identity only. No shop
 *  name, no phone, nothing a receiver could use to contact a retailer.
 *  Amount is integer minor units (paisa) with its currency stated. */
export function invoiceCreatedPayload(input: {
  distributorId: number;
  invoice: { id: number; number: string; shop_id: number; amount: number; due_date: string; status: string };
}): Record<string, unknown> {
  return {
    type: "invoice.created",
    distributor_id: input.distributorId,
    invoice: {
      id: input.invoice.id,
      number: input.invoice.number,
      shop_id: input.invoice.shop_id,
      amount_minor: wholeMajorToMinor(Number(input.invoice.amount), DEFAULT_MARKET),
      currency: DEFAULT_MARKET.currency,
      due_date: input.invoice.due_date,
      status: input.invoice.status,
    },
  };
}

/** Emit invoice.created for a freshly created invoice. Safe variant:
 *  a partner-notification failure must never fail invoice creation. */
export async function emitInvoiceCreatedSafe(input: {
  distributorId: number;
  invoice: { id: number; number: string; shop_id: number; amount: number; due_date: string; status: string };
}): Promise<void> {
  try {
    await emitPartnerEvent({
      distributorId: input.distributorId,
      event: "invoice.created",
      payload: invoiceCreatedPayload(input),
      idempotencyKey: `invoice.created:${input.distributorId}:${input.invoice.id}`,
    });
  } catch (e) {
    console.error("[DueMate] partner emit failed:", e instanceof Error ? e.message : e);
  }
}

export interface DeliveryRequest {
  deliveryId: number;
  url: string;
  body: string;
  headers: Record<string, string>;
}

/** Build the exact HTTP request a sender would POST for a pending
 *  delivery, with a FRESH signature (so retries stay inside the
 *  receiver's replay window) and the delivery's idempotency key.
 *  Tenant-scoped; returns null when missing / not pending / disabled. */
export async function buildDeliveryRequest(
  distributorId: number,
  deliveryId: number,
  nowSeconds: number = Math.floor(Date.now() / 1000)
): Promise<DeliveryRequest | null> {
  const row = await one<{
    id: number; event_type: string; idempotency_key: string;
    payload: Record<string, unknown>; url: string; secret_ciphertext: string;
  }>(
    `SELECT d.id,d.event_type,d.idempotency_key,d.payload,e.url,e.secret_ciphertext
     FROM webhook_deliveries d JOIN webhook_endpoints e ON e.id=d.endpoint_id
     JOIN distributors dist ON dist.id=d.distributor_id
     WHERE d.id=$1 AND d.distributor_id=$2 AND d.status='pending' AND e.active
       AND coalesce(dist.status,'approved') <> 'suspended'`,
    [deliveryId, distributorId]
  );
  if (!row) return null;
  const body = JSON.stringify(row.payload);
  return {
    deliveryId: Number(row.id),
    url: row.url,
    body,
    headers: {
      "Content-Type": "application/json",
      "X-DueMate-Event": row.event_type,
      "X-DueMate-Delivery": String(row.id),
      "Idempotency-Key": row.idempotency_key,
      "X-DueMate-Signature": signWebhookPayload(decryptSecret(row.secret_ciphertext), body, nowSeconds),
    },
  };
}

/** Record a delivery attempt's outcome. Success -> delivered. Failure
 *  -> stays pending with exponential backoff until WEBHOOK_MAX_ATTEMPTS,
 *  then failed. Updates ONLY the delivery row — never the ledger. */
export async function markDeliveryResult(input: {
  distributorId: number;
  deliveryId: number;
  ok: boolean;
  responseStatus?: number | null;
  error?: string;
  now?: Date;
}): Promise<{ status: string; attempts: number; nextRetryAt: string | null } | null> {
  const now = input.now ?? new Date();
  // Conditional UPDATE ... WHERE status='pending' (v0.23.5): attempts
  // increment in the same statement, and a delivery another run has
  // already delivered/failed is never overwritten by a stale result.
  if (input.ok) {
    const r = await getPool().query(
      `UPDATE webhook_deliveries SET status='delivered',attempts=attempts+1,last_attempt_at=$3,
         delivered_at=$3,next_retry_at=NULL,response_status=$4,last_error=''
       WHERE id=$1 AND distributor_id=$2 AND status='pending' RETURNING attempts`,
      [input.deliveryId, input.distributorId, now.toISOString(), input.responseStatus ?? null]
    );
    if (!r.rows[0]) return null;
    return { status: "delivered", attempts: Number(r.rows[0].attempts), nextRetryAt: null };
  }
  const r = await getPool().query(
    `UPDATE webhook_deliveries SET
       status=CASE WHEN attempts+1 >= $5 THEN 'failed' ELSE 'pending' END,
       attempts=attempts+1,last_attempt_at=$3,
       next_retry_at=CASE WHEN attempts+1 >= $5 THEN NULL
         ELSE $3::timestamptz + (least(3600, 60 * power(2, attempts)) || ' seconds')::interval END,
       response_status=$4,last_error=$6
     WHERE id=$1 AND distributor_id=$2 AND status='pending'
     RETURNING status,attempts,next_retry_at`,
    [input.deliveryId, input.distributorId, now.toISOString(), input.responseStatus ?? null,
     WEBHOOK_MAX_ATTEMPTS, String(input.error ?? "").slice(0, 500)]
  );
  if (!r.rows[0]) return null;
  return { status: r.rows[0].status, attempts: Number(r.rows[0].attempts),
    nextRetryAt: r.rows[0].next_retry_at ? new Date(r.rows[0].next_retry_at).toISOString() : null };
}

/** A tenant's delivery records (retry status visibility). */
export async function listDeliveries(distributorId: number, limit = 50) {
  return q(
    `SELECT id,endpoint_id,event_type,idempotency_key,status,attempts,
            next_retry_at,last_attempt_at,response_status,last_error,created_at,delivered_at
     FROM webhook_deliveries WHERE distributor_id=$1
     ORDER BY created_at DESC, id DESC LIMIT $2`,
    [distributorId, Math.min(200, Math.max(1, limit))]
  );
}
