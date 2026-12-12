// v0.21.3 (R1) — login lockout is per (username, client IP), not per
// username alone.
//
// Before: login_attempts was keyed by username only, so anyone who knew
// a username (a mobile number, or "admin") could fail five sign-ins and
// lock the real user out for 15 minutes, from anywhere, repeatedly.
// The lockout itself was a denial-of-service against the account owner.
//
// After: attempts are counted per (username, client IP) pair, where the
// IP comes from the trusted proxy hop (lib/client-ip.ts). An attacker
// locks only their own address; the owner signing in from their usual
// address is unaffected. Brute-force protection per pair is unchanged
// (5 failures, 15 minutes), and an address that has locked three
// different usernames is refused outright, so spraying many accounts
// from one address still stops.
//
// Existing rows are deleted: they are transient failure counters with a
// maximum 15-minute lock, and carrying them over would put every
// pre-upgrade lock into the unknown-IP bucket, where it could still
// deny the owner. Deleting them resets counters once, at deploy.
//
// updated_at lets stale counters (including rows created for unknown
// usernames, which v0.21.2 counts deliberately) be cleaned up instead
// of accumulating forever.
exports.up = (pgm) => {
  pgm.sql(`
    DELETE FROM login_attempts;
    ALTER TABLE login_attempts DROP CONSTRAINT login_attempts_pkey;
    ALTER TABLE login_attempts ADD COLUMN client_ip TEXT NOT NULL DEFAULT '';
    ALTER TABLE login_attempts ADD COLUMN updated_at TIMESTAMPTZ NOT NULL DEFAULT now();
    ALTER TABLE login_attempts ADD PRIMARY KEY (username, client_ip);
    CREATE INDEX login_attempts_client_ip_locked ON login_attempts (client_ip, locked_until);
  `);
};

exports.down = () => {
  throw Error("Per-client-IP login attempts cannot be reverted without collapsing counters across addresses");
};
