// v0.23.5 whole-workflow fixes, additive only:
// - receivables_snapshots.held: remainder on held invoices
//   (ALLOCATION_REVIEW / DELIVERY_REVIEW / RETAILER_HOLD), previously
//   invisible in snapshots. Existing rows keep held=0 (their definition
//   version stays 1; new captures write definition_version=2 where
//   total_outstanding is every non-settled remainder).
// - payments.matched_at: when a payment became matched (allocated),
//   maintained by trigger, so close-out movements can be bounded by
//   snapshot capture timestamps. Backfilled from created_at for rows
//   already matched. Reversal (matched true->false) keeps matched_at:
//   the allocation did happen and close-out counts it plus the reversal.
// down() refuses: dropping matched_at/held would destroy audit timing.
exports.up = pgm => pgm.sql(`
ALTER TABLE receivables_snapshots ADD COLUMN IF NOT EXISTS held bigint NOT NULL DEFAULT 0;
ALTER TABLE payments ADD COLUMN IF NOT EXISTS matched_at timestamptz;
UPDATE payments SET matched_at = created_at WHERE matched AND matched_at IS NULL;
CREATE OR REPLACE FUNCTION payments_matched_at() RETURNS trigger AS $$
BEGIN
  IF NEW.matched AND (TG_OP = 'INSERT' OR NOT OLD.matched) AND NEW.matched_at IS NULL THEN
    NEW.matched_at = now();
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
DROP TRIGGER IF EXISTS payments_matched_at ON payments;
CREATE TRIGGER payments_matched_at BEFORE INSERT OR UPDATE OF matched ON payments
  FOR EACH ROW EXECUTE FUNCTION payments_matched_at();
`);
exports.down = () => { throw Error("Preserve snapshot held totals and allocation timing during rollback"); };
