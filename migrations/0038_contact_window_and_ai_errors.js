// v0.26.0 — additive.
// 1. workspace_changes may record 'contact_window' edits: the owner can
//    now set the contact window in Settings, and every change is kept
//    (old and new value, who, when) in the existing append-only log.
// 2. provider_usage_events.error_kind: why an AI request failed
//    ('auth', 'rate_limit', 'server', 'network', 'timeout',
//    'bad_response'). Settings and Practice read the same row, so an
//    invalid key shows as "authentication failed" on both pages
//    instead of a generic failure. NULL for successes and older rows.
// down() refuses: the log and the failure reasons are audit history.
exports.up = pgm => pgm.sql(`
ALTER TABLE workspace_changes DROP CONSTRAINT IF EXISTS workspace_changes_field_check;
ALTER TABLE workspace_changes ADD CONSTRAINT workspace_changes_field_check
  CHECK (field IN ('name','owner_name','contact_window'));
ALTER TABLE provider_usage_events ADD COLUMN IF NOT EXISTS error_kind text;
ALTER TABLE provider_usage_events DROP CONSTRAINT IF EXISTS provider_usage_events_error_kind_check;
ALTER TABLE provider_usage_events ADD CONSTRAINT provider_usage_events_error_kind_check
  CHECK (error_kind IS NULL OR error_kind IN ('auth','rate_limit','server','network','timeout','bad_response','not_configured'));
`);
exports.down = () => { throw Error("Contact-window history and AI failure reasons must be preserved"); };
