// Post-conversation evidence, separate from provider calls and money.
exports.up = pgm => pgm.sql(`
  CREATE TABLE follow_up_reviews (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    invoice_id integer NOT NULL REFERENCES invoices(id),
    distributor_id integer NOT NULL REFERENCES distributors(id),
    actor_id integer NOT NULL REFERENCES users(id),
    request_key uuid NOT NULL,
    balance_version integer NOT NULL,
    result text NOT NULL CHECK(result IN ('missed','callback','proposal','help','stop','dispute')),
    category text, detail text, review_on date,
    created_at timestamptz NOT NULL DEFAULT now(),
    UNIQUE(distributor_id,actor_id,request_key)
  );
  CREATE INDEX follow_up_latest ON follow_up_reviews(distributor_id,invoice_id,id DESC);
  CREATE TRIGGER follow_up_history BEFORE UPDATE OR DELETE ON follow_up_reviews
    FOR EACH ROW EXECUTE FUNCTION duemate_refuse_audit_change();
`);
exports.down = () => { throw Error("Preserve the conversation history"); };
