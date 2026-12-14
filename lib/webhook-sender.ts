// Webhook sender worker — HTTP delivery of pending partner webhook
// rows recorded by lib/partner.ts (migration 0022).
//
// How it runs (no mandatory worker process):
//   - CLI: `npm run webhooks:deliver` (scripts/webhook-deliver.ts),
//     scheduled by cron/systemd/Render cron as often as the operator
//     likes; each run drains due deliveries and exits.
//   - Opportunistic: triggerWebhookDeliverySafe() is called after an
//     invoice is created, so a fresh delivery is usually attempted
//     within seconds without any scheduler. Retries still need the
//     CLI (or a later invoice) once their backoff expires — the CLI
//     on a schedule is the reliable path; see
//     docs/PARTNER-INTEGRATION.md.
//
// Safety properties:
//   - Fails closed without DUEMATE_PARTNER_SECRET_KEY: the run
//     refuses before claiming any row or making any HTTP call, so
//     deliveries stay pending with attempts untouched (never sent
//     unsigned, never burned against the retry budget).
//   - Tenant-scoped: every claim/build/mark is scoped by
//     distributor_id; the opportunistic trigger only ever drains the
//     emitting workspace's own deliveries.
//   - Idempotency/replay: every attempt of a delivery carries the
//     same Idempotency-Key (receivers deduplicate on it) and a FRESH
//     HMAC signature timestamp (inside the receiver's 300s replay
//     window) over the exact stored payload body.
//   - Retry/backoff: outcome recording is markDeliveryResult's
//     (1m,2m,4m,8m… capped 1h, WEBHOOK_MAX_ATTEMPTS then `failed`).
//     Claiming leases a row by pushing next_retry_at forward, so two
//     concurrent runs never POST the same delivery, and a crashed
//     run's claims become due again after the lease.
//   - SSRF posture: the stored URL is re-validated at send time
//     (https, or http only for localhost dev — loopback is refused
//     outright in production; no embedded credentials; literal
//     private/link-local/metadata addresses refused), the hostname
//     is resolved before sending and refused if ANY resolved
//     address is private/reserved (fail-closed when resolution
//     itself fails), redirects are never followed (a 3xx is a
//     failed attempt, not a hop to somewhere internal), and each
//     attempt has a hard timeout. Residual risk, stated plainly
//     (TOCTOU): the resolution check and the fetch resolve
//     separately, so a hostile DNS server could answer public for
//     the check and private for the fetch (rebinding). Address
//     pinning is NOT done — pinning through fetch would need a
//     custom dispatcher that also preserves TLS SNI/certificate
//     validation for the original hostname. The enforced
//     mitigation is the pre-send resolution check above plus
//     redirect refusal; operators who need the stronger guarantee
//     should also egress-filter the worker.
//   - A delivery result only updates the delivery row. Nothing here
//     can create, settle, or control a ledger entry.

import { lookup } from "node:dns/promises";
import { getPool } from "./db.ts";
import { isLoopbackHost, isPrivateOrReservedIp } from "./ip-safety.ts";
export { isPrivateOrReservedIp } from "./ip-safety.ts";
import {
  assertPartnerSecretKeyConfigured,
  buildDeliveryRequest,
  markDeliveryResult,
} from "./partner.ts";

export const WEBHOOK_CLAIM_LEASE_MS = 2 * 60_000;
export const WEBHOOK_DEFAULT_TIMEOUT_MS = 10_000;
export const WEBHOOK_DEFAULT_LIMIT = 50;

export type WebhookFetch = (
  url: string,
  init: {
    method: string;
    headers: Record<string, string>;
    body: string;
    redirect: "manual";
    signal: AbortSignal;
  }
) => Promise<{ status: number; body?: { cancel?: () => Promise<void> } | null }>;

