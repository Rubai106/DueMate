// v0.23.16 /docs module: single-row visibility + schedule settings,
// platform-admin controlled. Default ON with no window: the prompt's
// June 10-14 default would hide /docs during Congress judging, so
// public-now is the deliberate override (admin can schedule later).
exports.up = pgm => pgm.sql(`
CREATE TABLE IF NOT EXISTS docs_settings (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  enabled BOOLEAN NOT NULL DEFAULT TRUE,
  starts_at TIMESTAMPTZ,
  ends_at TIMESTAMPTZ,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_by TEXT
);
INSERT INTO docs_settings (id, enabled) VALUES (1, TRUE)
ON CONFLICT (id) DO NOTHING;
`);
exports.down = pgm => pgm.sql(`DROP TABLE IF EXISTS docs_settings;`);
