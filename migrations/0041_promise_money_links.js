// v0.28.0 — additive, no existing row is rewritten.
// 1. promises.kept_at: when a promise was closed as kept from verified
//    coverage. Coverage replays which money kept which promise, and a
//    receipt keeps its first issue date even if the promise is kept again
//    later. NULL for promises kept before this release.
// 2. allocation_reviews.remainder_choice / remainder_payment: what the
//    owner said about reversed cash the review did not re-apply —
//    'received' (kept as a confirmed, unallocated receipt, linked here)
//    or 'not_received'. NULL = not stated, nothing was created.
// 3. payments.paid_at defaults to the Dhaka business date. CURRENT_DATE
//    in the UTC session is yesterday between 00:00 and 06:00 Dhaka.
// down() refuses: owner decisions and evidence links are history.
exports.up = pgm => pgm.sql(`
SET LOCAL lock_timeout = '5s';
ALTER TABLE promises ADD COLUMN IF NOT EXISTS kept_at timestamptz;
ALTER TABLE allocation_reviews ADD COLUMN IF NOT EXISTS remainder_choice text;
ALTER TABLE allocation_reviews ADD COLUMN IF NOT EXISTS remainder_payment integer REFERENCES payments(id);
ALTER TABLE allocation_reviews DROP CONSTRAINT IF EXISTS allocation_reviews_remainder_check;
ALTER TABLE allocation_reviews ADD CONSTRAINT allocation_reviews_remainder_check CHECK (
  (remainder_choice IS NULL OR remainder_choice IN ('received','not_received'))
  AND (remainder_payment IS NULL OR remainder_choice = 'received'));
CREATE UNIQUE INDEX IF NOT EXISTS allocation_reviews_remainder_payment
  ON allocation_reviews(remainder_payment) WHERE remainder_payment IS NOT NULL;
ALTER TABLE payments ALTER COLUMN paid_at SET DEFAULT ((now() AT TIME ZONE 'Asia/Dhaka')::date);
`);
exports.down = () => { throw Error("Owner review decisions and kept-promise evidence must be preserved"); };
