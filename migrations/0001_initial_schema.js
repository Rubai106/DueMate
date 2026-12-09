// 0001_initial_schema — the full DueMate schema on Postgres (v0.18.0).
//
// Translated table by table from lib/schema.sql (25 tables) plus the
// columns lib/db.ts used to add at startup via ensureColumn
// (deliveries.evidence_type, deliveries.evidence_photo_path).
// Translation rules (see docs/POSTGRES_MIGRATION_PLAN.md §3):
//   - id INTEGER PRIMARY KEY AUTOINCREMENT -> INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY
//   - INTEGER 0/1 flags -> BOOLEAN
//   - datetime TEXT columns -> TIMESTAMPTZ (created_at, expires_at,
//     locked_until, captured_at, issued_at, reserved_until, used_at,
//     withdrawn_at, password_changed_at, resolved_at, updated_at)
//   - date-only TEXT columns -> DATE (due_date, promised_date,
//     delivery_date, paid_at)
//   - ''-as-absent TEXT columns -> nullable (expected_delivery_date DATE,
//     original_promised_date DATE, expired_at TIMESTAMPTZ)
//   - window_start stays BIGINT (epoch milliseconds, unchanged)
//   - JSON-in-TEXT stays TEXT (delivery_rule, history)
//   - partial unique indexes carried over verbatim
//
// The migration runner owns the schema now: lib/schema.sql is deleted
// with this change (single source of truth = these files).

