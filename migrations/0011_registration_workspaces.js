// v0.21.0 — Self-serve registration (workspace signup).
//
// Before: accounts were deployer/admin-created only. The first admin
// came from DUEMATE_ADMIN_PASSWORD at seed time, staff accounts were
// created by that admin inside their own distributor, and a new
// distributor had no way in at all.
//
// After: a distributor can register itself (business name, owner
// name, mobile number, password, terms/privacy consent) and gets its
// own workspace — a distributors row — plus an owner account scoped
// to it, in 'trial' status for 30 days. Trial workspaces can do all
// the bookkeeping (shops, invoices, cash, promises, retailer links)
// under trial limits, but AI calling and bKash payment links stay
// locked until the platform admin approves the workspace; approval
// also lifts the trial limits. The platform admin can suspend a
// workspace, which blocks its users from signing in.
//
// Isolation: today's "admin" role is already scoped to ONE
// distributor (v0.11.16) — a self-registered owner is an admin of
// their own workspace only and sees nothing of any other. The
// platform-wide powers (workspace list, approve, suspend) sit behind
// the new users.is_platform_admin flag, granted here to the admin
// accounts that already exist (on a live deploy that is the
// deployer's own admin) and at bootstrap time to the first admin
// created from DUEMATE_ADMIN_PASSWORD (lib/admin-bootstrap.mjs).
// Self-registered owners and invited staff never get it.
//
// Grandfathering: existing distributors default to status
// 'approved', so the seeded/demo workspaces and every pre-existing
// distributor keep working exactly as before — no gate, no limits.
exports.up = (pgm) => {
  pgm.sql(`
    ALTER TABLE distributors
      ADD COLUMN status TEXT NOT NULL DEFAULT 'approved'
        CHECK (status IN ('trial', 'approved', 'suspended')),
      ADD COLUMN owner_name TEXT,
      ADD COLUMN owner_mobile TEXT,
      ADD COLUMN trial_ends_at TIMESTAMPTZ,
      ADD COLUMN approved_at TIMESTAMPTZ,
      ADD COLUMN suspended_at TIMESTAMPTZ,
      ADD COLUMN onboarding_dismissed_at TIMESTAMPTZ;

    ALTER TABLE users
      ADD COLUMN is_platform_admin BOOLEAN NOT NULL DEFAULT false,
      ADD COLUMN display_name TEXT;

    -- The admins that exist today are the deployer's own — they
    -- become platform admins. Demo staff are 'staff' and untouched.
    UPDATE users SET is_platform_admin = true WHERE role = 'admin';

    -- Terms/privacy consent recorded at signup: version + timestamp,
    -- the same recorded-grant pattern as retailer call consent
    -- (migrations/0003_consent.js). Append-only by convention: rows
    -- are never updated or deleted by the app.
    CREATE TABLE workspace_consents (
      id INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
      distributor_id INTEGER NOT NULL REFERENCES distributors(id),
      user_id INTEGER NOT NULL REFERENCES users(id),
      consent_version TEXT NOT NULL,
      channel TEXT NOT NULL DEFAULT 'signup',
      granted_at TIMESTAMPTZ NOT NULL DEFAULT now()
    );
    CREATE INDEX workspace_consents_distributor ON workspace_consents(distributor_id);

    -- Staff invites: single-use, expiring links. Only the SHA-256 of
    -- the token is stored (the retailer-link pattern); the raw token
    -- exists only in the link the owner shares.
    CREATE TABLE staff_invites (
      id INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
      distributor_id INTEGER NOT NULL REFERENCES distributors(id),
      mobile TEXT NOT NULL,
      role TEXT NOT NULL DEFAULT 'staff' CHECK (role IN ('admin', 'staff')),
      token_hash TEXT NOT NULL UNIQUE,
      expires_at TIMESTAMPTZ NOT NULL,
      used_at TIMESTAMPTZ,
      created_by INTEGER NOT NULL REFERENCES users(id),
      created_at TIMESTAMPTZ NOT NULL DEFAULT now()
    );
    CREATE INDEX staff_invites_distributor ON staff_invites(distributor_id);

    -- Signup rate limiting: one row per signup attempt (success or
    -- refusal after validation), counted per IP and per mobile over
    -- a rolling hour. No provider, no new dependency — the approval
    -- gate is the real abuse control; this only slows down scripts.
    CREATE TABLE signup_attempts (
      id INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
      ip TEXT NOT NULL DEFAULT '',
      mobile TEXT NOT NULL DEFAULT '',
      created_at TIMESTAMPTZ NOT NULL DEFAULT now()
    );
    CREATE INDEX signup_attempts_ip ON signup_attempts(ip, created_at);
    CREATE INDEX signup_attempts_mobile ON signup_attempts(mobile, created_at);
  `);
};

exports.down = () => {
  throw Error("Workspace registration, consent and invite records must be preserved");
};