export interface WebhookDeliverySummary {
  /** True when DUEMATE_PARTNER_SECRET_KEY is unset/malformed: nothing
   *  was claimed, sent, or marked. */
  disabled: boolean;
  claimed: number;
  delivered: number;
  /** Failed this attempt, retry scheduled with backoff. */
  retryScheduled: number;
  /** Failed and out of attempts (terminal `failed`). */
  failed: number;
  /** Claimed but not sent (endpoint disabled since emit). */
  skipped: number;
}

const EMPTY: WebhookDeliverySummary = {
  disabled: false, claimed: 0, delivered: 0, retryScheduled: 0, failed: 0, skipped: 0,
};

/** Re-validate a stored endpoint URL at send time. Returns an error
 *  string, or null when the URL may be POSTed to. Literal checks
 *  only; hostname resolution is webhookDnsSendError's job. */
export function webhookUrlSendError(raw: string): string | null {
  let url: URL;
  try { url = new URL(raw); } catch { return "endpoint url is not a valid URL"; }
  if (url.username || url.password) return "endpoint url embeds credentials";
  const host = url.hostname.toLowerCase();
  const isLoopback = isLoopbackHost(host);
  // Production never sends to loopback, whatever the scheme: an
  // http://localhost endpoint registered in dev (or planted) must
  // not become a same-host SSRF channel once deployed.
  if (isLoopback && process.env.NODE_ENV === "production") {
    return "endpoint url points at loopback, which is not allowed in production";
  }
  if (url.protocol === "http:") {
    return isLoopback ? null : "endpoint url is not https";
  }
  if (url.protocol !== "https:") return "endpoint url is not https";
  if (host === "metadata.google.internal" || host.endsWith(".internal")) {
    return "endpoint url points at an internal hostname";
  }
  const bare = host.replace(/^\[|\]$/g, "");
  const isIpLiteral = /^\d{1,3}(\.\d{1,3}){3}$/.test(bare) || bare.includes(":");
  if (isIpLiteral && isPrivateOrReservedIp(bare)) {
    return "endpoint url points at a private address";
  }
  return null;
}

/** Resolver seam: hostname -> every address it resolves to.
 *  The default is dns.lookup(all); tests inject a fake so no real
 *  DNS is consulted. */
export type WebhookResolver = (
  hostname: string
) => Promise<{ address: string; family: number }[]>;

const defaultResolver: WebhookResolver = async (hostname) =>
  lookup(hostname, { all: true, verbatim: true });

/** Resolve the endpoint hostname and refuse the send when ANY
 *  resolved address is private/reserved (a name that answers both
 *  public and private is a rebinding attempt, not a coin to flip),
 *  or when resolution fails/answers nothing (fail closed — the
 *  fetch would fail anyway). IP-literal and dev-loopback hosts skip
 *  resolution: the literal check already judged them. Returns an
 *  error string, or null when the send may proceed. See the header
 *  for the TOCTOU residual this does not claim to close. */
export async function webhookDnsSendError(
  raw: string,
  resolveImpl: WebhookResolver = defaultResolver
): Promise<string | null> {
  let url: URL;
  try { url = new URL(raw); } catch { return "endpoint url is not a valid URL"; }
  const host = url.hostname.toLowerCase().replace(/^\[|\]$/g, "");
  if (isLoopbackHost(host) || /^\d{1,3}(\.\d{1,3}){3}$/.test(host) || host.includes(":")) {
    return null;
  }
  let addresses: { address: string; family: number }[];
  try {
    addresses = await resolveImpl(host);
  } catch {
    return "endpoint hostname could not be resolved";
  }
  if (!addresses || addresses.length === 0) {
    return "endpoint hostname could not be resolved";
  }
  if (addresses.some((a) => isPrivateOrReservedIp(a.address))) {
    return "endpoint hostname resolves to a private address";
  }
  return null;
}

/**
 * Claim and attempt due pending deliveries. Sequential by design —
 * one POST at a time, bounded by `limit` — so a run's worst-case
 * duration is limit × timeoutMs and a slow partner cannot starve
 * the pool. `fetchImpl` is the test seam: tests inject a mock and
 * never make live external calls.
 */
