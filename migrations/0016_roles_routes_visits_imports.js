// v0.22.0 — Roles, SR routes, field visits and import batches.
//
// Roles (users.role, staff_invites.role)
//   admin       the workspace owner(s): everything in their workspace.
//   accountant  bookkeeping: imports, payments, credit notes (and approves
//               them only when the workspace allows it), disputes, exports.
//   staff       the pre-0.22 general staff role, unchanged.
//   sr          a sales/collection representative: ONLY the shops on the
//               routes assigned to them, through /api/sr/* (lib/auth.ts
//               refuses every other staff API for this role).
//
// Routes: a named group of shops in one workspace, optionally assigned to
// one SR. shops.route_id is nullable — an unassigned shop is seen by owner,
// accountant and staff, never by an SR.
//
// Field visits: what an SR (or any staff member) heard at the shop — a
// proposed date and amount, a refusal, a dispute, "talk to the owner".
// Recorded as STAFF-ENTERED, never as a retailer confirmation and never as
// money. Append-only except the one-time owner/accountant review stamp.
//
// Import batches: every confirmed import is recorded with who, when, the
// source file's SHA-256, per-row outcomes and totals, so a daily upload can
// be reconciled and an identical retry is recognised instead of duplicated.
// invoices.import_batch_id links each imported invoice to its batch.
//
// Additive only; down() refuses.
exports.up = (pgm) => {
  pgm.sql(`
    ALTER TABLE users ADD CONSTRAINT users_role_valid
      CHECK (role IN ('admin', 'accountant', 'staff', 'sr'));
    ALTER TABLE staff_invites DROP CONSTRAINT IF EXISTS staff_invites_role_check;
    ALTER TABLE staff_invites ADD CONSTRAINT staff_invites_role_valid
      CHECK (role IN ('admin', 'accountant', 'staff', 'sr'));

    CREATE TABLE routes (
      id INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
      distributor_id INTEGER NOT NULL REFERENCES distributors(id),
      name TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 80),
      sr_user_id INTEGER REFERENCES users(id),
      created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      UNIQUE (distributor_id, name)
    );
    CREATE INDEX routes_sr ON routes(sr_user_id) WHERE sr_user_id IS NOT NULL;
    ALTER TABLE shops ADD COLUMN route_id INTEGER REFERENCES routes(id);
    CREATE INDEX shops_route ON shops(route_id) WHERE route_id IS NOT NULL;

    -- A route and its SR always belong to the same workspace; a shop and its route too.
    CREATE FUNCTION route_same_workspace() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN
      IF NEW.sr_user_id IS NOT NULL AND NOT EXISTS (
          SELECT 1 FROM users WHERE id = NEW.sr_user_id AND distributor_id = NEW.distributor_id AND role = 'sr') THEN
        RAISE EXCEPTION 'a route can only be assigned to an SR of the same workspace';
      END IF;
      RETURN NEW;
    END $$;
    CREATE TRIGGER routes_same_workspace BEFORE INSERT OR UPDATE ON routes
      FOR EACH ROW EXECUTE FUNCTION route_same_workspace();
    CREATE FUNCTION shop_route_same_workspace() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN
      IF NEW.route_id IS NOT NULL AND NOT EXISTS (
          SELECT 1 FROM routes WHERE id = NEW.route_id AND distributor_id = NEW.distributor_id) THEN
        RAISE EXCEPTION 'a shop can only be on a route of its own workspace';
      END IF;
      RETURN NEW;
    END $$;
    CREATE TRIGGER shops_route_same_workspace BEFORE INSERT OR UPDATE OF route_id, distributor_id ON shops
      FOR EACH ROW EXECUTE FUNCTION shop_route_same_workspace();

    CREATE TABLE field_visits (
      id INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
      distributor_id INTEGER NOT NULL REFERENCES distributors(id),
      shop_id INTEGER NOT NULL REFERENCES shops(id),
      invoice_id INTEGER REFERENCES invoices(id),
      recorded_by INTEGER NOT NULL REFERENCES users(id),
      outcome TEXT NOT NULL CHECK (outcome IN
        ('proposed_date', 'payment_reported', 'refused', 'disputed', 'return_claimed',
         'not_available', 'asked_for_owner', 'wrong_shop', 'other')),
      proposed_amount INTEGER CHECK (proposed_amount IS NULL OR proposed_amount > 0),
      proposed_date DATE,
      note TEXT NOT NULL DEFAULT '' CHECK (length(note) <= 500),
      created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      reviewed_by INTEGER REFERENCES users(id),
      reviewed_at TIMESTAMPTZ,
      review_note TEXT NOT NULL DEFAULT ''
    );
    CREATE INDEX field_visits_queue ON field_visits(distributor_id, reviewed_at, id);
    CREATE INDEX field_visits_shop ON field_visits(shop_id, id);
    CREATE FUNCTION field_visit_guard() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN
      IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'field visits are never deleted'; END IF;
      IF OLD.reviewed_at IS NOT NULL THEN RAISE EXCEPTION 'a reviewed field visit cannot change'; END IF;
      IF (NEW.distributor_id, NEW.shop_id, NEW.invoice_id, NEW.recorded_by, NEW.outcome, NEW.proposed_amount,
          NEW.proposed_date, NEW.note, NEW.created_at)
         IS DISTINCT FROM (OLD.distributor_id, OLD.shop_id, OLD.invoice_id, OLD.recorded_by, OLD.outcome,
          OLD.proposed_amount, OLD.proposed_date, OLD.note, OLD.created_at) THEN
        RAISE EXCEPTION 'only the review of a field visit can be recorded';
      END IF;
      RETURN NEW;
    END $$;
    CREATE TRIGGER field_visits_guard BEFORE UPDATE OR DELETE ON field_visits
      FOR EACH ROW EXECUTE FUNCTION field_visit_guard();

    CREATE TABLE import_batches (
      id INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
      distributor_id INTEGER NOT NULL REFERENCES distributors(id),
      created_by INTEGER NOT NULL REFERENCES users(id),
      created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      source_kind TEXT NOT NULL CHECK (source_kind IN ('csv', 'xlsx', 'photo', 'manual')),
      source_name TEXT NOT NULL DEFAULT '' CHECK (length(source_name) <= 200),
      source_sha256 TEXT NOT NULL CHECK (source_sha256 ~ '^[0-9a-f]{64}$'),
      rows_in_file INTEGER NOT NULL CHECK (rows_in_file >= 0),
      rows_created INTEGER NOT NULL CHECK (rows_created >= 0),
      rows_skipped INTEGER NOT NULL CHECK (rows_skipped >= 0),
      amount_in_file BIGINT NOT NULL,
      amount_created BIGINT NOT NULL,
      outcomes JSONB NOT NULL
    );
    CREATE UNIQUE INDEX import_batches_same_file ON import_batches(distributor_id, source_sha256);
    CREATE TRIGGER import_batches_append_only BEFORE UPDATE OR DELETE ON import_batches
      FOR EACH ROW EXECUTE FUNCTION duemate_refuse_audit_change();
    ALTER TABLE invoices ADD COLUMN import_batch_id INTEGER REFERENCES import_batches(id);
    CREATE INDEX invoices_import_batch ON invoices(import_batch_id) WHERE import_batch_id IS NOT NULL;

    -- Ageing and queue scans by workspace and due date.
    CREATE INDEX IF NOT EXISTS invoices_distributor_due ON invoices(distributor_id, status, due_date);
  `);
};

exports.down = () => {
  throw Error("Routes, field visits and import batches must be preserved");
};
