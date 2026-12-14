// Receivables snapshots are point-in-time history: once captured, a
// snapshot row must never be rewritten or removed, or every trend /
// close-out comparison built on it silently changes meaning. This
// migration enforces that in the database (not just by convention
// in lib/intelligence-db.ts, which only ever inserts): a BEFORE
// UPDATE OR DELETE trigger raises on any attempt.
//
// down() is truthful and narrow: it drops the trigger and its
// function — removing the protection only. It does not (and cannot)
// restore any snapshot data, because up() changed no data; rolling
// back simply returns to the pre-0024 state where immutability was
// convention-only. Re-running up() reinstates the protection.
exports.up = pgm => pgm.sql(`
CREATE OR REPLACE FUNCTION receivables_snapshots_immutable() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'receivables_snapshots are immutable: % is not allowed', TG_OP
    USING ERRCODE = 'raise_exception';
END;
$$ LANGUAGE plpgsql;
DROP TRIGGER IF EXISTS receivables_snapshots_immutable ON receivables_snapshots;
CREATE TRIGGER receivables_snapshots_immutable
  BEFORE UPDATE OR DELETE ON receivables_snapshots
  FOR EACH ROW EXECUTE FUNCTION receivables_snapshots_immutable();
`);
exports.down = pgm => pgm.sql(`
DROP TRIGGER IF EXISTS receivables_snapshots_immutable ON receivables_snapshots;
DROP FUNCTION IF EXISTS receivables_snapshots_immutable();
`);
