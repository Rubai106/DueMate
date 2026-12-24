// A shop's address, so whoever visits can find it. Additive: one nullable
// column, and its changes join the shop's history (shop_changes). down()
// refuses, as 0037 does: history already written must stay.
exports.up = (pgm) => pgm.sql(`
SET LOCAL lock_timeout = '5s';
ALTER TABLE shops ADD COLUMN address text CHECK (address IS NULL OR length(address) <= 300);
ALTER TABLE shop_changes DROP CONSTRAINT IF EXISTS shop_changes_field_check;
ALTER TABLE shop_changes ADD CONSTRAINT shop_changes_field_check
  CHECK (field IN ('name','preferred_contact','contact_note','route','address'));
`);
exports.down = () => { throw Error("Shop change history must be preserved"); };
