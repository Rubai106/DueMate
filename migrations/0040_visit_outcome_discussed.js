// v0.26.2 — a shop visit where staff talked with the retailer but no
// amount or date was suggested is its own field-visit outcome,
// 'discussed'. It used to fall through to 'other' in the follow-up
// -> field-visit mapping, so Routes showed "Other" for a real
// conversation (2026-12-21 E2E). Additive: widen the outcome check.
// down() refuses (rollback is restore, never destructive).
exports.up = pgm => pgm.sql(`
ALTER TABLE field_visits DROP CONSTRAINT IF EXISTS field_visits_outcome_check;
ALTER TABLE field_visits ADD CONSTRAINT field_visits_outcome_check CHECK (outcome IN
  ('proposed_date', 'payment_reported', 'refused', 'disputed', 'return_claimed',
   'not_available', 'asked_for_owner', 'wrong_shop', 'discussed', 'other'));
`);
exports.down = () => { throw new Error('0040 is additive; rollback is restore from backup, never destructive.'); };
