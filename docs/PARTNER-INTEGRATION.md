# Partner integration

Read-only partner access to one DueMate workspace, plus outbound
webhook notifications. Checked against the code at v0.26.0: the
partner contract did not change in that release. What leaves
DueMate through this surface is ids and money identity only (see
the payload notes below) — no shop name, no phone number. Machine-readable contract:
[`openapi-partner.yaml`](./openapi-partner.yaml). Implementation:
`lib/partner.ts`, `lib/webhook-sender.ts`, `app/api/partner/v1/`, migration `0022`.

## What exists, and what deliberately does not

- **Read-only.** The only partner scope is `invoices:read`. There is
  no write scope, no partner POST for ledger data, and no inbound
  webhook handler. A webhook delivery result updates only the
  delivery record — **webhooks can never create, settle, or control a
  ledger entry.**
- **Tenant-scoped.** A key belongs to exactly one workspace
  (distributor). The key decides the tenant; requests carry no
  distributor parameter to tamper with.
- **One market.** DueMate serves BD only: BDT, `Asia/Dhaka`, `+880`
  phones, English/Bangla (`lib/market.ts`). Other markets are defined
  in config but **disabled**; there is no multi-currency ledger, no FX
  conversion, and cross-currency aggregation is refused in code.
- **Money identity.** Partner amounts are integer minor units
  (`amount_minor`, paisa for BDT) with an explicit `currency`. The
  ledger stores whole-taka integers; conversion is exact (`×100`),
  never rounded.

## API keys

Keys look like `dm_live_…`, are stored only as SHA-256 hashes, can
expire, and are revocable. The raw key is shown exactly once at issue
time. There is no public self-serve key endpoint — issuance is an
operator/owner action through `issuePartnerKey` in `lib/partner.ts`
(and `revokePartnerKey` / `listPartnerKeys` for lifecycle). Treat a
leaked key as compromised: revoke it, issue a new one.

```http
GET /api/partner/v1/invoices?limit=200&offset=0
Authorization: Bearer dm_live_…
```

(`x-api-key: dm_live_…` is also accepted.) Response:
`{ data: [{ id, number, shop_id, amount_minor, currency, due_date,
status }], page: { limit, offset, total }, market: "BD" }`.
Unknown, revoked, and expired keys all answer the same `401`.

## Webhooks

The workspace **owner** (admin session + CSRF) registers endpoints:

```http
POST /api/partner/v1/webhooks
{ "url": "https://partner.example/hooks/duemate", "events": ["invoice.created"] }
```

The response contains the signing secret (`whsec_…`) **once**. The
server stores it AES-256-GCM-encrypted under
`DUEMATE_PARTNER_SECRET_KEY` (32 bytes, 64 hex chars or base64). If
that env var is unset, registration refuses with `503` rather than
storing a secret unencrypted — set it before enabling webhooks, and
back it up: losing it means registered endpoints can no longer be
signed for and must be re-registered. Rotating it has the same effect.

URLs must be `https` and must not embed credentials. In production,
loopback and private addresses are rejected outright — `http` and
localhost/127.0.0.1/[::1] endpoints are accepted only for local
development outside production. A public hostname is also
DNS-checked: if it resolves to a loopback, private, link-local or
metadata address, it is refused (see send-time SSRF posture below). Currently one event exists: `invoice.created`,
emitted when an invoice is created through the staff API. The payload
carries ids and money identity only — no shop name, no phone number.

### Verifying a delivery

Headers: `X-DueMate-Event`, `X-DueMate-Delivery`, `Idempotency-Key`,
and `X-DueMate-Signature: t=<unix>,v1=<hex>`, where `v1` is
HMAC-SHA256 of `"<t>.<raw body>"` keyed with the endpoint secret.
Verify against the **exact raw body**, compare in constant time, and
reject timestamps more than 300 seconds from your clock (replay
window). `verifyWebhookSignature` in `lib/partner.ts` is the reference
implementation. Deduplicate on `Idempotency-Key`
(`invoice.created:<distributor_id>:<invoice_id>`).

### Delivery — sender worker

Emitting records one **pending delivery row** per subscribed endpoint
(`webhook_deliveries`), idempotently per idempotency key. The sender
(`lib/webhook-sender.ts`) POSTs due deliveries with the signed
request above and records each outcome on the delivery row:
2xx → `delivered`; anything else (non-2xx, timeout, network error,
redirect — redirects are never followed) → retry with exponential
backoff (1m, 2m, 4m, 8m, capped 1h), max 5 attempts, then `failed`.
Every attempt carries the **same `Idempotency-Key`** (deduplicate on
it) and a **fresh signature timestamp**, so retries stay inside the
300s replay window. Concurrent sender runs claim rows atomically
and never POST the same delivery twice.

There is **no mandatory worker process**. Two triggers drain due
deliveries:

- **CLI (reliable path):** `npm run webhooks:deliver`
  (`scripts/webhook-deliver.ts`; `--limit`, `--distributor`,
  `--timeout-ms`). Schedule it every minute or few minutes with
  cron / a systemd timer / Render cron. Exit `0` = run completed
  (retries rescheduled is normal), `2` = disabled (see below),
  `1` = failure. Each run prints a JSON summary
  (`claimed/delivered/retryScheduled/failed/skipped`).
- **Opportunistic:** after an invoice is created, the app
  fire-and-forget drains that workspace's due deliveries, so the
  first attempt usually lands within seconds. On by default in
  production; `DUEMATE_WEBHOOK_OPPORTUNISTIC=off` disables it, `=on`
  enables it outside production. Retries run on the scheduled tick
  ping (`/api/calls/auto/tick`, same free external scheduler that wakes
  the instance; Render cron is paid and not declared in render.yaml),
  or the CLI. While the free instance sleeps, retries wait. Pending /
  exhausted / delivered backlog counts show on the Partner page and in
  the tick response (`webhookBacklog`).

The sender **fails closed without `DUEMATE_PARTNER_SECRET_KEY`**:
with the key unset or malformed, a run claims nothing, sends
nothing, and burns no retry attempts (CLI exit `2`). If the key was
rotated, stored secrets no longer decrypt; those attempts fail with
a generic signing error and the endpoints must be re-registered.

Send-time SSRF posture: the stored URL is re-validated on every
attempt, not just at registration — https only in production
(http/localhost accepted only for local development outside
production; loopback endpoints are rejected in production), no
embedded credentials, and literal private/link-local/metadata
addresses refused. Since v0.23.6 the hostname is resolved once at
send time, every answer is validated (any loopback, private,
link-local or metadata answer refuses the delivery), and the
connection is pinned to a validated address via a lookup override
— there is no second resolution for DNS rebinding to exploit.
TLS SNI/certificate validation and the Host header still use the
original hostname. This is strong SSRF mitigation, not a claim of
complete SSRF-proofing: egress-filtering the sender remains
recommended defence in depth. Redirects are not followed, and
each attempt times out (10s default).

## Onboarding funnel (internal)

`funnel_events` (migration `0022`, `lib/funnel.ts`) records one row
per workspace per milestone — `workspace_created`, `first_shop`,
`first_invoice`, `first_retailer_link` — wired into the register,
shops, invoices, and retailer-links routes through a failure-safe
wrapper. Aggregate only: no names, phones, emails, or free text, and
`funnelAggregate()` returns counts/conversion, never per-workspace
rows.