exports.up = (pgm) => {
  pgm.sql(`
    CREATE TABLE distributors (
      id INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
      name TEXT NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now()
    );
    CREATE TABLE shops (
      id INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
      name TEXT NOT NULL,
      phone TEXT NOT NULL DEFAULT '',
      weekly_cap INTEGER NOT NULL DEFAULT 50000,
      distributor_id INTEGER NOT NULL DEFAULT 1 REFERENCES distributors(id),
      delivery_rule TEXT NOT NULL DEFAULT '{"shiftPerLateDay":1,"maxShiftDays":7}',
      created_at TIMESTAMPTZ NOT NULL DEFAULT now()
    );
    CREATE TABLE invoices (
      id INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
      shop_id INTEGER NOT NULL REFERENCES shops(id),
      number TEXT NOT NULL UNIQUE,
      amount INTEGER NOT NULL,
      due_date DATE NOT NULL,
      status TEXT NOT NULL DEFAULT 'OPEN',
      created_at TIMESTAMPTZ NOT NULL DEFAULT now()
    );
    CREATE TABLE promises (
      id INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
      invoice_id INTEGER NOT NULL REFERENCES invoices(id),
      amount INTEGER NOT NULL,
      promised_date DATE NOT NULL,
      status TEXT NOT NULL DEFAULT 'LOCKED',
      delivery_late_days INTEGER NOT NULL DEFAULT 0,
      expired_at TIMESTAMPTZ,
      original_promised_date DATE,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now()
    );
    CREATE TABLE instalment_plans (
      id INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
      invoice_id INTEGER NOT NULL REFERENCES invoices(id),
      plan_index INTEGER NOT NULL,
      amount INTEGER NOT NULL,
      due_date DATE NOT NULL,
      status TEXT NOT NULL DEFAULT 'TO_ARRANGE',
      promise_id INTEGER REFERENCES promises(id),
      created_at TIMESTAMPTZ NOT NULL DEFAULT now()
    );
    CREATE TABLE payment_attempts (
      id INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
      invoice_id INTEGER NOT NULL REFERENCES invoices(id),
      amount INTEGER NOT NULL,
      bkash_payment_id TEXT UNIQUE,
      bkash_trx_id TEXT,
      status TEXT NOT NULL DEFAULT 'created',
      reserved_until TIMESTAMPTZ,
      idempotency_key TEXT NOT NULL UNIQUE,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now()
    );
    CREATE UNIQUE INDEX idx_payment_attempts_bkash_payment_id
      ON payment_attempts(bkash_payment_id) WHERE bkash_payment_id IS NOT NULL;
    CREATE TABLE payments (
      id INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
      invoice_id INTEGER REFERENCES invoices(id),
      shop_id INTEGER REFERENCES shops(id),
      amount INTEGER NOT NULL,
      source TEXT NOT NULL DEFAULT 'STRIPE',
      reference TEXT NOT NULL DEFAULT '',
      matched BOOLEAN NOT NULL DEFAULT false,
      attempt_id INTEGER REFERENCES payment_attempts(id),
      idempotency_key TEXT,
      paid_at DATE NOT NULL DEFAULT CURRENT_DATE,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now()
    );
    CREATE UNIQUE INDEX idx_payments_idempotency_key
      ON payments(idempotency_key) WHERE idempotency_key IS NOT NULL;
    CREATE TABLE disputes (
      id INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
      invoice_id INTEGER NOT NULL REFERENCES invoices(id),
      reason TEXT NOT NULL,
      category TEXT NOT NULL DEFAULT 'OTHER',
      status TEXT NOT NULL DEFAULT 'OPEN',
      resolution_note TEXT NOT NULL DEFAULT '',
      created_at TIMESTAMPTZ NOT NULL DEFAULT now()
    );
    CREATE TABLE shop_permissions (
      shop_id INTEGER PRIMARY KEY REFERENCES shops(id),
      calls_allowed BOOLEAN NOT NULL DEFAULT true,
      captured_by TEXT NOT NULL DEFAULT 'legacy',
      captured_at TIMESTAMPTZ,
      scope TEXT NOT NULL DEFAULT 'ai-calls',
      channel TEXT NOT NULL DEFAULT 'staff-toggle',
      withdrawn_at TIMESTAMPTZ
    );
    CREATE TABLE escalations (
      id INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
      invoice_id INTEGER NOT NULL REFERENCES invoices(id),
      summary TEXT NOT NULL,
      assignee TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'OPEN',
      created_at TIMESTAMPTZ NOT NULL DEFAULT now()
    );
    CREATE TABLE receipts (
      id INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
      promise_id INTEGER NOT NULL REFERENCES promises(id),
      code TEXT NOT NULL UNIQUE,
      hash TEXT NOT NULL DEFAULT '',
      issued_at TIMESTAMPTZ NOT NULL DEFAULT now()
    );
    CREATE TABLE confirmations (
      id INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
      invoice_id INTEGER NOT NULL REFERENCES invoices(id),
      amount INTEGER NOT NULL,
      note TEXT NOT NULL DEFAULT '',
      created_at TIMESTAMPTZ NOT NULL DEFAULT now()
    );
    CREATE TABLE deliveries (
      id INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
      promise_id INTEGER NOT NULL REFERENCES promises(id),
      delivery_date DATE NOT NULL,
      expected_delivery_date DATE,
      products TEXT NOT NULL DEFAULT '',
      price INTEGER NOT NULL DEFAULT 0,
      evidence TEXT NOT NULL DEFAULT '',
      evidence_type TEXT NOT NULL DEFAULT 'note',
      evidence_photo_path TEXT NOT NULL DEFAULT '',
      created_at TIMESTAMPTZ NOT NULL DEFAULT now()
    );
    CREATE TABLE calls (
      id INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
      invoice_id INTEGER NOT NULL REFERENCES invoices(id),
      shop_id INTEGER NOT NULL REFERENCES shops(id),
      twilio_sid TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'queued',
      outcome TEXT NOT NULL DEFAULT '',
      duration INTEGER NOT NULL DEFAULT 0,
      history TEXT NOT NULL DEFAULT '[]',
      no_input INTEGER NOT NULL DEFAULT 0,
      source TEXT NOT NULL DEFAULT 'manual',
      stream_token TEXT NOT NULL DEFAULT '',
      created_at TIMESTAMPTZ NOT NULL DEFAULT now()
    );
    CREATE TABLE auto_call_settings (
      id INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
      distributor_id INTEGER NOT NULL DEFAULT 1,
      enabled BOOLEAN NOT NULL DEFAULT false,
      window_start TEXT NOT NULL DEFAULT '10:00',
      window_end TEXT NOT NULL DEFAULT '18:00',
      days_overdue INTEGER NOT NULL DEFAULT 1,
      max_per_day INTEGER NOT NULL DEFAULT 1,
      updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      UNIQUE (distributor_id)
    );
    CREATE TABLE auto_call_reservations (
      id INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
      invoice_id INTEGER NOT NULL REFERENCES invoices(id),
      dhaka_date TEXT NOT NULL,
      slot INTEGER NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      UNIQUE (invoice_id, dhaka_date, slot)
    );
    CREATE TABLE manual_call_leases (
      invoice_id INTEGER PRIMARY KEY REFERENCES invoices(id),
      created_at TIMESTAMPTZ NOT NULL DEFAULT now()
    );
    CREATE TABLE login_attempts (
      username TEXT PRIMARY KEY,
      failures INTEGER NOT NULL DEFAULT 0,
      locked_until TIMESTAMPTZ
    );
    CREATE TABLE payment_reconciliations (
      id INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
      attempt_id INTEGER NOT NULL REFERENCES payment_attempts(id),
      invoice_id INTEGER NOT NULL REFERENCES invoices(id),
      payment_id INTEGER REFERENCES payments(id),
      amount INTEGER NOT NULL,
      trx_id TEXT,
      reason TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'OPEN',
      resolution_note TEXT,
      resolved_at TIMESTAMPTZ,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now()
    );
    CREATE TABLE bkash_trx_notes (
      id INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
      invoice_id INTEGER NOT NULL REFERENCES invoices(id),
      trx_number TEXT NOT NULL,
      recorded_by TEXT NOT NULL DEFAULT '',
      created_at TIMESTAMPTZ NOT NULL DEFAULT now()
    );
    CREATE TABLE retailer_links (
      id INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
      shop_id INTEGER NOT NULL REFERENCES shops(id),
      token_hash TEXT NOT NULL UNIQUE,
      expires_at TIMESTAMPTZ NOT NULL,
      used_at TIMESTAMPTZ,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now()
    );
    CREATE TABLE retailer_sessions (
      id INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
      shop_id INTEGER NOT NULL REFERENCES shops(id),
      token_hash TEXT NOT NULL UNIQUE,
      expires_at TIMESTAMPTZ NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now()
    );
    CREATE TABLE users (
      id INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
      username TEXT NOT NULL UNIQUE,
      password_hash TEXT NOT NULL,
      role TEXT NOT NULL DEFAULT 'staff',
      distributor_id INTEGER NOT NULL DEFAULT 1,
      password_changed_at TIMESTAMPTZ,
      active BOOLEAN NOT NULL DEFAULT true,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now()
    );
    CREATE TABLE ai_rate_limits (
      session_hash TEXT NOT NULL,
      endpoint TEXT NOT NULL,
      window_start BIGINT NOT NULL,
      count INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY (session_hash, endpoint)
    );
    CREATE TABLE sessions (
      id INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
      user_id INTEGER NOT NULL REFERENCES users(id),
      token_hash TEXT NOT NULL,
      expires_at TIMESTAMPTZ NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now()
    );
  `);
};

