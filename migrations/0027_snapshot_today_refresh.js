// v0.23.8 live-test fix: today's snapshot refreshes intraday so
// ageing/close-out reconcile with the live dashboard (6000 vs 7650).
// Past days stay immutable; deletes stay forbidden. Only an UPDATE
// of the current Dhaka business date, keeping distributor + date,
// is allowed.
exports.up = pgm => pgm.sql(`
CREATE OR REPLACE FUNCTION receivables_snapshots_immutable() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'UPDATE'
     AND OLD.business_date = (now() AT TIME ZONE 'Asia/Dhaka')::date
     AND NEW.business_date = OLD.business_date
     AND NEW.distributor_id = OLD.distributor_id THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'receivables_snapshots are immutable: % is not allowed', TG_OP
    USING ERRCODE = 'raise_exception';
END;
$$ LANGUAGE plpgsql;
`);
exports.down = pgm => pgm.sql(`
CREATE OR REPLACE FUNCTION receivables_snapshots_immutable() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'receivables_snapshots are immutable: % is not allowed', TG_OP
    USING ERRCODE = 'raise_exception';
END;
$$ LANGUAGE plpgsql;
`);
