// Expansion only. Historical ledger rows, receipt hashes and invoice states stay intact.
exports.up = (pgm) => pgm.sql(`
  CREATE TABLE dataset_settings (
    singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
    disposable boolean NOT NULL DEFAULT false,
    CHECK (NOT disposable OR current_database() ~ '(^|_)demo$')
  );
  INSERT INTO dataset_settings DEFAULT VALUES;
  CREATE TABLE businesses (
    id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    weekly_cap integer NOT NULL CHECK (weekly_cap >= 0),
    currency text NOT NULL DEFAULT 'BDT' CHECK (currency = 'BDT'),
    version integer NOT NULL DEFAULT 1
  );
  ALTER TABLE shops ADD COLUMN business_id integer REFERENCES businesses(id);
  CREATE FUNCTION assign_private_business() RETURNS trigger LANGUAGE plpgsql AS $$
  BEGIN
    INSERT INTO businesses (weekly_cap) VALUES (NEW.weekly_cap) RETURNING id INTO NEW.business_id;
    RETURN NEW;
  END $$;
  CREATE TRIGGER shop_private_business BEFORE INSERT ON shops
    FOR EACH ROW EXECUTE FUNCTION assign_private_business();
  DO $$ DECLARE s record; b integer; BEGIN
    FOR s IN SELECT id,weekly_cap FROM shops ORDER BY id LOOP
      INSERT INTO businesses(weekly_cap) VALUES(s.weekly_cap) RETURNING id INTO b;
      UPDATE shops SET business_id=b WHERE id=s.id;
    END LOOP;
  END $$;
  ALTER TABLE shops ALTER COLUMN business_id SET NOT NULL;
  CREATE INDEX shops_business_idx ON shops(business_id,id);
  CREATE INDEX shops_tenant_idx ON shops(distributor_id,id);
  CREATE INDEX invoices_shop_idx ON invoices(shop_id,id);
  CREATE INDEX promises_active_dates ON promises(invoice_id,promised_date) WHERE status='LOCKED';
  CREATE TABLE capacity_events (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    shop_id integer REFERENCES shops(id), business_id integer NOT NULL REFERENCES businesses(id),
    kind text NOT NULL, actor text NOT NULL, reason text NOT NULL, details jsonb NOT NULL,
    effective_at timestamptz NOT NULL DEFAULT now()
  );
  INSERT INTO capacity_events(shop_id,business_id,kind,actor,reason,details)
    SELECT id,business_id,'private','migration','Independent shop policy',jsonb_build_object('cap',weekly_cap,'version',1) FROM shops;
  CREATE TABLE contact_assignments (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, shop_id integer NOT NULL REFERENCES shops(id),
    contact text NOT NULL, valid_from timestamptz NOT NULL DEFAULT now(), valid_until timestamptz
  );
  CREATE UNIQUE INDEX contact_current ON contact_assignments(shop_id) WHERE valid_until IS NULL;
  INSERT INTO contact_assignments(shop_id,contact) SELECT id,phone FROM shops WHERE phone <> '';
  CREATE FUNCTION record_contact_assignment() RETURNS trigger LANGUAGE plpgsql AS $$
  BEGIN
    IF TG_OP='UPDATE' THEN
      IF NEW.phone IS NOT DISTINCT FROM OLD.phone THEN RETURN NEW; END IF;
      UPDATE contact_assignments SET valid_until=now() WHERE shop_id=NEW.id AND valid_until IS NULL;
      DELETE FROM retailer_sessions WHERE shop_id=NEW.id;
      DELETE FROM retailer_links WHERE shop_id=NEW.id;
      UPDATE shop_permissions SET calls_allowed=false,withdrawn_at=now() WHERE shop_id=NEW.id;
    END IF;
    IF NEW.phone <> '' THEN INSERT INTO contact_assignments(shop_id,contact) VALUES(NEW.id,NEW.phone); END IF;
    RETURN NEW;
  END $$;
  CREATE TRIGGER contact_history AFTER INSERT OR UPDATE OF phone ON shops FOR EACH ROW EXECUTE FUNCTION record_contact_assignment();
  CREATE TABLE capacity_invitations (
    token_hash text PRIMARY KEY, shop_id integer NOT NULL REFERENCES shops(id),
    business_id integer NOT NULL REFERENCES businesses(id), policy_version integer NOT NULL,
    expires_at timestamptz NOT NULL, consumed_at timestamptz
  );
  CREATE TABLE consent_events (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, shop_id integer NOT NULL REFERENCES shops(id),
    actor text NOT NULL,channel text NOT NULL,scope text NOT NULL,version text,allowed boolean NOT NULL,
    recorded_at timestamptz NOT NULL DEFAULT now()
  );
  CREATE FUNCTION record_consent_event() RETURNS trigger LANGUAGE plpgsql AS $$
  BEGIN
    INSERT INTO consent_events(shop_id,actor,channel,scope,version,allowed)
      VALUES(NEW.shop_id,NEW.captured_by,NEW.channel,NEW.scope,NEW.consent_version,NEW.calls_allowed);
    RETURN NEW;
  END $$;
  CREATE TRIGGER consent_history AFTER INSERT OR UPDATE ON shop_permissions FOR EACH ROW EXECUTE FUNCTION record_consent_event();
  ALTER TABLE invoices ADD COLUMN balance_version integer NOT NULL DEFAULT 1;
  ALTER TABLE payments ADD COLUMN environment text NOT NULL DEFAULT 'operational'
    CHECK(environment IN ('operational','demo','sandbox','simulation','legacy-review'));
  UPDATE payments SET environment=CASE WHEN source IN ('STRIPE','STRIPE_SIM') THEN 'simulation'
    WHEN source='BKASH' THEN 'legacy-review' ELSE 'operational' END;
  ALTER TABLE payments ADD CONSTRAINT simulated_source_environment CHECK(source NOT IN ('STRIPE','STRIPE_SIM') OR environment='simulation');
  CREATE FUNCTION payment_environment() RETURNS trigger LANGUAGE plpgsql AS $$
  BEGIN
    IF NEW.source IN ('STRIPE','STRIPE_SIM') THEN NEW.environment='simulation';
    ELSIF NEW.environment='operational' AND (SELECT disposable FROM dataset_settings) THEN NEW.environment='demo'; END IF;
    RETURN NEW;
  END $$;
  CREATE TRIGGER payment_source BEFORE INSERT ON payments FOR EACH ROW EXECUTE FUNCTION payment_environment();
  CREATE VIEW allocated_payments AS SELECT p.* FROM payments p CROSS JOIN dataset_settings d
    WHERE p.matched AND p.invoice_id IS NOT NULL AND
      (p.environment='operational' OR (d.disposable AND p.environment IN ('demo','sandbox')));
  CREATE INDEX payment_allocations ON payments(invoice_id,environment) WHERE matched;
  CREATE FUNCTION touch_balance() RETURNS trigger LANGUAGE plpgsql AS $$
  BEGIN
    IF NEW.matched OR (TG_OP='UPDATE' AND OLD.matched) THEN
      UPDATE invoices SET balance_version=balance_version+1 WHERE id=NEW.invoice_id;
    END IF;
    RETURN NEW;
  END $$;
  CREATE TRIGGER payment_balance_version AFTER INSERT OR UPDATE OF matched ON payments FOR EACH ROW EXECUTE FUNCTION touch_balance();
  CREATE FUNCTION touch_invoice_state() RETURNS trigger LANGUAGE plpgsql AS $$
  BEGIN
    IF (NEW.amount,NEW.status,NEW.due_date) IS DISTINCT FROM (OLD.amount,OLD.status,OLD.due_date) THEN
      NEW.balance_version=OLD.balance_version+1;
    END IF;
    RETURN NEW;
  END $$;
  CREATE TRIGGER invoice_version BEFORE UPDATE ON invoices FOR EACH ROW EXECUTE FUNCTION touch_invoice_state();
  ALTER TABLE confirmations ADD COLUMN balance_version integer;
  CREATE UNIQUE INDEX confirmation_version ON confirmations(invoice_id,balance_version) WHERE balance_version IS NOT NULL;
  ALTER TABLE promises ADD COLUMN confirmation_source text NOT NULL DEFAULT 'historical';
  ALTER TABLE promises ADD COLUMN confirmed_business_id integer REFERENCES businesses(id);
  ALTER TABLE promises ADD COLUMN command_key text;
  CREATE UNIQUE INDEX promise_command_key ON promises(invoice_id,command_key) WHERE command_key IS NOT NULL;
  CREATE TABLE agreement_evidence (
    code text PRIMARY KEY, kind text NOT NULL CHECK(kind IN ('commitment','payment')),
    invoice_id integer NOT NULL REFERENCES invoices(id), promise_id integer REFERENCES promises(id), payment_id integer REFERENCES payments(id),
    amount integer NOT NULL, currency text NOT NULL DEFAULT 'BDT', effective_date date NOT NULL,
    provenance text NOT NULL, environment text NOT NULL, fingerprint text NOT NULL, issued_at timestamptz NOT NULL DEFAULT now(),
    UNIQUE(kind,promise_id), UNIQUE(kind,payment_id)
  );
  ALTER TABLE deliveries ADD COLUMN command_key text, ADD COLUMN decision jsonb, ADD COLUMN details_hash text;
  CREATE UNIQUE INDEX delivery_request ON deliveries(promise_id,command_key);
  CREATE TABLE browser_negotiations (
    id uuid PRIMARY KEY, staff_id integer NOT NULL REFERENCES users(id), invoice_id integer NOT NULL REFERENCES invoices(id),
    revision integer NOT NULL DEFAULT 0, turns jsonb NOT NULL DEFAULT '[]', stopped boolean NOT NULL DEFAULT false,
    balance_version integer NOT NULL,expires_at timestamptz NOT NULL
  );
  CREATE TABLE retailer_proposals (
    reference uuid PRIMARY KEY,shop_id integer NOT NULL REFERENCES shops(id),invoice_id integer NOT NULL REFERENCES invoices(id),
    amount integer NOT NULL CHECK(amount>0), promised_date date NOT NULL,balance_version integer NOT NULL,
    expires_at timestamptz NOT NULL, consumed_by integer REFERENCES promises(id)
  );
  CREATE TABLE provider_postings (
    environment text NOT NULL, transaction_id text NOT NULL, attempt_id integer NOT NULL UNIQUE REFERENCES payment_attempts(id),
    PRIMARY KEY(environment,transaction_id)
  );
  ALTER TABLE payment_attempts ADD COLUMN environment text NOT NULL DEFAULT 'sandbox';
  CREATE TABLE simulation_previews (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, invoice_id integer REFERENCES invoices(id), command_key text NOT NULL,
    mode text NOT NULL,amount integer NOT NULL, created_at timestamptz NOT NULL DEFAULT now(), UNIQUE(invoice_id,command_key)
  );
  CREATE TABLE delivery_photos (
    delivery_id integer PRIMARY KEY REFERENCES deliveries(id),png bytea NOT NULL CHECK(octet_length(png) BETWEEN 1 AND 5242880)
  );
`);
// Roll back by disabling new actions and retaining evidence. Never drop posted history.
exports.down = () => { throw Error("Restore a reviewed backup to a separate database for downgrade"); };
