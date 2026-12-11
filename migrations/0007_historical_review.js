exports.up = pgm => pgm.sql(`
  CREATE TABLE historical_cases (
    id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    payment_id integer NOT NULL UNIQUE REFERENCES payments(id),
    invoice_id integer REFERENCES invoices(id), tenant_id integer REFERENCES distributors(id),
    snapshot jsonb NOT NULL, reason text NOT NULL,
    decision text NOT NULL DEFAULT 'pending' CHECK (decision IN ('pending','substantiated','nonoperational','insufficient','correction')),
    owner_id integer REFERENCES users(id), support text, posting_id integer REFERENCES payments(id),
    opened_at timestamptz NOT NULL DEFAULT now(), decided_at timestamptz
  );
  CREATE INDEX historical_invoice_cases ON historical_cases(invoice_id,decision);
  CREATE INDEX historical_tenant_cases ON historical_cases(tenant_id,id);
  CREATE TABLE historical_decisions (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, case_id integer NOT NULL REFERENCES historical_cases(id),
    owner_id integer NOT NULL REFERENCES users(id), before_state text NOT NULL, after_state text NOT NULL,
    support text NOT NULL, posting_id integer REFERENCES payments(id), created_at timestamptz NOT NULL DEFAULT now()
  );
  CREATE TABLE historical_provider_claims(transaction_id text PRIMARY KEY,case_id integer UNIQUE REFERENCES historical_cases(id));
  CREATE FUNCTION check_historical_identity() RETURNS trigger LANGUAGE plpgsql AS $$
  BEGIN
    IF NEW.environment='operational' THEN
      PERFORM pg_advisory_xact_lock(hashtextextended(upper(trim(NEW.transaction_id)),47));
      IF EXISTS(SELECT FROM historical_provider_claims WHERE transaction_id=upper(trim(NEW.transaction_id))) THEN
        RAISE EXCEPTION 'Provider transaction already recognized' USING ERRCODE='23505';
      END IF;
    END IF;
    RETURN NEW;
  END $$;
  CREATE TRIGGER historical_posting_guard BEFORE INSERT ON provider_postings FOR EACH ROW EXECUTE FUNCTION check_historical_identity();
  CREATE FUNCTION import_historical_cases() RETURNS integer LANGUAGE plpgsql AS $$
  DECLARE n integer; BEGIN
    INSERT INTO historical_cases(payment_id,invoice_id,tenant_id,snapshot,reason)
    SELECT p.id,p.invoice_id,s.distributor_id,jsonb_build_object('amount',p.amount,'source',p.source,
      'environment',p.environment,'matched',p.matched,'invoice_status',i.status,'reference',p.reference,
      'attempt',p.attempt_id,'provider_payment',a.bkash_payment_id,'provider_transaction',a.bkash_trx_id),
      'Historical source excluded from qualifying allocations'
    FROM payments p LEFT JOIN invoices i ON i.id=p.invoice_id LEFT JOIN shops s ON s.id=coalesce(i.shop_id,p.shop_id)
    LEFT JOIN payment_attempts a ON a.id=p.attempt_id WHERE p.environment IN ('simulation','legacy-review')
    ON CONFLICT(payment_id) DO NOTHING;
    GET DIAGNOSTICS n=ROW_COUNT; RETURN n;
  END $$;
  SELECT import_historical_cases();
  CREATE VIEW invoice_financial_state AS
    SELECT q.*,CASE WHEN q.historical_hold THEN 'HISTORICAL_REVIEW' ELSE q.stored_status END AS status,
      CASE WHEN q.stored_status='OPEN' AND NOT q.historical_hold THEN greatest(q.accounting_remainder,0) ELSE 0 END AS collectible
    FROM (SELECT i.id,i.shop_id,i.number,i.amount,i.due_date,i.balance_version,i.status AS stored_status,
        ap.total AS allocated_total,pp.total AS pending_declarations,h.total AS historical_amount,
        i.amount-ap.total AS accounting_remainder,
        h.unresolved>0 OR (i.status='SETTLED' AND ap.total<i.amount AND h.cases>0) AS historical_hold
      FROM invoices i
      CROSS JOIN LATERAL (SELECT coalesce(sum(amount),0)::bigint total FROM allocated_payments WHERE invoice_id=i.id) ap
      CROSS JOIN LATERAL (SELECT coalesce(sum(p.amount),0)::bigint total FROM payments p WHERE p.invoice_id=i.id AND p.source='CASH'
        AND NOT p.matched AND NOT EXISTS(SELECT FROM allocation_reversals r WHERE r.payment_id=p.id)) pp
      CROSS JOIN LATERAL (SELECT count(*) AS cases,count(*) FILTER(WHERE decision IN ('pending','insufficient','correction')) AS unresolved,
        coalesce(sum((snapshot->>'amount')::integer) FILTER(WHERE decision IN ('pending','insufficient','correction') AND (snapshot->>'matched')::boolean),0)::bigint AS total
        FROM historical_cases WHERE invoice_id=i.id) h) q;
  CREATE FUNCTION revoke_old_capacity_grants() RETURNS trigger LANGUAGE plpgsql AS $$
  DECLARE prior integer; next_business integer; BEGIN
    IF NEW.phone IS NOT DISTINCT FROM OLD.phone THEN RETURN NEW; END IF;
    prior=OLD.business_id;
    UPDATE businesses SET version=version+1 WHERE id=prior;
    UPDATE capacity_invitations SET expires_at=now() WHERE business_id=prior AND consumed_at IS NULL;
    IF EXISTS(SELECT 1 FROM shops WHERE business_id=prior AND id<>OLD.id) THEN
      INSERT INTO businesses(weekly_cap) SELECT weekly_cap FROM businesses WHERE id=prior RETURNING id INTO next_business;
      NEW.business_id=next_business;
      INSERT INTO capacity_events(shop_id,business_id,kind,actor,reason,details)
      VALUES(OLD.id,next_business,'private-review','contact-correction','Contact reassigned',jsonb_build_object('priorBusiness',prior));
    END IF;
    RETURN NEW;
  END $$;
  CREATE TRIGGER contact_capacity_epoch BEFORE UPDATE OF phone ON shops FOR EACH ROW EXECUTE FUNCTION revoke_old_capacity_grants();
`);
exports.down = () => { throw Error("Review decisions and original payment records must be preserved"); };