export async function deliverDueWebhooks(opts: {
  distributorId?: number;
  limit?: number;
  timeoutMs?: number;
  now?: Date;
  fetchImpl?: WebhookFetch;
  /** DNS resolution seam for the SSRF check. Defaults to real
   *  dns.lookup on the real-network path. When a mock fetchImpl is
   *  injected without a resolver, resolution is skipped — that
   *  combination is the test seam and makes no real network call,
   *  so there is nothing to protect; production callers inject
   *  neither and always get the check. */
  resolveImpl?: WebhookResolver;
} = {}): Promise<WebhookDeliverySummary> {
  try {
    assertPartnerSecretKeyConfigured();
  } catch {
    return { ...EMPTY, disabled: true };
  }
  const now = opts.now ?? new Date();
  // Send-time clock: an injected `now` is the run's base time and
  // real elapsed time is added, so each send is signed when it is
  // sent (never with a stale run-start timestamp), while tests that
  // inject a future clock still verify against it.
  const runStartReal = Date.now();
  const sendNow = () => new Date(now.getTime() + (Date.now() - runStartReal));
  const limit = Math.min(500, Math.max(1, opts.limit ?? WEBHOOK_DEFAULT_LIMIT));
  const timeoutMs = Math.max(100, opts.timeoutMs ?? WEBHOOK_DEFAULT_TIMEOUT_MS);
  const fetchImpl: WebhookFetch = opts.fetchImpl ?? ((url, init) => fetch(url, init));
  const summary: WebhookDeliverySummary = { ...EMPTY };
  // Per-row claim (v0.23.5): each delivery is leased immediately
  // before its own send, with a lease covering that one send
  // (timeout + margin). Batch-claiming up to `limit` rows under one
  // 120s lease let the lease expire mid-run (limit x timeout far
  // exceeds it), so a second run re-claimed and duplicated sends.
  // Suspended workspaces are paused: their rows are never claimed.
  for (let sent = 0; sent < limit; sent++) {
    const claimNow = sendNow();
    const leaseUntil = new Date(claimNow.getTime() + Math.max(WEBHOOK_CLAIM_LEASE_MS, timeoutMs + 60_000)).toISOString();
    const row = (await getPool().query(
      `UPDATE webhook_deliveries d SET next_retry_at=$1
       WHERE d.id = (
         SELECT wd.id FROM webhook_deliveries wd
         JOIN distributors dist ON dist.id = wd.distributor_id
         WHERE wd.status='pending' AND coalesce(dist.status,'approved') <> 'suspended'
           AND (wd.next_retry_at IS NULL OR wd.next_retry_at <= $2)
           AND ($3::int IS NULL OR wd.distributor_id = $3)
         ORDER BY wd.created_at, wd.id LIMIT 1)
         AND d.status='pending'
         AND (d.next_retry_at IS NULL OR d.next_retry_at <= $2)
       RETURNING d.id, d.distributor_id`,
      [leaseUntil, claimNow.toISOString(), opts.distributorId ?? null]
    )).rows[0] as { id: number; distributor_id: number } | undefined;
    if (!row) break;
    summary.claimed++;
    const distributorId = Number(row.distributor_id);
    const deliveryId = Number(row.id);
    let req;
    try {
      req = await buildDeliveryRequest(distributorId, deliveryId, Math.floor(sendNow().getTime() / 1000));
    } catch {
      // Signing failed — almost always a rotated/lost
      // DUEMATE_PARTNER_SECRET_KEY. Count it as a failed attempt
      // with a generic reason; never leak secret material.
      const marked = await markDeliveryResult({
        distributorId, deliveryId, ok: false, now: sendNow(),
        error: "signing failed: endpoint secret cannot be decrypted (DUEMATE_PARTNER_SECRET_KEY changed?)",
      });
      if (marked?.status === "failed") summary.failed++; else summary.retryScheduled++;
      continue;
    }
    if (!req) {
      // Endpoint disabled (or delivery resolved) since emit: do not
      // POST, do not burn an attempt. Park it an hour out so runs
      // don't spin on it; it stays visibly pending for the owner.
      await getPool().query(
        `UPDATE webhook_deliveries SET next_retry_at=$3
         WHERE id=$1 AND distributor_id=$2 AND status='pending'`,
        [deliveryId, distributorId, new Date(sendNow().getTime() + 3600_000).toISOString()]
      );
      summary.skipped++;
      continue;
    }
    const urlError =
      webhookUrlSendError(req.url) ??
      (opts.resolveImpl || !opts.fetchImpl
        ? await webhookDnsSendError(req.url, opts.resolveImpl)
        : null);
    if (urlError) {
      const marked = await markDeliveryResult({
        distributorId, deliveryId, ok: false, now: sendNow(), error: urlError,
      });
      if (marked?.status === "failed") summary.failed++; else summary.retryScheduled++;
      continue;
    }
    let status: number | null = null;
    let error = "";
    try {
      const res = await fetchImpl(req.url, {
        method: "POST",
        headers: req.headers,
        body: req.body,
        redirect: "manual",
        signal: AbortSignal.timeout(timeoutMs),
      });
      status = res.status;
      // The response body is never read or stored; cancel it so the
      // socket is released instead of draining a hostile body.
      try { await res.body?.cancel?.(); } catch { /* already closed */ }
      if (status < 200 || status >= 300) error = `HTTP ${status}`;
    } catch (e) {
      const name = e instanceof Error ? e.name : "";
      error = name === "TimeoutError" || name === "AbortError"
        ? `timeout after ${timeoutMs}ms`
        : "network error reaching endpoint";
    }
    const marked = await markDeliveryResult({
      distributorId, deliveryId, ok: error === "",
      responseStatus: status, error, now: sendNow(),
    });
    if (marked?.status === "delivered") summary.delivered++;
    else if (marked?.status === "failed") summary.failed++;
    else if (marked) summary.retryScheduled++;
    else summary.skipped++; // another run resolved it first; never overwritten
  }
  return summary;
}

