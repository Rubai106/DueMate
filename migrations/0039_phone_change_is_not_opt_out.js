// v0.26.0 — a corrected phone number is not the retailer opting out.
//
// The contact_history trigger (0004) ends call permission when a shop's
// phone changes — right, because permission was given for the old
// number. But it kept the row's channel (e.g. 'retailer-link'), so
// every screen read "withdrawn on a retailer channel" as "the retailer
// asked not to be contacted": correcting an invalid number such as
// "abc" made the retailer look opted out and blocked visits and bill
// links too.
//
// 1. The trigger now marks the change with channel 'contact-change'
//    (calls off, no consent — a new grant is needed for the new
//    number; visits and links stay possible).
// 2. Existing rows that were turned off BY THIS TRIGGER are relabelled.
//    They are found exactly: the permission's withdrawn_at equals the
//    valid_until the same trigger wrote on the shop's previous contact
//    assignment (one transaction, one now()). A real retailer
//    withdrawal never matches that. The consent_history trigger records
//    each relabel as a new consent_events row, so the change is audited
//    and the old state stays in the history.
// down() refuses: undoing would re-mark people as opted out.
exports.up = pgm => pgm.sql(`
CREATE OR REPLACE FUNCTION record_contact_assignment() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP='UPDATE' THEN
    IF NEW.phone IS NOT DISTINCT FROM OLD.phone THEN RETURN NEW; END IF;
    UPDATE contact_assignments SET valid_until=now() WHERE shop_id=NEW.id AND valid_until IS NULL;
    DELETE FROM retailer_sessions WHERE shop_id=NEW.id;
    DELETE FROM retailer_links WHERE shop_id=NEW.id;
    -- Preserve a real retailer withdrawal: only a grant (or a non-retailer
    -- off state) becomes 'contact-change'. An opted-out retailer stays
    -- opted out when staff correct the number.
    UPDATE shop_permissions
       SET calls_allowed=false, withdrawn_at=now(), channel='contact-change', captured_by='system:phone-changed',
           consent_version=NULL, consent_granted_at=NULL
     WHERE shop_id=NEW.id
       AND NOT (calls_allowed=false AND channel LIKE 'retailer%');
  END IF;
  IF NEW.phone <> '' THEN INSERT INTO contact_assignments(shop_id,contact) VALUES(NEW.id,NEW.phone); END IF;
  RETURN NEW;
END $$;

UPDATE shop_permissions p
   SET channel='contact-change', captured_by='system:phone-changed', consent_version=NULL, consent_granted_at=NULL
 WHERE p.withdrawn_at IS NOT NULL AND p.calls_allowed = false AND p.channel LIKE 'retailer%'
   AND EXISTS (SELECT 1 FROM contact_assignments a WHERE a.shop_id = p.shop_id AND a.valid_until = p.withdrawn_at)
   -- Never relabel a shop that really withdrew before the phone change:
   -- its consent history has a retailer-channel refusal strictly before
   -- the trigger's timestamp.
   AND NOT EXISTS (SELECT 1 FROM consent_events e WHERE e.shop_id = p.shop_id
                     AND e.allowed = false AND e.channel LIKE 'retailer%'
                     AND e.recorded_at < p.withdrawn_at);
`);
exports.down = () => { throw Error("Relabelled phone-change rows must not be turned back into opt-outs"); };
