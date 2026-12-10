// 0003_consent — strict consent (v0.19.0, item A1).
//
// A call is only authorised by a RECORDED retailer grant: the grant
// carries a consent version + the timestamp it was given. Two new
// columns on shop_permissions:
//
//   consent_version    — which consent wording the retailer agreed to
//                         ('1' for a retailer-channel grant,
//                         'demo-1' for the demo exemption, NULL when
//                         no consent is recorded — e.g. a staff toggle)
//   consent_granted_at — when the grant was given (NULL likewise)
//
// The backfill records what already exists so the migration never
// silently widens or narrows who may be called:
//
//   - seed-demo rows that allow calls get the DEMO grant
//     (consent_version 'demo-1', granted at the row's captured_at):
//     the five demo shops keep working for the pitch/demo flow, and
//     the exemption is a recorded grant with a version + timestamp,
//     not a hole in the gate — see lib/consent.ts hasCallConsent.
//   - retailer-channel rows (retailer-phone / retailer-in-person)
//     that allow calls get consent_version '1' at their captured_at:
//     the retailer did grant it; the version records under which
//     wording. (No retailer-link rows can exist yet — that channel
//     is new in v0.19.0.)
//   - staff-toggle rows get NOTHING: a staff toggle alone never
//     authorises a call after this migration. Staff must ask the
//     retailer to grant on their own link page (/retailer), or
//     record an in-person / on-call grant with channel
//     retailer-in-person / retailer-phone.
//
// A revoked grant (calls_allowed false) keeps NULLs: withdrawing
// consent wipes the recorded grant, so re-granting must record a
// fresh version + timestamp.

exports.up = (pgm) => {
  pgm.sql(`
    ALTER TABLE shop_permissions
      ADD COLUMN IF NOT EXISTS consent_version TEXT,
      ADD COLUMN IF NOT EXISTS consent_granted_at TIMESTAMPTZ;
    -- Demo exemption, recorded: the seeded demo shops carry a demo
    -- grant (version 'demo-1'), so the demo/pitch flow still works.
    UPDATE shop_permissions
      SET consent_version = 'demo-1',
          consent_granted_at = COALESCE(captured_at, now())
      WHERE calls_allowed AND channel = 'seed-demo'
        AND consent_version IS NULL;
    -- Retailer-channel grants already on file get version '1' at
    -- the time they were captured.
    UPDATE shop_permissions
      SET consent_version = '1',
          consent_granted_at = COALESCE(captured_at, now())
      WHERE calls_allowed
        AND channel IN ('retailer-phone', 'retailer-in-person')
        AND consent_version IS NULL;
  `);
};

exports.down = (pgm) => {
  pgm.sql(`
    ALTER TABLE shop_permissions
      DROP COLUMN IF EXISTS consent_version,
      DROP COLUMN IF EXISTS consent_granted_at;
  `);
};