// --- Opportunistic trigger ------------------------------------------------
// Fire-and-forget drain of one workspace's due deliveries, called
// after invoice creation. Never throws, never blocks the caller,
// and coalesces concurrent triggers for the same workspace.
// Enabled in production by default; DUEMATE_WEBHOOK_OPPORTUNISTIC
// =off disables it, =on enables it elsewhere. Outside production
// it stays off unless explicitly enabled, so tests and dev runs
// never make live external calls by surprise.

const inFlight = new Map<number, Promise<WebhookDeliverySummary | null>>();

export function opportunisticWebhookEnabled(): boolean {
  const flag = (process.env.DUEMATE_WEBHOOK_OPPORTUNISTIC ?? "").trim().toLowerCase();
  if (["off", "0", "false", "no"].includes(flag)) return false;
  if (["on", "1", "true", "yes"].includes(flag)) return true;
  return process.env.NODE_ENV === "production";
}

export function triggerWebhookDeliverySafe(
  distributorId: number,
  opts: { fetchImpl?: WebhookFetch; timeoutMs?: number; resolveImpl?: WebhookResolver } = {}
): Promise<WebhookDeliverySummary | null> {
  if (!opportunisticWebhookEnabled()) return Promise.resolve(null);
  const existing = inFlight.get(distributorId);
  if (existing) return existing;
  const run = deliverDueWebhooks({
    distributorId, limit: 20, timeoutMs: opts.timeoutMs,
    fetchImpl: opts.fetchImpl, resolveImpl: opts.resolveImpl,
  })
    .catch((e) => {
      console.error("[DueMate] webhook delivery trigger failed:",
        e instanceof Error ? e.message : e);
      return null;
    })
    .finally(() => { inFlight.delete(distributorId); });
  inFlight.set(distributorId, run);
  return run;
}
