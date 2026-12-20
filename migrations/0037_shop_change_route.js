// Shop full record: route assignments join shop_changes history
// (migration 0033) so a shop's timeline can show when it moved
// route, from where, and by whom — route_id used to change with no
// record at all. down() refuses: dropping the value would destroy
// audit history already written under it.
exports.up = pgm => pgm.sql(`
ALTER TABLE shop_changes DROP CONSTRAINT IF EXISTS shop_changes_field_check;
ALTER TABLE shop_changes ADD CONSTRAINT shop_changes_field_check
  CHECK (field IN ('name','preferred_contact','contact_note','route'));
`);
exports.down = () => { throw Error("Shop change history must be preserved"); };
