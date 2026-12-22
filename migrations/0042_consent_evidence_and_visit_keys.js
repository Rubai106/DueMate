// v0.28.0 — additive. No existing business row is rewritten.
// 1. consent_events.evidence: staff who record that a retailer agreed must
//    say what was said and when; the text was required and then dropped
//    (AUTH-5). record_consent_event() now reads it from the
//    transaction-local setting 'duemate.consent_evidence', set by
//    lib/db.ts setPermission. NULL for every other event and older rows.
// 2. An index for "the last thing this retailer said", which the
//    no-contact rule reads (lib/consent.ts NO_CONTACT_SQL).
// 3. shops.contact_note may hold 300 characters, the limit every form and
//    route already used; 201-300 used to fail with a 500 (F4).
// 4. field_visits.request_key: a retried SR visit returns the first one
//    instead of a second visit and a second counted contact (F18).
// down() refuses: consent evidence is audit history.
// The previous version may still be serving while this runs. Tables are
// locked in the order it uses them (visit, shop, consent), waits are short,
// and scripts/migrate.mjs tries again if a request got in the way.
exports.up = pgm => pgm.sql(`
SET LOCAL lock_timeout = '5s';
LOCK TABLE field_visits IN ACCESS EXCLUSIVE MODE;
LOCK TABLE shops IN ACCESS EXCLUSIVE MODE;
LOCK TABLE consent_events IN ACCESS EXCLUSIVE MODE;
ALTER TABLE consent_events ADD COLUMN IF NOT EXISTS evidence text;
CREATE INDEX IF NOT EXISTS consent_events_shop ON consent_events(shop_id, id);
CREATE OR REPLACE FUNCTION record_consent_event() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO consent_events(shop_id,actor,channel,scope,version,allowed,evidence)
    VALUES(NEW.shop_id,NEW.captured_by,NEW.channel,NEW.scope,NEW.consent_version,NEW.calls_allowed,
           NULLIF(current_setting('duemate.consent_evidence', true), ''));
  RETURN NEW;
END $$;

ALTER TABLE shops DROP CONSTRAINT IF EXISTS shops_contact_note_check;
ALTER TABLE shops ADD CONSTRAINT shops_contact_note_check CHECK (contact_note IS NULL OR length(contact_note) <= 300);

ALTER TABLE field_visits ADD COLUMN IF NOT EXISTS request_key text;
CREATE UNIQUE INDEX IF NOT EXISTS field_visits_request_key
  ON field_visits(distributor_id, recorded_by, request_key) WHERE request_key IS NOT NULL;
`);
exports.down = () => { throw Error("Consent evidence and visit request keys are audit history and must be preserved"); };
