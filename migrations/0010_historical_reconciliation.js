// v0.21.0 — Historical reconciliation (P0 fix for the RC2 "trapped settled
// invoice" defect).
//
// Before: invoice_financial_state.historical_hold was
//   h.unresolved>0 OR (stored SETTLED AND allocated<face AND h.cases>0)
// so a settled invoice whose historical payments were all reviewed as
// nonoperational stayed under HISTORICAL_REVIEW for ever: h.cases>0 never
// becomes false and no owner action could move it on.
//
// After: the investigation (are the old payments real?) and the
// reconciliation (what happens to the unverified remainder?) are separate.
//   * investigating  — a case is pending or referred for correction.
//   * reconciliation — every case is decided, but the invoice is settled
//                      short of verified money, or a case ended with
//                      insufficient evidence, and the owner has not yet
//                      made an explicit reconciliation decision.
// The owner records one of two append-only decisions:
//   * 'reopen'    — collect the verified remainder (invoice OPEN again;
//                   balance_version bumps so every old confirmation is stale
//                   and the retailer must re-confirm or dispute).
//   * 'write_off' — keep / make the invoice settled; the unverified
//                   remainder is recorded as a written-off adjustment. It is
//                   never counted as collected money.
// A reconciliation is valid only while no newer historical decision exists
// for the invoice (decision_seq), so reversing a case re-imposes the hold.
// Original payments, cases and decisions are never modified or deleted.
exports.up = pgm => pgm.sql(`
  CREATE TABLE historical_reconciliations(
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    invoice_id integer NOT NULL REFERENCES invoices(id),
    owner_id integer NOT NULL REFERENCES users(id),
    decision text NOT NULL CHECK(decision IN ('reopen','write_off')),
    reason text NOT NULL CHECK(length(trim(reason))>=4),
    decision_seq bigint NOT NULL,
    face integer NOT NULL, allocated bigint NOT NULL, remainder bigint NOT NULL CHECK(remainder>=0),
    before_status text NOT NULL, after_status text NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now(),
    UNIQUE(invoice_id,decision_seq)
  );
  CREATE FUNCTION historical_reconciliations_append_only() RETURNS trigger LANGUAGE plpgsql AS $$
  BEGIN RAISE EXCEPTION 'historical reconciliations are append-only'; END $$;
  CREATE TRIGGER historical_reconciliations_immutable BEFORE UPDATE OR DELETE ON historical_reconciliations
    FOR EACH ROW EXECUTE FUNCTION historical_reconciliations_append_only();
  CREATE FUNCTION historical_decisions_append_only() RETURNS trigger LANGUAGE plpgsql AS $$
  BEGIN RAISE EXCEPTION 'historical decisions are append-only'; END $$;
  CREATE TRIGGER historical_decisions_immutable BEFORE UPDATE OR DELETE ON historical_decisions
    FOR EACH ROW EXECUTE FUNCTION historical_decisions_append_only();

  DROP VIEW invoice_financial_state;
  CREATE VIEW invoice_financial_state AS
    SELECT q.*,CASE WHEN q.historical_hold THEN 'HISTORICAL_REVIEW' ELSE q.stored_status END AS status,
      CASE WHEN q.stored_status='OPEN' AND NOT q.historical_hold THEN greatest(q.accounting_remainder,0) ELSE 0 END AS collectible,
      CASE WHEN q.historical_open>0 THEN 'investigating' WHEN q.historical_hold THEN 'reconciliation' END AS historical_stage
    FROM (SELECT i.id,i.shop_id,i.number,i.amount,i.due_date,i.balance_version,i.status AS stored_status,
        ap.total AS allocated_total,pp.total AS pending_declarations,h.total AS historical_amount,
        i.amount-ap.total AS accounting_remainder,
        (h.open>0 OR ((h.insufficient>0 OR (i.status='SETTLED' AND ap.total<i.amount AND h.cases>0)) AND rc.valid IS NULL)) AS historical_hold,
        h.open AS historical_open, h.cases AS historical_cases, rc.decision AS historical_reconciliation,
        coalesce(rc.written_off,0)::bigint AS written_off
      FROM invoices i
      CROSS JOIN LATERAL (SELECT coalesce(sum(amount),0)::bigint total FROM allocated_payments WHERE invoice_id=i.id) ap
      CROSS JOIN LATERAL (SELECT coalesce(sum(p.amount),0)::bigint total FROM payments p WHERE p.invoice_id=i.id AND p.source='CASH'
        AND NOT p.matched AND NOT EXISTS(SELECT FROM allocation_reversals r WHERE r.payment_id=p.id)) pp
      CROSS JOIN LATERAL (SELECT count(*) AS cases,
          count(*) FILTER(WHERE decision IN ('pending','correction')) AS open,
          count(*) FILTER(WHERE decision='insufficient') AS insufficient,
          coalesce(sum((snapshot->>'amount')::integer) FILTER(WHERE decision IN ('pending','insufficient','correction') AND (snapshot->>'matched')::boolean),0)::bigint AS total,
          (SELECT coalesce(max(d.id),0) FROM historical_decisions d JOIN historical_cases c2 ON c2.id=d.case_id WHERE c2.invoice_id=i.id) AS seq
        FROM historical_cases WHERE invoice_id=i.id) h
      LEFT JOIN LATERAL (SELECT true AS valid,r.decision,CASE WHEN r.decision='write_off' THEN r.remainder END AS written_off
        FROM historical_reconciliations r WHERE r.invoice_id=i.id AND r.decision_seq=h.seq ORDER BY r.id DESC LIMIT 1) rc ON true) q;
  CREATE INDEX historical_decisions_case ON historical_decisions(case_id,id);
`);
exports.down = () => { throw Error("Historical reconciliation decisions must be preserved"); };
