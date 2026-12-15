// v0.23.12 scalability: indexes for hot paths found in final-polish
// load analysis. sessions(token_hash) is hit on every authenticated
// request and had no index (sequential scan growing with every login).
exports.up = pgm => pgm.sql(`
CREATE INDEX IF NOT EXISTS sessions_token_hash_idx ON sessions(token_hash);
CREATE INDEX IF NOT EXISTS calls_invoice_id_idx ON calls(invoice_id, id DESC);
CREATE INDEX IF NOT EXISTS instalment_plans_invoice_idx ON instalment_plans(invoice_id, plan_index);
CREATE INDEX IF NOT EXISTS promises_invoice_id_idx ON promises(invoice_id, id DESC);
CREATE INDEX IF NOT EXISTS payments_shop_id_idx ON payments(shop_id);
CREATE INDEX IF NOT EXISTS escalations_invoice_status_idx ON escalations(invoice_id, status);
CREATE INDEX IF NOT EXISTS deliveries_promise_id_idx ON deliveries(promise_id, id);
CREATE INDEX IF NOT EXISTS users_distributor_idx ON users(distributor_id);
`);
exports.down = pgm => pgm.sql(`
DROP INDEX IF EXISTS sessions_token_hash_idx;
DROP INDEX IF EXISTS calls_invoice_id_idx;
DROP INDEX IF EXISTS instalment_plans_invoice_idx;
DROP INDEX IF EXISTS promises_invoice_id_idx;
DROP INDEX IF EXISTS payments_shop_id_idx;
DROP INDEX IF EXISTS escalations_invoice_status_idx;
DROP INDEX IF EXISTS deliveries_promise_id_idx;
DROP INDEX IF EXISTS users_distributor_idx;
`);