exports.down = (pgm) => {
  pgm.sql(`
    DROP TABLE IF EXISTS sessions CASCADE;
    DROP TABLE IF EXISTS ai_rate_limits CASCADE;
    DROP TABLE IF EXISTS users CASCADE;
    DROP TABLE IF EXISTS retailer_sessions CASCADE;
    DROP TABLE IF EXISTS retailer_links CASCADE;
    DROP TABLE IF EXISTS bkash_trx_notes CASCADE;
    DROP TABLE IF EXISTS payment_reconciliations CASCADE;
    DROP TABLE IF EXISTS payment_attempts CASCADE;
    DROP TABLE IF EXISTS login_attempts CASCADE;
    DROP TABLE IF EXISTS manual_call_leases CASCADE;
    DROP TABLE IF EXISTS auto_call_reservations CASCADE;
    DROP TABLE IF EXISTS auto_call_settings CASCADE;
    DROP TABLE IF EXISTS calls CASCADE;
    DROP TABLE IF EXISTS deliveries CASCADE;
    DROP TABLE IF EXISTS confirmations CASCADE;
    DROP TABLE IF EXISTS receipts CASCADE;
    DROP TABLE IF EXISTS escalations CASCADE;
    DROP TABLE IF EXISTS shop_permissions CASCADE;
    DROP TABLE IF EXISTS disputes CASCADE;
    DROP TABLE IF EXISTS payments CASCADE;
    DROP TABLE IF EXISTS instalment_plans CASCADE;
    DROP TABLE IF EXISTS promises CASCADE;
    DROP TABLE IF EXISTS invoices CASCADE;
    DROP TABLE IF EXISTS shops CASCADE;
    DROP TABLE IF EXISTS distributors CASCADE;
  `);
};
