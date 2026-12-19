// v0.24.0 — the commitment lifecycle, two-way commitments, the dispute
// workflow and identity-first follow-up. Additive only; history tables
// refuse UPDATE/DELETE through duemate_refuse_audit_change() (0012).
//
// 1. commitment_proposals: terms recorded by staff (from a phone call, a
//    visit or a conversation) are a PROPOSAL awaiting the retailer's own
//    confirmation. A proposal never becomes a promise by a staff click:
//    it is confirmed only on the retailer's bill link or in person
//    through the read-back flow, which then creates the LOCKED promise
//    and links it here. Terms are immutable; an amendment is a new
//    proposal that supersedes the old one (amends_id), so history is
//    never rewritten. A proposal never touches an existing commitment.
// 2. distributor_commitments: the distributor's side of a two-way
//    promise (send a corrected invoice, issue a credit note, replace
//    damaged goods, call back, visit). Assigned, dated, closed with a
//    note; every change is an event.
// 3. Disputes: a reference (DSP-000123), the disputed amount (partial or
//    full), the assigned reviewer, who opened it, the dispute it reopens,
//    evidence (text or image, append-only) and an append-only event log.
//    Previous dispute decisions stay in dispute_decisions (0031).
// 4. follow_up_reviews: twelve structured outcomes, the contact channel
//    and the identity result, so account-specific outcomes can require a
//    verified identity on the server.
// 5. shops: preferred contact method and a short contact note.
exports.up = (pgm) => pgm.sql(`
  -- 1. commitment proposals ------------------------------------------------
  CREATE TABLE commitment_proposals (
    id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    distributor_id integer NOT NULL REFERENCES distributors(id),
    shop_id integer NOT NULL REFERENCES shops(id),
    invoice_id integer NOT NULL REFERENCES invoices(id),
    amount integer NOT NULL CHECK (amount > 0),
    promised_date date NOT NULL,
    proposed_by text NOT NULL CHECK (proposed_by IN ('retailer','distributor')),
    retailer_said_yes boolean NOT NULL DEFAULT false,
    channel text NOT NULL CHECK (channel IN ('phone','in_person','visit','dashboard')),
    recorded_by integer NOT NULL REFERENCES users(id),
    balance_version integer NOT NULL,
    amends_id integer REFERENCES commitment_proposals(id),
    note text NOT NULL DEFAULT '' CHECK (length(note) <= 300),
    status text NOT NULL DEFAULT 'awaiting_retailer'
      CHECK (status IN ('awaiting_retailer','confirmed','declined','withdrawn','superseded','expired')),
    decided_via text CHECK (decided_via IN ('retailer-link','retailer-in-person','staff-withdrawal','system')),
    decided_at timestamptz,
    promise_id integer REFERENCES promises(id),
    request_key uuid,
    created_at timestamptz NOT NULL DEFAULT now(),
    UNIQUE (distributor_id, recorded_by, request_key)
  );
  CREATE INDEX commitment_proposals_invoice ON commitment_proposals(invoice_id, id DESC);
  CREATE INDEX commitment_proposals_open ON commitment_proposals(distributor_id, status) WHERE status = 'awaiting_retailer';
  -- Terms and attribution are immutable; only the decision fields move,
  -- and only once, away from 'awaiting_retailer'.
  CREATE FUNCTION commitment_proposal_guard() RETURNS trigger LANGUAGE plpgsql AS $$
  BEGIN
    IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'commitment proposals are permanent records'; END IF;
    IF NEW.amount <> OLD.amount OR NEW.promised_date <> OLD.promised_date OR NEW.invoice_id <> OLD.invoice_id
       OR NEW.shop_id <> OLD.shop_id OR NEW.proposed_by <> OLD.proposed_by OR NEW.recorded_by <> OLD.recorded_by
       OR NEW.channel <> OLD.channel OR NEW.retailer_said_yes <> OLD.retailer_said_yes OR NEW.created_at <> OLD.created_at
       OR NEW.distributor_id <> OLD.distributor_id OR NEW.balance_version <> OLD.balance_version
       OR NEW.amends_id IS DISTINCT FROM OLD.amends_id THEN
      RAISE EXCEPTION 'the terms of a proposal cannot be edited — record an amended proposal';
    END IF;
    IF OLD.status <> 'awaiting_retailer' THEN RAISE EXCEPTION 'a decided proposal cannot change'; END IF;
    IF NEW.status = 'confirmed' AND (NEW.promise_id IS NULL OR NEW.decided_via NOT IN ('retailer-link','retailer-in-person')) THEN
      RAISE EXCEPTION 'only the retailer confirms a proposal, and confirmation must create the commitment';
    END IF;
    RETURN NEW;
  END $$;
  CREATE TRIGGER commitment_proposal_guard BEFORE UPDATE OR DELETE ON commitment_proposals
    FOR EACH ROW EXECUTE FUNCTION commitment_proposal_guard();

  ALTER TABLE promises ADD COLUMN proposal_id integer REFERENCES commitment_proposals(id);

  -- 2. distributor commitments (the other side of a two-way promise) -------
  CREATE TABLE distributor_commitments (
    id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    distributor_id integer NOT NULL REFERENCES distributors(id),
    shop_id integer NOT NULL REFERENCES shops(id),
    invoice_id integer REFERENCES invoices(id),
    dispute_id integer REFERENCES disputes(id),
    kind text NOT NULL CHECK (kind IN ('corrected_invoice','credit_note','replace_goods','collect_returns','call_back','visit','statement','other')),
    description text NOT NULL CHECK (length(description) BETWEEN 3 AND 300),
    due_date date NOT NULL,
    assigned_to integer REFERENCES users(id),
    visible_to_retailer boolean NOT NULL DEFAULT true,
    status text NOT NULL DEFAULT 'open' CHECK (status IN ('open','done','cancelled')),
    created_by integer NOT NULL REFERENCES users(id),
    created_at timestamptz NOT NULL DEFAULT now(),
    closed_by integer REFERENCES users(id),
    closed_at timestamptz,
    close_note text NOT NULL DEFAULT '' CHECK (length(close_note) <= 300),
    request_key uuid,
    UNIQUE (distributor_id, created_by, request_key)
  );
  CREATE INDEX distributor_commitments_open ON distributor_commitments(distributor_id, status, due_date);
  CREATE INDEX distributor_commitments_shop ON distributor_commitments(shop_id, id DESC);
  CREATE TABLE distributor_commitment_events (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    commitment_id integer NOT NULL REFERENCES distributor_commitments(id),
    actor_id integer NOT NULL REFERENCES users(id),
    event text NOT NULL CHECK (event IN ('created','assigned','rescheduled','done','cancelled')),
    detail text NOT NULL DEFAULT '',
    created_at timestamptz NOT NULL DEFAULT now()
  );
  CREATE INDEX distributor_commitment_events_c ON distributor_commitment_events(commitment_id, id);
  CREATE TRIGGER distributor_commitment_history BEFORE UPDATE OR DELETE ON distributor_commitment_events
    FOR EACH ROW EXECUTE FUNCTION duemate_refuse_audit_change();
  CREATE FUNCTION distributor_commitment_guard() RETURNS trigger LANGUAGE plpgsql AS $$
  BEGIN
    IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'distributor commitments are permanent records'; END IF;
    IF NEW.kind <> OLD.kind OR NEW.description <> OLD.description OR NEW.shop_id <> OLD.shop_id
       OR NEW.invoice_id IS DISTINCT FROM OLD.invoice_id OR NEW.dispute_id IS DISTINCT FROM OLD.dispute_id
       OR NEW.created_by <> OLD.created_by OR NEW.created_at <> OLD.created_at OR NEW.distributor_id <> OLD.distributor_id THEN
      RAISE EXCEPTION 'what was committed cannot be edited — cancel it and record a new commitment';
    END IF;
    IF OLD.status <> 'open' THEN RAISE EXCEPTION 'a closed commitment cannot change'; END IF;
    RETURN NEW;
  END $$;
  CREATE TRIGGER distributor_commitment_guard BEFORE UPDATE OR DELETE ON distributor_commitments
    FOR EACH ROW EXECUTE FUNCTION distributor_commitment_guard();

  -- 3. disputes -------------------------------------------------------------
  ALTER TABLE disputes
    ADD COLUMN reference text,
    ADD COLUMN disputed_amount integer CHECK (disputed_amount IS NULL OR disputed_amount > 0),
    ADD COLUMN assigned_to integer REFERENCES users(id),
    ADD COLUMN opened_by text NOT NULL DEFAULT 'legacy',
    ADD COLUMN reopens_id integer REFERENCES disputes(id);
  UPDATE disputes SET reference = 'DSP-' || lpad(id::text, 6, '0');
  ALTER TABLE disputes ALTER COLUMN reference SET NOT NULL;
  CREATE UNIQUE INDEX disputes_reference ON disputes(reference);
  CREATE FUNCTION dispute_reference() RETURNS trigger LANGUAGE plpgsql AS $$
  BEGIN
    NEW.reference := 'DSP-' || lpad(NEW.id::text, 6, '0');
    RETURN NEW;
  END $$;
  CREATE TRIGGER dispute_reference BEFORE INSERT ON disputes FOR EACH ROW EXECUTE FUNCTION dispute_reference();
  CREATE TABLE dispute_events (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    dispute_id integer NOT NULL REFERENCES disputes(id),
    actor text NOT NULL,
    event text NOT NULL CHECK (event IN ('opened','reopened','assigned','evidence','under_review','decided')),
    detail text NOT NULL DEFAULT '',
    created_at timestamptz NOT NULL DEFAULT now()
  );
  CREATE INDEX dispute_events_d ON dispute_events(dispute_id, id);
  CREATE TRIGGER dispute_event_history BEFORE UPDATE OR DELETE ON dispute_events
    FOR EACH ROW EXECUTE FUNCTION duemate_refuse_audit_change();
  INSERT INTO dispute_events(dispute_id, actor, event, detail, created_at)
    SELECT id, 'legacy', 'opened', category || ': ' || left(reason, 200), created_at FROM disputes;
  CREATE TABLE dispute_evidence (
    id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    dispute_id integer NOT NULL REFERENCES disputes(id),
    added_by text NOT NULL,
    note text NOT NULL DEFAULT '' CHECK (length(note) <= 500),
    image bytea CHECK (image IS NULL OR octet_length(image) BETWEEN 1 AND 2097152),
    image_type text CHECK (image_type IS NULL OR image_type IN ('image/png','image/jpeg')),
    created_at timestamptz NOT NULL DEFAULT now(),
    CHECK ((image IS NULL) = (image_type IS NULL)),
    CHECK (image IS NOT NULL OR length(note) >= 4)
  );
  CREATE INDEX dispute_evidence_d ON dispute_evidence(dispute_id, id);
  CREATE TRIGGER dispute_evidence_history BEFORE UPDATE OR DELETE ON dispute_evidence
    FOR EACH ROW EXECUTE FUNCTION duemate_refuse_audit_change();
  ALTER TABLE dispute_decisions ADD COLUMN outcome text
    CHECK (outcome IS NULL OR outcome IN ('upheld','partly_upheld','not_upheld','withdrawn'));
  ALTER TABLE dispute_decisions ADD COLUMN adjustment_id integer REFERENCES invoice_adjustments(id);

  -- 4. identity-first follow-up -----------------------------------------------
  ALTER TABLE follow_up_reviews DROP CONSTRAINT follow_up_reviews_result_check;
  ALTER TABLE follow_up_reviews ADD CONSTRAINT follow_up_reviews_result_check CHECK (result IN (
    'missed','callback','proposal','help','stop','dispute',
    'unavailable','identity_failed','discussed','proposed','accepted','payment_reported','contact_changed','declined'));
  ALTER TABLE follow_up_reviews
    ADD COLUMN channel text CHECK (channel IS NULL OR channel IN ('phone','in_person','visit')),
    ADD COLUMN identity text CHECK (identity IS NULL OR identity IN ('verified','not_verified','wrong_party')),
    ADD COLUMN amount integer CHECK (amount IS NULL OR amount > 0),
    ADD COLUMN proposal_id integer REFERENCES commitment_proposals(id),
    ADD COLUMN note text CHECK (note IS NULL OR length(note) <= 300);
  -- Account-specific outcomes need a verified identity (enforced here as
  -- well as in lib/follow-up.ts). Rows written before 0032 have no channel.
  ALTER TABLE follow_up_reviews ADD CONSTRAINT follow_up_identity_first CHECK (
    channel IS NULL OR identity = 'verified'
    OR result IN ('missed','callback','unavailable','identity_failed','stop','contact_changed','declined','help'));

  -- 5. contact preference -----------------------------------------------------
  ALTER TABLE shops
    ADD COLUMN preferred_contact text CHECK (preferred_contact IS NULL OR preferred_contact IN ('phone','in_person','retailer_link','whatsapp')),
    ADD COLUMN contact_note text CHECK (contact_note IS NULL OR length(contact_note) <= 200);
`);
exports.down = () => {
  throw Error("Commitment, dispute and follow-up history is kept");
};
