// Preserve the original resolution even if the invoice is challenged again.
exports.up = pgm => pgm.sql(`
  CREATE TABLE dispute_decisions (
    dispute_id integer PRIMARY KEY REFERENCES disputes(id),
    actor_id integer NOT NULL REFERENCES users(id),
    decision text NOT NULL,
    resulting_status text NOT NULL,
    remaining integer NOT NULL,
    decided_at timestamptz NOT NULL DEFAULT now()
  );
  CREATE TRIGGER dispute_decision_history BEFORE UPDATE OR DELETE ON dispute_decisions
    FOR EACH ROW EXECUTE FUNCTION duemate_refuse_audit_change();
`);
exports.down = () => { throw Error("Preserve the decision history"); };
