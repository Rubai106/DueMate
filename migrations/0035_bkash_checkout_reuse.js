// v0.25.2 — a retailer who taps Pay again (or whose redirect was
// interrupted) must land back on the SAME open bKash checkout, not
// be refused because their own first attempt reserved the balance.
// The hosted-checkout URL is stored on the attempt so an identical
// retry can return it instead of creating a second reservation.
exports.up = (pgm) => pgm.sql(`
  ALTER TABLE payment_attempts ADD COLUMN bkash_url text;
`);
exports.down = () => { throw Error("Preserve bKash checkout reuse"); };
