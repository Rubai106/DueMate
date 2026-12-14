// v0.23.1 partner integration + onboarding funnel: additive only.
// down() refuses — partner keys, webhook delivery history and funnel
// aggregates must be retained; rollback = restore from backup, never
// deploy below this version once data exists.
//
// Boundaries baked into the schema:
// - partner_keys stores only a SHA-256 hash of the key (never the key),
//   is tenant-scoped (distributor_id) and revocable (revoked_at).
// - webhook_endpoints stores the signing secret AES-256-GCM-encrypted
//   (lib/partner.ts, DUEMATE_PARTNER_SECRET_KEY), never plaintext.
// - webhook_deliveries is an outbound notification record ONLY. There
//   is no inbound webhook path and nothing here can write the ledger.
// - funnel_events is aggregate onboarding telemetry: one row per
//   (workspace, milestone), no names, phones, emails or free text.
exports.up = pgm => pgm.sql(`
CREATE TABLE partner_keys(
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 distributor_id integer NOT NULL REFERENCES distributors(id),
 label text NOT NULL DEFAULT '',
 key_prefix text NOT NULL,
 key_hash text NOT NULL UNIQUE,
 scopes jsonb NOT NULL DEFAULT '["invoices:read"]',
 created_by text NOT NULL DEFAULT 'operator',
 created_at timestamptz NOT NULL DEFAULT now(),
 last_used_at timestamptz,
 expires_at timestamptz,
 revoked_at timestamptz);
CREATE INDEX partner_keys_dist ON partner_keys(distributor_id,created_at DESC);
CREATE TABLE webhook_endpoints(
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 distributor_id integer NOT NULL REFERENCES distributors(id),
 url text NOT NULL,
 events jsonb NOT NULL DEFAULT '["invoice.created"]',
 secret_prefix text NOT NULL,
 secret_ciphertext text NOT NULL,
 active boolean NOT NULL DEFAULT true,
 created_by text NOT NULL DEFAULT 'owner',
 created_at timestamptz NOT NULL DEFAULT now(),
 disabled_at timestamptz);
CREATE INDEX webhook_endpoints_dist ON webhook_endpoints(distributor_id,created_at DESC);
CREATE TABLE webhook_deliveries(
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 distributor_id integer NOT NULL REFERENCES distributors(id),
 endpoint_id bigint NOT NULL REFERENCES webhook_endpoints(id),
 event_type text NOT NULL,
 idempotency_key text NOT NULL,
 payload jsonb NOT NULL,
 status text NOT NULL DEFAULT 'pending' CHECK(status IN('pending','delivered','failed')),
 attempts integer NOT NULL DEFAULT 0 CHECK(attempts>=0),
 next_retry_at timestamptz,
 last_attempt_at timestamptz,
 response_status integer,
 last_error text NOT NULL DEFAULT '',
 created_at timestamptz NOT NULL DEFAULT now(),
 delivered_at timestamptz,
 UNIQUE(endpoint_id,idempotency_key));
CREATE INDEX webhook_deliveries_due ON webhook_deliveries(status,next_retry_at) WHERE status='pending';
CREATE INDEX webhook_deliveries_dist ON webhook_deliveries(distributor_id,created_at DESC);
CREATE TABLE funnel_events(
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 distributor_id integer NOT NULL REFERENCES distributors(id),
 event_type text NOT NULL CHECK(event_type IN('workspace_created','first_shop','first_invoice','first_retailer_link')),
 source text NOT NULL DEFAULT 'app' CHECK(source IN('app','api','import','test')),
 occurred_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(distributor_id,event_type));
CREATE INDEX funnel_events_type_time ON funnel_events(event_type,occurred_at DESC);
`);
exports.down = () => { throw Error("0022 partner/funnel history must be retained; restore from backup to roll back"); };
