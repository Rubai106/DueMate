// v0.22.0 — performance: the balance view sums UNMATCHED cash per invoice
// (pending_declarations). The only payments(invoice_id) index was partial
// (WHERE matched), so that part of the view scanned the whole payments
// table once per invoice: ~1 ms per invoice with a few thousand pending
// payments, ~50 s for a 50,000-invoice ageing page. This partial index
// covers exactly that lookup. Additive; no data changes. On a very large
// existing table, build it ahead of the deploy with
//   CREATE INDEX CONCURRENTLY payments_unmatched_by_invoice ON payments(invoice_id) WHERE NOT matched;
// (the IF NOT EXISTS below then skips it).
exports.up = (pgm) => {
  pgm.sql(`
    CREATE INDEX IF NOT EXISTS payments_unmatched_by_invoice ON payments(invoice_id) WHERE NOT matched;
    CREATE INDEX IF NOT EXISTS allocation_reversals_payment ON allocation_reversals(payment_id);
    CREATE INDEX IF NOT EXISTS shops_route ON shops(route_id) WHERE route_id IS NOT NULL;
    CREATE INDEX IF NOT EXISTS field_visits_queue ON field_visits(distributor_id, reviewed_at, id);
  `);
};
exports.down = () => {
  throw Error("Indexes are kept");
};
