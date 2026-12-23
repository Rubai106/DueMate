// Forgotten passwords. DueMate sends no SMS or email, so a person who can
// vouch for the account makes a link: the owner for their team, DueMate
// support for an owner. Additive: one new table, nothing existing changes.
// The row is also the record of who made the link, why, and when it was used.
exports.up = (pgm) => pgm.sql(`
SET LOCAL lock_timeout = '5s';
CREATE TABLE password_reset_links (
  id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id integer NOT NULL REFERENCES users(id),
  token_hash text NOT NULL UNIQUE,
  created_by integer REFERENCES users(id),
  note text NOT NULL DEFAULT '' CHECK (length(note) <= 300),
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  used_at timestamptz,
  replaced_at timestamptz
);
CREATE UNIQUE INDEX password_reset_links_one_open ON password_reset_links(user_id) WHERE used_at IS NULL AND replaced_at IS NULL;
CREATE FUNCTION password_reset_links_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'password reset records are permanent'; END IF;
  IF (NEW.user_id, NEW.token_hash, NEW.created_by, NEW.note, NEW.created_at, NEW.expires_at) IS DISTINCT FROM
     (OLD.user_id, OLD.token_hash, OLD.created_by, OLD.note, OLD.created_at, OLD.expires_at)
     OR OLD.used_at IS NOT NULL OR OLD.replaced_at IS NOT NULL THEN
    RAISE EXCEPTION 'a password reset link can only be used or replaced, once';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER password_reset_links_guard BEFORE UPDATE OR DELETE ON password_reset_links FOR EACH ROW EXECUTE FUNCTION password_reset_links_guard();
`);
exports.down = () => { throw Error("Password reset records must be preserved"); };
