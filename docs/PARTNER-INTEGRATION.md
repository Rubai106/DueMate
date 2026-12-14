# Partner integration

Read-only partner access to one DueMate workspace, plus outbound
webhook notifications. Machine-readable contract:
[`openapi-partner.yaml`](./openapi-partner.yaml). Implementation:
`lib/partner.ts`, `app/api/partner/v1/`, migration `0022`.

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

URLs must be `https` (`http` only for localhost development) and must
not embed credentials. Currently one event exists: `invoice.created`,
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

### Delivery status — honest current state

Emitting records one **pending delivery row** per subscribed endpoint
(`webhook_deliveries`), idempotently per idempotency key. **No HTTP
sender worker runs yet**: deliveries are recorded and retry-tracked
(`buildDeliveryRequest` builds the exact signed request with a fresh
signature per attempt; `markDeliveryResult` records the outcome with
exponential backoff, 1m→1h, max 5 attempts, then `failed`), but
nothing POSTs them until a sender is wired to that seam. Do not build
a partner launch on webhook arrival until that sender exists; poll
the read-only invoices API instead.

## Onboarding funnel (internal)

`funnel_events` (migration `0022`, `lib/funnel.ts`) records one row
per workspace per milestone — `workspace_created`, `first_shop`,
`first_invoice`, `first_retailer_link` — wired into the register,
shops, invoices, and retailer-links routes through a failure-safe
wrapper. Aggregate only: no names, phones, emails, or free text, and
`funnelAggregate()` returns counts/conversion, never per-workspace
rows.
