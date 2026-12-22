// Automated Bangla calls (docs/CALLING-AND-CONFIRMATION.md). Additive: one
// new table, nothing existing changes.
// - A row is one call. A call that may have been dialled is never dialled
//   again: a lost calling station ends it as 'failed', not 'scheduled'.
// - one_active: one call per retailer at a time. The request key makes a
//   double click one call.
// - Nothing here is money or a commitment. outcome_* is what was heard; it
//   enters DueMate only through lib/follow-up.ts saveReview.
exports.up = (pgm) => pgm.sql(`
SET LOCAL lock_timeout = '5s';
CREATE TABLE ai_calls (
  id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  distributor_id integer NOT NULL REFERENCES distributors(id),
  shop_id integer NOT NULL REFERENCES shops(id),
  invoice_id integer NOT NULL REFERENCES invoices(id),
  scheduled_by integer NOT NULL REFERENCES users(id),
  request_key uuid NOT NULL,
  scheduled_for timestamptz NOT NULL,
  status text NOT NULL DEFAULT 'scheduled' CHECK (status IN
    ('scheduled','calling','ringing','connected','completed','no_answer','busy','declined','unreachable','failed','cancelled')),
  status_note text CHECK (length(status_note) <= 300),
  events jsonb NOT NULL DEFAULT '[]',
  brief jsonb NOT NULL,
  balance_version integer,
  contact_event_id bigint,
  lease uuid,
  lease_until timestamptz,
  cancel_requested boolean NOT NULL DEFAULT false,
  dialled_at timestamptz,
  connected_at timestamptz,
  ended_at timestamptz,
  transcript jsonb,
  outcome text CHECK (outcome IN ('proposal','payment_reported','dispute','callback_requested','human_requested',
    'contact_declined','wrong_person','unclear','no_response','hung_up')),
  outcome_amount integer CHECK (outcome_amount > 0),
  outcome_date date,
  outcome_words text CHECK (length(outcome_words) <= 300),
  protected_at timestamptz,
  review text CHECK (review IN ('open','applied','dismissed')),
  review_key uuid NOT NULL DEFAULT gen_random_uuid(),
  reviewed_by integer REFERENCES users(id),
  reviewed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (distributor_id, scheduled_by, request_key),
  CHECK (outcome <> 'proposal' OR (outcome_amount IS NOT NULL AND outcome_date IS NOT NULL))
);
CREATE UNIQUE INDEX ai_calls_one_active ON ai_calls(shop_id) WHERE status IN ('scheduled','calling','ringing','connected');
CREATE INDEX ai_calls_open ON ai_calls(distributor_id, id DESC) WHERE review = 'open';
CREATE INDEX ai_calls_invoice ON ai_calls(invoice_id, id DESC);
CREATE FUNCTION ai_call_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'AI call records are permanent'; END IF;
  IF (NEW.distributor_id, NEW.shop_id, NEW.invoice_id, NEW.scheduled_by) IS DISTINCT FROM (OLD.distributor_id, OLD.shop_id, OLD.invoice_id, OLD.scheduled_by)
     OR (OLD.outcome IS NOT NULL AND (NEW.outcome, NEW.outcome_amount, NEW.outcome_date) IS DISTINCT FROM (OLD.outcome, OLD.outcome_amount, OLD.outcome_date))
     OR (OLD.review IN ('applied','dismissed') AND NEW.review IS DISTINCT FROM OLD.review)
     OR (OLD.dialled_at IS NOT NULL AND NEW.status = 'scheduled') THEN
    RAISE EXCEPTION 'what an AI call heard, and its review, cannot be rewritten';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER ai_call_guard BEFORE UPDATE OR DELETE ON ai_calls FOR EACH ROW EXECUTE FUNCTION ai_call_guard();
`);
exports.down = () => { throw Error("AI call records are contact history and must be preserved"); };
