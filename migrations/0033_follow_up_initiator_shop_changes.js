// v0.25.0 — additive only.
//
// 1. follow_up_reviews.initiated_by: who started the conversation. A
//    phone conversation the distributor started needs the retailer's call
//    permission; one the retailer started (they called us, or came to the
//    office) does not. Existing rows were all recorded by staff and are
//    marked 'us'.
// 2. shop_changes: an append-only record of edits to a retailer's name and
//    contact preference (phone corrections keep their own table,
//    contact_corrections).
// 3. workspace_changes: the same for the business name and owner name,
//    edited by the owner in Settings.
exports.up = (pgm) => pgm.sql(`
  ALTER TABLE follow_up_reviews ADD COLUMN initiated_by text NOT NULL DEFAULT 'us'
    CHECK (initiated_by IN ('us','retailer'));

  CREATE TABLE shop_changes (
    id serial PRIMARY KEY,
    shop_id integer NOT NULL REFERENCES shops(id),
    distributor_id integer NOT NULL REFERENCES distributors(id),
    actor_id integer NOT NULL REFERENCES users(id),
    field text NOT NULL CHECK (field IN ('name','preferred_contact','contact_note')),
    old_value text,
    new_value text,
    created_at timestamptz NOT NULL DEFAULT now()
  );
  CREATE INDEX shop_changes_shop ON shop_changes(shop_id, id);
  CREATE TRIGGER shop_changes_history BEFORE UPDATE OR DELETE ON shop_changes
    FOR EACH ROW EXECUTE FUNCTION duemate_refuse_audit_change();

  CREATE TABLE workspace_changes (
    id serial PRIMARY KEY,
    distributor_id integer NOT NULL REFERENCES distributors(id),
    actor_id integer NOT NULL REFERENCES users(id),
    field text NOT NULL CHECK (field IN ('name','owner_name')),
    old_value text,
    new_value text,
    created_at timestamptz NOT NULL DEFAULT now()
  );
  CREATE TRIGGER workspace_changes_history BEFORE UPDATE OR DELETE ON workspace_changes
    FOR EACH ROW EXECUTE FUNCTION duemate_refuse_audit_change();
`);
exports.down = () => { throw Error("Preserve the change history"); };
