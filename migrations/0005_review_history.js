exports.up=pgm=>pgm.sql(`
  ALTER TABLE browser_negotiations ADD COLUMN proposal jsonb, ADD COLUMN confirmed boolean NOT NULL DEFAULT false;
  CREATE INDEX browser_actor_invoice ON browser_negotiations(staff_id,invoice_id,expires_at);
  CREATE TABLE invoice_events(id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,invoice_id integer NOT NULL REFERENCES invoices(id),
    actor text NOT NULL,kind text NOT NULL, details jsonb NOT NULL,effective_at timestamptz NOT NULL DEFAULT now());
  CREATE TABLE allocation_reversals(payment_id integer PRIMARY KEY REFERENCES payments(id),actor integer NOT NULL REFERENCES users(id),
    reason text NOT NULL, original_amount integer NOT NULL,created_at timestamptz NOT NULL DEFAULT now());
  CREATE TABLE command_windows (invoice_id integer REFERENCES invoices(id), actor_id integer REFERENCES users(id),started timestamptz NOT NULL DEFAULT now(),
    attempts integer NOT NULL,PRIMARY KEY(invoice_id,actor_id));
  CREATE INDEX evidence_invoice ON agreement_evidence(invoice_id,issued_at);
  CREATE INDEX open_cases_by_invoice ON disputes(invoice_id) WHERE status='OPEN';
  CREATE INDEX due_work ON invoices(shop_id,due_date) WHERE status='OPEN';
  CREATE TABLE maintenance_runs(job text PRIMARY KEY,last_success timestamptz NOT NULL,result jsonb NOT NULL);
`);
exports.down=()=>{throw Error("Retain historical evidence during rollback");};
