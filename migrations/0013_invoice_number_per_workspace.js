// v0.21.1 — invoice numbers are unique PER WORKSPACE, not across the whole
// platform.
//
// Before: invoices.number was globally UNIQUE (0001). That was harmless
// while every distributor was set up by the deployer. With self-service
// registration (0011) it became a cross-tenant defect, found by the
// v0.21.1 browser journey:
//   * a new workspace could not use INV-001 if any other workspace had it;
//   * the 409 "invoice number must be unique" — and the khata import's
//     "invoice X already exists", which compared against EVERY tenant's
//     invoices — told one distributor which invoice numbers another
//     distributor uses;
//   * a malicious signup could pre-register common numbers to block others.
//
// After: invoices carry distributor_id, derived from the shop by trigger
// (never from client input), and uniqueness is (distributor_id, number).
// Existing rows are back-filled from their shop. Every existing number was
// already globally unique, so the new constraint cannot fail on upgrade.
// No financial value, status or date changes, so neither the balance
// version trigger nor the invoice audit trigger fires.
exports.up = (pgm) => {
  pgm.sql(`
    ALTER TABLE invoices ADD COLUMN distributor_id INTEGER;
    UPDATE invoices i SET distributor_id = s.distributor_id FROM shops s WHERE s.id = i.shop_id;
    UPDATE invoices SET distributor_id = 1 WHERE distributor_id IS NULL;
    ALTER TABLE invoices ALTER COLUMN distributor_id SET NOT NULL;
    ALTER TABLE invoices ADD CONSTRAINT invoices_distributor_fk FOREIGN KEY (distributor_id) REFERENCES distributors(id);

    CREATE FUNCTION invoice_distributor_from_shop() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN
      SELECT distributor_id INTO NEW.distributor_id FROM shops WHERE id = NEW.shop_id;
      IF NEW.distributor_id IS NULL THEN NEW.distributor_id := 1; END IF;
      RETURN NEW;
    END $$;
    CREATE TRIGGER invoice_distributor BEFORE INSERT OR UPDATE OF shop_id ON invoices
      FOR EACH ROW EXECUTE FUNCTION invoice_distributor_from_shop();

    CREATE FUNCTION shop_distributor_to_invoices() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN
      UPDATE invoices SET distributor_id = NEW.distributor_id WHERE shop_id = NEW.id;
      RETURN NEW;
    END $$;
    CREATE TRIGGER shop_distributor_cascade AFTER UPDATE OF distributor_id ON shops
      FOR EACH ROW WHEN (NEW.distributor_id IS DISTINCT FROM OLD.distributor_id)
      EXECUTE FUNCTION shop_distributor_to_invoices();

    ALTER TABLE invoices DROP CONSTRAINT IF EXISTS invoices_number_key;
    CREATE UNIQUE INDEX invoices_distributor_number ON invoices(distributor_id, number);
  `);
};

exports.down = () => {
  throw Error("Per-workspace invoice numbering cannot be reverted without checking for duplicates across workspaces");
};
