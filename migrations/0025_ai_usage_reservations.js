// Atomic AI usage reservations (v0.23.4 audit): the monthly AI cap
// was check-then-record, so concurrent requests near the cap could
// all pass, and a failed usage write after a successful provider
// call silently uncounted the spend. Now the provider_usage_events
// row is inserted BEFORE the provider call with status='reserved'
// (it counts against the cap from that moment), then finalized with
// the actual outcome/usage. A finalize write that fails leaves the
// reservation counting — never an uncounted provider call.
// status='released' is only for a reservation whose provider call
// provably never happened (released rows do not count).
// Existing rows are finalized history. down() drops the columns:
// reservations in flight at rollback become ordinary usage rows.
exports.up = pgm => pgm.sql(`
ALTER TABLE provider_usage_events
  ADD COLUMN IF NOT EXISTS status text NOT NULL DEFAULT 'finalized'
    CHECK (status IN ('reserved','finalized','released')),
  ADD COLUMN IF NOT EXISTS finalized_at timestamptz;
CREATE INDEX IF NOT EXISTS provider_usage_dist_status_time
  ON provider_usage_events(distributor_id,status,created_at DESC);
`);
exports.down = pgm => pgm.sql(`
DROP INDEX IF EXISTS provider_usage_dist_status_time;
ALTER TABLE provider_usage_events
  DROP COLUMN IF EXISTS finalized_at,
  DROP COLUMN IF EXISTS status;
`);
