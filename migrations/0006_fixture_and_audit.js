exports.up=pgm=>pgm.sql(`
  ALTER TABLE dataset_settings DROP CONSTRAINT dataset_settings_disposable_check;
  ALTER TABLE dataset_settings ADD CONSTRAINT dataset_settings_disposable_check CHECK (
    NOT disposable OR current_database() ~ '(^|_)demo$' OR
    (current_database()='duemate_test' AND current_schema() ~ '^test_[a-z0-9_]{1,27}_[a-f0-9]{24}$')
  );
  CREATE UNIQUE INDEX new_active_promise ON promises(invoice_id) WHERE status='LOCKED' AND confirmation_source<>'historical';
  ALTER TABLE contact_assignments DROP CONSTRAINT contact_assignments_shop_id_fkey;
  ALTER TABLE contact_assignments ADD FOREIGN KEY(shop_id) REFERENCES shops(id) ON DELETE CASCADE;
  CREATE FUNCTION audit_invoice_status() RETURNS trigger LANGUAGE plpgsql AS $$
  BEGIN
    IF NEW.status IS DISTINCT FROM OLD.status OR NEW.due_date IS DISTINCT FROM OLD.due_date THEN
      INSERT INTO invoice_events(invoice_id,actor,kind,details) VALUES(NEW.id,COALESCE(NULLIF(current_setting('duemate.actor',true),''),'system'),'invoice transition',
      jsonb_build_object('priorStatus',OLD.status,'status',NEW.status,'priorDate',OLD.due_date,'date',NEW.due_date,'priorVersion',OLD.balance_version));
    END IF;
    RETURN NEW;
  END $$;
  CREATE TRIGGER invoice_status_audit AFTER UPDATE ON invoices FOR EACH ROW EXECUTE FUNCTION audit_invoice_status();
`);
exports.down=()=>{throw Error("Preserve financial history during rollback");};
