// v0.23.0 max-defensible improvement: additive only. down() refuses —
// snapshots/contact/usage history must be retained; rollback = restore
// from backup, never deploy below this version once data exists.
exports.up = pgm => pgm.sql(`
CREATE TABLE receivables_snapshots(
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 distributor_id integer NOT NULL REFERENCES distributors(id),
 business_date date NOT NULL,
 captured_at timestamptz NOT NULL DEFAULT now(),
 capture_source text NOT NULL DEFAULT 'opportunistic' CHECK(capture_source IN('opportunistic','manual','cli','scheduled','test','perf')), definition_version integer NOT NULL DEFAULT 1,
 total_outstanding bigint NOT NULL, current_debt bigint NOT NULL,
 buckets jsonb NOT NULL, disputed bigint NOT NULL, in_review bigint NOT NULL,
 pending_cash bigint NOT NULL, pending_credits bigint NOT NULL,
 verified_allocated bigint NOT NULL, approved_credits bigint NOT NULL,
 outstanding_invoices integer NOT NULL, shops_with_debt integer NOT NULL,
 promised_open bigint NOT NULL DEFAULT 0, written_off bigint NOT NULL DEFAULT 0,
 UNIQUE(distributor_id,business_date), CHECK(total_outstanding>=0 AND disputed>=0 AND pending_cash>=0));
CREATE INDEX receivables_snapshots_dist_date ON receivables_snapshots(distributor_id,business_date DESC);
CREATE TABLE plans(
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, code text NOT NULL,
 version integer NOT NULL, name text NOT NULL,
 max_shops integer, max_invoices integer, max_staff integer, max_ai_per_month integer,
 features jsonb NOT NULL DEFAULT '{}', price_minor bigint, currency text NOT NULL DEFAULT 'BDT',
 grace_days integer NOT NULL DEFAULT 7, effective_from timestamptz NOT NULL DEFAULT now(),
 created_by text NOT NULL DEFAULT 'system', UNIQUE(code,version));
CREATE TABLE workspace_plans(
 distributor_id integer PRIMARY KEY REFERENCES distributors(id),
 plan_id bigint NOT NULL REFERENCES plans(id), assigned_at timestamptz NOT NULL DEFAULT now(),
 assigned_by text NOT NULL, trial_ends_at timestamptz);
CREATE TABLE plan_assignment_audit(
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 distributor_id integer NOT NULL REFERENCES distributors(id),
 old_plan_id bigint REFERENCES plans(id), new_plan_id bigint NOT NULL REFERENCES plans(id),
 actor text NOT NULL, reason text NOT NULL DEFAULT '', created_at timestamptz NOT NULL DEFAULT now());
CREATE INDEX plan_audit_dist ON plan_assignment_audit(distributor_id,created_at DESC);
INSERT INTO plans(code,version,name,max_shops,max_invoices,max_staff,max_ai_per_month,features,price_minor,grace_days,created_by) VALUES
 ('trial',1,'Trial',20,100,NULL,20,'{"bookkeeping":true,"retailer_links":true,"ai_negotiation":false,"bkash_links":false}',NULL,7,'migration-0021'),
 ('approved',1,'Approved (pricing not set)',NULL,NULL,NULL,NULL,'{"bookkeeping":true,"retailer_links":true,"ai_negotiation":true,"bkash_links":true}',NULL,7,'migration-0021');
CREATE TABLE provider_rate_cards(
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, provider text NOT NULL, model text NOT NULL,
 version integer NOT NULL, currency text NOT NULL, source text NOT NULL,
 input_per_million_minor bigint, output_per_million_minor bigint, audio_per_hour_minor bigint,
 effective_from timestamptz NOT NULL DEFAULT now(), created_by text NOT NULL,
 UNIQUE(provider,model,version));
CREATE TABLE provider_usage_events(
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 distributor_id integer REFERENCES distributors(id), provider text NOT NULL, model text NOT NULL,
 feature text NOT NULL, request_type text NOT NULL, success boolean NOT NULL,
 input_tokens bigint, output_tokens bigint, audio_seconds numeric,
 rate_card_id bigint REFERENCES provider_rate_cards(id),
 idempotency_key text NOT NULL UNIQUE, created_at timestamptz NOT NULL DEFAULT now());
CREATE INDEX provider_usage_dist_time ON provider_usage_events(distributor_id,created_at DESC);
CREATE TABLE collection_policy_settings(
 distributor_id integer PRIMARY KEY REFERENCES distributors(id),
 max_attempts_7d integer NOT NULL DEFAULT 3 CHECK(max_attempts_7d BETWEEN 1 AND 7),
 cooldown_hours integer NOT NULL DEFAULT 48 CHECK(cooldown_hours BETWEEN 4 AND 336),
 quiet_start_hour integer NOT NULL DEFAULT 20 CHECK(quiet_start_hour BETWEEN 18 AND 23),
 quiet_end_hour integer NOT NULL DEFAULT 9 CHECK(quiet_end_hour BETWEEN 6 AND 12),
 updated_by text NOT NULL DEFAULT 'system', updated_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE contact_events(
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 distributor_id integer NOT NULL REFERENCES distributors(id),
 shop_id integer REFERENCES shops(id), invoice_id integer REFERENCES invoices(id),
 event_type text NOT NULL, actor text NOT NULL, outcome text NOT NULL DEFAULT 'attempted',
 policy_result text NOT NULL DEFAULT '', created_at timestamptz NOT NULL DEFAULT now());
CREATE INDEX contact_events_shop_time ON contact_events(distributor_id,shop_id,created_at DESC);
CREATE TABLE ai_decision_traces(
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 distributor_id integer REFERENCES distributors(id), invoice_id integer REFERENCES invoices(id),
 ruleset_version text NOT NULL, event_type text NOT NULL, intent text NOT NULL,
 clarification boolean NOT NULL DEFAULT false, confirmed boolean NOT NULL DEFAULT false,
 financial_action text NOT NULL DEFAULT 'none', policy_result text NOT NULL DEFAULT '',
 provider text, model text, actor text NOT NULL, source_hash text NOT NULL DEFAULT '',
 created_at timestamptz NOT NULL DEFAULT now());
CREATE INDEX ai_traces_dist_time ON ai_decision_traces(distributor_id,created_at DESC);
`);
exports.down = () => { throw Error("0021 history tables must be retained; restore from backup to roll back"); };
