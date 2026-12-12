// No backfill. Only an explicit owner decision links existing cash.
exports.up = pgm => pgm.sql(`
  CREATE TABLE cash_assignments (
    payment_id integer PRIMARY KEY REFERENCES payments(id),
    invoice_id integer NOT NULL REFERENCES invoices(id),
    shop_id integer NOT NULL REFERENCES shops(id),
    actor_id integer NOT NULL REFERENCES users(id),
    amount integer NOT NULL CHECK (amount > 0),
    prior_version integer NOT NULL,
    remaining bigint NOT NULL CHECK (remaining >= 0),
    reason text NOT NULL CHECK (length(trim(reason)) BETWEEN 4 AND 300),
    created_at timestamptz NOT NULL DEFAULT now()
  );
  CREATE TRIGGER cash_assignment_history BEFORE UPDATE OR DELETE ON cash_assignments
    FOR EACH ROW EXECUTE FUNCTION duemate_refuse_audit_change();
`);
exports.down = () => { throw Error("Cash assignment history must be retained"); };
