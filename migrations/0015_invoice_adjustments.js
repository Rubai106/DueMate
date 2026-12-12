// v0.22.0 — Credit notes: returns, damage, expiry, schemes, discounts.
//
// A distributor's real balance with a shop moves for reasons other than
// payment: goods come back, arrive damaged or expired, a promotional scheme
// or trade discount applies. Before this migration the only ways to reflect
// that were to edit the invoice (destroying its face value) or to record a
// fake "payment". Both are forbidden: a return is not money received.
//
// Model
//   invoice_adjustments  one credit note per row, against one invoice.
//                        Draft → submitted → approved | rejected (or a draft
//                        withdrawn). Amount, invoice, category and reason are
//                        frozen once submitted; rows are never deleted.
//   adjustment_events    append-only history of every transition, with actor.
//   invoices.credited_total
//                        sum of APPROVED credit notes, maintained only by the
//                        approval transaction (row-locked) and checked by a
//                        trigger against the approved rows. The invoice's face
//                        value (amount) never changes.
//   invoice_financial_state
//                        recreated so collectible = amount − verified
//                        allocations − approved credits. Pending or rejected
//                        notes do not change any balance.
//   touch_invoice_state  balance_version now also moves when credited_total
//                        changes, so a retailer confirmation of the old
//                        balance becomes stale (as with payments).
//   distributors.adjustment_approval
//                        'owner_only' (default) or 'owner_or_accountant'.
//   distributors.owner_self_approval
//                        true (default) lets the OWNER approve a note they
//                        drafted — a one-person business has nobody else; the
//                        event is labelled self-approved. Nobody else may
//                        ever approve their own note.
//
// Additive only; down() refuses.
exports.up = (pgm) => {
  pgm.sql(`
    ALTER TABLE distributors
      ADD COLUMN adjustment_approval TEXT NOT NULL DEFAULT 'owner_only'
        CHECK (adjustment_approval IN ('owner_only', 'owner_or_accountant')),
      ADD COLUMN owner_self_approval BOOLEAN NOT NULL DEFAULT true;

    ALTER TABLE invoices ADD COLUMN credited_total BIGINT NOT NULL DEFAULT 0;
    ALTER TABLE invoices ADD CONSTRAINT invoices_credited_within_face
      CHECK (credited_total >= 0 AND credited_total <= amount);

    CREATE TABLE invoice_adjustments (
      id INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
      distributor_id INTEGER NOT NULL REFERENCES distributors(id),
      invoice_id INTEGER NOT NULL REFERENCES invoices(id),
      shop_id INTEGER NOT NULL REFERENCES shops(id),
      reference TEXT NOT NULL,
      category TEXT NOT NULL CHECK (category IN
        ('return', 'damaged', 'expired', 'scheme', 'trade_discount', 'commercial', 'other')),
      description TEXT NOT NULL CHECK (length(description) BETWEEN 2 AND 300),
      quantity NUMERIC(12, 2) CHECK (quantity IS NULL OR quantity > 0),
      amount INTEGER NOT NULL CHECK (amount > 0),
      reason TEXT NOT NULL CHECK (length(reason) BETWEEN 3 AND 500),
      supporting_ref TEXT NOT NULL DEFAULT '' CHECK (length(supporting_ref) <= 200),
      status TEXT NOT NULL DEFAULT 'draft'
        CHECK (status IN ('draft', 'submitted', 'approved', 'rejected', 'withdrawn')),
      created_by INTEGER NOT NULL REFERENCES users(id),
      created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      submitted_at TIMESTAMPTZ,
      submitted_balance_version INTEGER,
      decided_by INTEGER REFERENCES users(id),
      decided_at TIMESTAMPTZ,
      decision_note TEXT NOT NULL DEFAULT '',
      idempotency_key TEXT,
      UNIQUE (distributor_id, reference),
      UNIQUE (distributor_id, idempotency_key)
    );
    CREATE INDEX invoice_adjustments_invoice ON invoice_adjustments(invoice_id, status);
    CREATE INDEX invoice_adjustments_queue ON invoice_adjustments(distributor_id, status, id);

    CREATE TABLE adjustment_events (
      id INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
      adjustment_id INTEGER NOT NULL REFERENCES invoice_adjustments(id),
      actor_user_id INTEGER NOT NULL REFERENCES users(id),
      action TEXT NOT NULL CHECK (action IN ('created', 'submitted', 'approved', 'rejected', 'withdrawn')),
      from_status TEXT,
      to_status TEXT NOT NULL,
      note TEXT NOT NULL DEFAULT '',
      self_approved BOOLEAN NOT NULL DEFAULT false,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now()
    );
    CREATE INDEX adjustment_events_adjustment ON adjustment_events(adjustment_id, id);
    CREATE TRIGGER adjustment_events_append_only BEFORE UPDATE OR DELETE ON adjustment_events
      FOR EACH ROW EXECUTE FUNCTION duemate_refuse_audit_change();

    -- Credit notes are never deleted, and what was submitted cannot be edited.
    CREATE FUNCTION adjustment_guard() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN
      IF TG_OP = 'DELETE' THEN
        RAISE EXCEPTION 'credit notes are never deleted (withdraw or reject instead)';
      END IF;
      IF OLD.status <> 'draft' AND (NEW.invoice_id, NEW.shop_id, NEW.distributor_id, NEW.amount, NEW.category,
          NEW.description, NEW.quantity, NEW.reason, NEW.reference, NEW.created_by)
          IS DISTINCT FROM (OLD.invoice_id, OLD.shop_id, OLD.distributor_id, OLD.amount, OLD.category,
          OLD.description, OLD.quantity, OLD.reason, OLD.reference, OLD.created_by) THEN
        RAISE EXCEPTION 'a submitted credit note cannot be edited';
      END IF;
      IF OLD.status IN ('approved', 'rejected', 'withdrawn') AND NEW.status IS DISTINCT FROM OLD.status THEN
        RAISE EXCEPTION 'a decided credit note cannot change status';
      END IF;
      RETURN NEW;
    END $$;
    CREATE TRIGGER invoice_adjustments_guard BEFORE UPDATE OR DELETE ON invoice_adjustments
      FOR EACH ROW EXECUTE FUNCTION adjustment_guard();

    -- credited_total must always equal the approved notes (checked at commit,
    -- against the row as it stands then — not the trigger's NEW snapshot — so
    -- an invoice created and credited in one transaction is judged on its
    -- final state). Fires on both tables: changing a note's status without
    -- moving credited_total is refused as well as the reverse.
    CREATE FUNCTION credited_total_matches() RETURNS trigger LANGUAGE plpgsql AS $$
    DECLARE inv INTEGER; actual BIGINT; expected BIGINT;
    BEGIN
      IF TG_TABLE_NAME = 'invoices' THEN inv := NEW.id; ELSE inv := NEW.invoice_id; END IF;
      SELECT credited_total INTO actual FROM invoices WHERE id = inv;
      SELECT coalesce(sum(amount), 0) INTO expected FROM invoice_adjustments
        WHERE invoice_id = inv AND status = 'approved';
      IF actual <> expected THEN
        RAISE EXCEPTION 'credited_total % does not match approved credit notes %', actual, expected;
      END IF;
      RETURN NULL;
    END $$;
    CREATE CONSTRAINT TRIGGER invoices_credited_total_matches
      AFTER INSERT OR UPDATE OF credited_total ON invoices
      DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION credited_total_matches();
    CREATE CONSTRAINT TRIGGER adjustments_credited_total_matches
      AFTER INSERT OR UPDATE OF status ON invoice_adjustments
      DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION credited_total_matches();

    CREATE OR REPLACE FUNCTION touch_invoice_state() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN
      IF (NEW.amount, NEW.status, NEW.due_date, NEW.credited_total)
          IS DISTINCT FROM (OLD.amount, OLD.status, OLD.due_date, OLD.credited_total) THEN
        NEW.balance_version = OLD.balance_version + 1;
      END IF;
      RETURN NEW;
    END $$;

    DROP VIEW invoice_financial_state;
    CREATE VIEW invoice_financial_state AS
    SELECT q.*,CASE WHEN q.historical_hold THEN 'HISTORICAL_REVIEW' ELSE q.stored_status END AS status,
      CASE WHEN q.stored_status='OPEN' AND NOT q.historical_hold THEN greatest(q.accounting_remainder,0) ELSE 0 END AS collectible,
      CASE WHEN q.historical_open>0 THEN 'investigating' WHEN q.historical_hold THEN 'reconciliation' END AS historical_stage
    FROM (SELECT i.id,i.shop_id,i.number,i.amount,i.due_date,i.balance_version,i.status AS stored_status,
        ap.total AS allocated_total,pp.total AS pending_declarations,h.total AS historical_amount,
        i.amount-ap.total-i.credited_total AS accounting_remainder,
        (h.open>0 OR ((h.insufficient>0 OR (i.status='SETTLED' AND ap.total+i.credited_total<i.amount AND h.cases>0)) AND rc.valid IS NULL)) AS historical_hold,
        h.open AS historical_open, h.cases AS historical_cases, rc.decision AS historical_reconciliation,
        coalesce(rc.written_off,0)::bigint AS written_off,
        i.credited_total AS credited_total,
        adj.pending AS pending_adjustments
      FROM invoices i
      CROSS JOIN LATERAL (SELECT coalesce(sum(amount),0)::bigint total FROM allocated_payments WHERE invoice_id=i.id) ap
      CROSS JOIN LATERAL (SELECT coalesce(sum(p.amount),0)::bigint total FROM payments p WHERE p.invoice_id=i.id AND p.source='CASH'
        AND NOT p.matched AND NOT EXISTS(SELECT FROM allocation_reversals r WHERE r.payment_id=p.id)) pp
      CROSS JOIN LATERAL (SELECT coalesce(sum(amount),0)::bigint AS pending FROM invoice_adjustments
        WHERE invoice_id=i.id AND status='submitted') adj
      CROSS JOIN LATERAL (SELECT count(*) AS cases,
          count(*) FILTER(WHERE decision IN ('pending','correction')) AS open,
          count(*) FILTER(WHERE decision='insufficient') AS insufficient,
          coalesce(sum((snapshot->>'amount')::integer) FILTER(WHERE decision IN ('pending','insufficient','correction') AND (snapshot->>'matched')::boolean),0)::bigint AS total,
          (SELECT coalesce(max(d.id),0) FROM historical_decisions d JOIN historical_cases c2 ON c2.id=d.case_id WHERE c2.invoice_id=i.id) AS seq
        FROM historical_cases WHERE invoice_id=i.id) h
      LEFT JOIN LATERAL (SELECT true AS valid,r.decision,CASE WHEN r.decision='write_off' THEN r.remainder END AS written_off
        FROM historical_reconciliations r WHERE r.invoice_id=i.id AND r.decision_seq=h.seq ORDER BY r.id DESC LIMIT 1) rc ON true) q;
  `);
};

exports.down = () => {
  throw Error("Credit notes and their audit history must be preserved");
};
