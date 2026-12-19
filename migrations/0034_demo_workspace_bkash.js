// v0.25.1 — bKash sandbox checkout in the demo workspace.
//
// The live database is operational (not a disposable demo dataset),
// so the old dataset-wide gate refused every sandbox checkout —
// including in the seeded demo distributor workspace, where test
// payments are exactly what should run. Demo-ness becomes a
// per-workspace flag: the two seeded demo distributors are demo,
// every registered workspace is operational. Sandbox payments may
// create/settle/count only in a demo workspace (or a disposable
// dataset); live payments never run in a demo workspace.
exports.up = (pgm) => pgm.sql(`
  ALTER TABLE distributors ADD COLUMN is_demo boolean NOT NULL DEFAULT false;
  UPDATE distributors SET is_demo = true
    WHERE (id = 1 AND name = 'DueMate demo distributor')
       OR (id = 2 AND name = 'Demo Distributor 2');

  -- A payment minted from a bKash attempt carries the attempt's
  -- environment (sandbox attempts must not land as 'operational').
  CREATE OR REPLACE FUNCTION payment_environment() RETURNS trigger LANGUAGE plpgsql AS $$
  BEGIN
    IF NEW.source IN ('STRIPE','STRIPE_SIM') THEN NEW.environment='simulation';
    ELSIF NEW.attempt_id IS NOT NULL THEN
      SELECT environment INTO NEW.environment FROM payment_attempts WHERE id = NEW.attempt_id;
    ELSIF NEW.environment='operational' AND (SELECT disposable FROM dataset_settings) THEN NEW.environment='demo'; END IF;
    RETURN NEW;
  END $$;

  -- Sandbox/demo allocations count only inside a demo scope: a
  -- disposable dataset, or the invoice's own demo workspace. In an
  -- operational workspace they never count toward a balance.
  CREATE OR REPLACE VIEW allocated_payments AS
    SELECT p.* FROM payments p
    CROSS JOIN dataset_settings d
    JOIN invoices i ON i.id = p.invoice_id
    JOIN shops s ON s.id = i.shop_id
    JOIN distributors dist ON dist.id = s.distributor_id
    WHERE p.matched AND p.invoice_id IS NOT NULL AND
      (p.environment='operational' OR ((d.disposable OR dist.is_demo) AND p.environment IN ('demo','sandbox')));
`);
exports.down = () => { throw Error("Preserve demo-workspace payment scoping"); };
