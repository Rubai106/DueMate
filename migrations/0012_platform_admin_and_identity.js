// v0.21.1 — Platform-admin correction, auditable workspace decisions and
// an honest (unverified) contact model.
//
// 1. Platform-admin privilege correction.
//    Migration 0011 ran `UPDATE users SET is_platform_admin = true WHERE
//    role = 'admin'`. Before v0.21.0 an 'admin' was already scoped to ONE
//    distributor (v0.11.16): a deployer could have created admin accounts
//    for several distributors through /api/users. 0011 silently gave every
//    one of them platform-wide authority (list every workspace, approve,
//    suspend, unsuspend). This migration narrows the grant to an explicit,
//    auditable designation:
//      * the bootstrap account — username `admin`, created only from
//        DUEMATE_ADMIN_PASSWORD by lib/admin-bootstrap.mjs — keeps it;
//      * any username listed in DUEMATE_PLATFORM_ADMIN_USERNAMES
//        (comma-separated, read when this migration runs) keeps it;
//      * every other user loses it.
//    Each retained or revoked flag is written to platform_admin_audit, an
//    append-only table (UPDATE/DELETE refused by trigger). Later grants
//    and revocations go through scripts/platform-admin.mjs, which writes
//    the same audit row in the same transaction.
//
// 2. Auditable workspace decisions.
//    workspace_status_events records every approve / suspend / unsuspend /
//    release with the acting platform admin and a reason. Approval must
//    carry a verification record (workspace_verifications): how the
//    platform admin confirmed that the owner controls the business and
//    the mobile number (phone call-back, in person, trade document) plus
//    a short note. Both tables are append-only.
//
// 3. Unverified contact model (no OTP — owner decision, 12 Dec 2026).
//    A mobile number typed at signup is a contact detail and a sign-in
//    name, never proof of possession. distributors.owner_mobile_verified_at
//    stays NULL until a platform admin records a verification. A number
//    that was squatted by an unverified trial workspace can be released
//    by a platform admin (the squatting account's sign-in name is moved
//    aside, the workspace is suspended, the event is recorded) so the
//    real owner can register. Nothing is deleted.
//
// Additive except for the narrowed flag; down() refuses, like 0011.

exports.up = (pgm) => {
  const configured = String(process.env.DUEMATE_PLATFORM_ADMIN_USERNAMES ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter((s) => /^[A-Za-z0-9._@+-]{1,80}$/.test(s));
  // Literal array built from validated names only (no quotes possible).
  const keepList = ["admin", ...configured].map((s) => `'${s}'`).join(", ");

  pgm.sql(`
    CREATE TABLE platform_admin_audit (
      id INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
      user_id INTEGER NOT NULL REFERENCES users(id),
      username TEXT NOT NULL,
      action TEXT NOT NULL CHECK (action IN ('retained', 'revoked', 'granted')),
      reason TEXT NOT NULL,
      actor TEXT NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now()
    );

    CREATE TABLE workspace_status_events (
      id INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
      distributor_id INTEGER NOT NULL REFERENCES distributors(id),
      actor_user_id INTEGER REFERENCES users(id),
      action TEXT NOT NULL CHECK (action IN ('approve', 'suspend', 'unsuspend', 'release_mobile')),
      from_status TEXT NOT NULL,
      to_status TEXT NOT NULL,
      reason TEXT NOT NULL DEFAULT '',
      created_at TIMESTAMPTZ NOT NULL DEFAULT now()
    );
    CREATE INDEX workspace_status_events_distributor ON workspace_status_events(distributor_id, id);

    CREATE TABLE workspace_verifications (
      id INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
      distributor_id INTEGER NOT NULL REFERENCES distributors(id),
      verified_by INTEGER NOT NULL REFERENCES users(id),
      method TEXT NOT NULL CHECK (method IN ('phone_callback', 'in_person', 'trade_document')),
      note TEXT NOT NULL CHECK (length(note) BETWEEN 5 AND 500),
      created_at TIMESTAMPTZ NOT NULL DEFAULT now()
    );
    CREATE INDEX workspace_verifications_distributor ON workspace_verifications(distributor_id, id);

    ALTER TABLE distributors
      ADD COLUMN owner_mobile_verified_at TIMESTAMPTZ;

    CREATE FUNCTION duemate_refuse_audit_change() RETURNS trigger AS $$
    BEGIN
      RAISE EXCEPTION 'append-only audit record: % is not allowed on %', TG_OP, TG_TABLE_NAME;
    END;
    $$ LANGUAGE plpgsql;

    CREATE TRIGGER platform_admin_audit_append_only
      BEFORE UPDATE OR DELETE ON platform_admin_audit
      FOR EACH ROW EXECUTE FUNCTION duemate_refuse_audit_change();
    CREATE TRIGGER workspace_status_events_append_only
      BEFORE UPDATE OR DELETE ON workspace_status_events
      FOR EACH ROW EXECUTE FUNCTION duemate_refuse_audit_change();
    CREATE TRIGGER workspace_verifications_append_only
      BEFORE UPDATE OR DELETE ON workspace_verifications
      FOR EACH ROW EXECUTE FUNCTION duemate_refuse_audit_change();

    -- Record what happens to every flag 0011 set, before changing it.
    INSERT INTO platform_admin_audit (user_id, username, action, reason, actor)
      SELECT id, username,
             CASE WHEN role = 'admin' AND username IN (${keepList}) THEN 'retained' ELSE 'revoked' END,
             CASE WHEN role = 'admin' AND username IN (${keepList})
                  THEN 'migration 0012: bootstrap or explicitly designated platform admin'
                  ELSE 'migration 0012: 0011 granted platform authority to every distributor-scoped admin' END,
             'migration:0012'
      FROM users WHERE is_platform_admin = true;

    UPDATE users SET is_platform_admin = false
      WHERE is_platform_admin = true
        AND NOT (role = 'admin' AND username IN (${keepList}));

    -- Workspaces that were approved before this migration carry their
    -- approval forward; the event log starts from here, honestly labelled.
    INSERT INTO workspace_status_events (distributor_id, actor_user_id, action, from_status, to_status, reason)
      SELECT id, NULL, 'approve', status, status,
             'migration 0012: status carried forward; approved before decisions were recorded'
      FROM distributors WHERE status = 'approved' AND approved_at IS NOT NULL;
  `);
};

exports.down = () => {
  throw Error("Platform-admin audit, workspace decisions and verifications must be preserved");
};
