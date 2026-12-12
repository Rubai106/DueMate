// v0.22.0 — distributor-set credit limit per shop.
//
// Different from the Promise Lock weekly cap (which the RETAILER sets for
// their own commitments). The credit limit is the distributor's policy:
// how much a shop may owe in total before new credit needs the owner's
// attention. NULL = no limit set. It never blocks recording an invoice
// (the goods may already be delivered); it is shown as "over limit" in the
// ageing view, the route view and the invoice-creation response, so sales
// pressure to extend more credit is visible against what is already owed.
exports.up = (pgm) => {
  pgm.sql(`
    ALTER TABLE shops ADD COLUMN credit_limit BIGINT CHECK (credit_limit IS NULL OR credit_limit >= 0);
  `);
};
exports.down = () => {
  throw Error("Shop credit limits are kept");
};
