// Split allocation (v0.22.3): one confirmed cash receipt may be
// distributed across several same-shop invoices, or partially
// allocated leaving a remainder. cash_assignments becomes one
// append-only row per allocation line: allocation_payment_id points
// at the child payment row that carries the line into
// allocated_payments (so balances, receipts and reversal keep using
// the existing machinery), and request_key makes a retried split
// request idempotent. Legacy single-invoice assignments keep
// allocation_payment_id NULL — the receipt payment itself is the
// allocated row there. Additive only; history is retained.
exports.up = pgm => pgm.sql(`
  ALTER TABLE cash_assignments
    ADD COLUMN id integer GENERATED ALWAYS AS IDENTITY,
    ADD COLUMN allocation_payment_id integer REFERENCES payments(id),
    ADD COLUMN request_key text;
  ALTER TABLE cash_assignments DROP CONSTRAINT cash_assignments_pkey;
  ALTER TABLE cash_assignments ADD PRIMARY KEY (id);
  CREATE UNIQUE INDEX cash_assignments_request_line
    ON cash_assignments(payment_id, request_key, invoice_id)
    WHERE request_key IS NOT NULL;
  CREATE UNIQUE INDEX cash_assignments_allocation_payment
    ON cash_assignments(allocation_payment_id)
    WHERE allocation_payment_id IS NOT NULL;
  CREATE INDEX cash_assignments_payment ON cash_assignments(payment_id);
`);
exports.down = () => { throw Error("Cash assignment history must be retained"); };
