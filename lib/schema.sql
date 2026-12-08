CREATE TABLE IF NOT EXISTS distributors (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
-- Distributor 1 is the demo distributor that ships with the seed. Other
-- distributors share the same retailers (matched by shop phone number),
-- so one retailer's weekly Promise Lock cap is shared across all of them.
CREATE TABLE IF NOT EXISTS shops (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  phone TEXT NOT NULL DEFAULT '',
  weekly_cap INTEGER NOT NULL DEFAULT 50000,
  distributor_id INTEGER NOT NULL DEFAULT 1 REFERENCES distributors(id), -- distributors.id; the FK holds because getDb() inserts the demo distributors (INSERT OR IGNORE) before any shop insert (v0.11.0, Phase 3 item 3e) — the old "no FK so a shop can be created before distributors are seeded" rationale is gone
  -- Per-distributor Two-Way Promise rule (JSON): how many days the payment
  -- date shifts per late delivery day, and the maximum shift in days.
  delivery_rule TEXT NOT NULL DEFAULT '{"shiftPerLateDay":1,"maxShiftDays":7}',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS invoices (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  shop_id INTEGER NOT NULL REFERENCES shops(id),
  number TEXT NOT NULL UNIQUE,
  amount INTEGER NOT NULL,
  due_date TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'OPEN', -- OPEN | SETTLED | DISPUTED
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS promises (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  invoice_id INTEGER NOT NULL REFERENCES invoices(id),
  amount INTEGER NOT NULL,
  promised_date TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'LOCKED', -- LOCKED | KEPT | BROKEN
  delivery_late_days INTEGER NOT NULL DEFAULT 0,
  -- v0.17.0, F-01: UTC datetime the promise expired ('' = never
  -- expired). The status becomes BROKEN and expired_at records when,
  -- so the expiry stays visible in the promise history even after
  -- the invoice later settles (settlement closes an expired promise
  -- as KEPT, paid late — the marker stays). Old DBs gain it via
  -- ensureColumn.
  expired_at TEXT NOT NULL DEFAULT '',
  -- v0.12.0, §16 item 4: promised_date before the first delivery
  -- shift ('' = never shifted). Old DBs gain it via ensureColumn.
  original_promised_date TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
-- Instalment plans (v0.14.0, Batch 3, audit J-P1-02): when a retailer
-- picks an instalment option, the FULL plan is stored — amounts +
-- dates — as one row per instalment, linked to the invoice. Only the
-- first row is LOCKED (it carries the locked promise's id); the later
-- rows are TO_ARRANGE — a schedule, never a locked promise. Locking
-- a later instalment flips its row to LOCKED under the same Lock
-- check; closing its promise moves it to KEPT/BROKEN; settling the
-- invoice closes the whole plan. There is deliberately NO unique key
-- on (invoice_id, plan_index): a second plan for the same invoice —
-- after the first has fully closed — must not collide on its first
-- row. One plan is open at a time by construction (a new plan is
-- only created when no TO_ARRANGE/LOCKED row exists for the invoice).
CREATE TABLE IF NOT EXISTS instalment_plans (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  invoice_id INTEGER NOT NULL REFERENCES invoices(id),
  plan_index INTEGER NOT NULL, -- 1..count within its plan
  amount INTEGER NOT NULL,
  due_date TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'TO_ARRANGE', -- TO_ARRANGE | LOCKED | KEPT | BROKEN | CLOSED
  promise_id INTEGER REFERENCES promises(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS payments (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  invoice_id INTEGER REFERENCES invoices(id),
  -- The shop that handed over the cash, for payments with no invoice
  -- to attach to (v0.11.13, offline cash). NULL for invoice-attached
  -- payments, whose shop is reached through the invoice.
  shop_id INTEGER REFERENCES shops(id),
  amount INTEGER NOT NULL,
  source TEXT NOT NULL DEFAULT 'STRIPE', -- STRIPE | CASH
  reference TEXT NOT NULL DEFAULT '',
  matched INTEGER NOT NULL DEFAULT 0,
  -- The bKash payment_attempts row this payment settled, when the
  -- payment came through bKash (v0.11.0, Phase 1 item 1d). NULL for
  -- cash / simulated payments. Added to old DBs by ensureColumn in
  -- lib/db.ts — the settlement is recorded with the attempt id so a
  -- payment can always be traced back to its verified attempt.
  attempt_id INTEGER REFERENCES payment_attempts(id),
  -- Client-supplied idempotency key (v0.11.0, Phase 2 item 2f): a
  -- retried cash submission with the same key returns the original
  -- payment instead of recording a second one. NULL for payments
  -- recorded before keys existed (bKash / simulated payments).
  idempotency_key TEXT,
  -- When the money actually arrived (ISO date). Used for on-time payment
  -- history in prioritisation; defaults to insert time.
  paid_at TEXT NOT NULL DEFAULT (datetime('now')),
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
-- One key, one payment: a repeat submission with the same key is a
-- duplicate, never a second row. Partial index — NULL keys (pre-key
-- payments) are exempt.
CREATE UNIQUE INDEX IF NOT EXISTS idx_payments_idempotency_key
  ON payments(idempotency_key) WHERE idempotency_key IS NOT NULL;
CREATE TABLE IF NOT EXISTS disputes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  invoice_id INTEGER NOT NULL REFERENCES invoices(id),
  reason TEXT NOT NULL,
  -- Structured category for retailer-reported problems; free-text detail
  -- lives in `reason`. MISSING_PAYMENT | RETURN | WRONG_CHARGE | OTHER
  category TEXT NOT NULL DEFAULT 'OTHER',
  status TEXT NOT NULL DEFAULT 'OPEN', -- OPEN | RESOLVED
  -- "What we agreed" note, written when staff resolve the dispute
  -- (v0.11.6: the dispute card's note box). Kept in ensureColumn in
  -- lib/db.ts too, so databases created before this column existed
  -- still gain it at startup.
  resolution_note TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS shop_permissions (
  shop_id INTEGER PRIMARY KEY REFERENCES shops(id),
  calls_allowed INTEGER NOT NULL DEFAULT 1,
  -- Provenance (v0.11.0, Phase 2 item 2d): who granted the permission,
  -- when, and for what scope. 'legacy' marks rows written before
  -- provenance existed; the seed writes 'seed'.
  captured_by TEXT NOT NULL DEFAULT 'legacy',
  captured_at TEXT,
  scope TEXT NOT NULL DEFAULT 'ai-calls',
  -- Consent provenance (v0.11.16, review P1 item 5): how it was
  -- captured ('staff-toggle' | 'retailer-phone' | 'retailer-in-person'
  -- | 'seed-demo') and when a grant was withdrawn. Old databases gain
  -- both columns via ensureColumn in lib/db.ts.
  channel TEXT NOT NULL DEFAULT 'staff-toggle',
  withdrawn_at TEXT
);
CREATE TABLE IF NOT EXISTS escalations (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  invoice_id INTEGER NOT NULL REFERENCES invoices(id),
  summary TEXT NOT NULL,
  assignee TEXT NOT NULL DEFAULT '', -- staff username the case is handed to (v0.11.8, gap 3); '' = unassigned, visible to all staff
  status TEXT NOT NULL DEFAULT 'OPEN', -- OPEN | DONE
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS receipts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  promise_id INTEGER NOT NULL REFERENCES promises(id),
  code TEXT NOT NULL UNIQUE,
  -- HMAC-SHA256 of code|promise_id|amount|promised_date, keyed by
  -- RECEIPT_HMAC_SECRET, computed at issue time (v0.11.0, Phase 3
  -- item 3a). Receipts issued before that change carry the plain
  -- SHA-256 of the same facts and still verify as kind "legacy".
  -- Anyone can re-check a receipt with GET /api/receipts/verify.
  hash TEXT NOT NULL DEFAULT '',
  issued_at TEXT NOT NULL DEFAULT (datetime('now'))
);
-- Retailer balance confirmations from the retailer page: the retailer
-- confirms an amount for an invoice (not a payment, just an agreement
-- that the balance is right).
CREATE TABLE IF NOT EXISTS confirmations (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  invoice_id INTEGER NOT NULL REFERENCES invoices(id),
  amount INTEGER NOT NULL,
  note TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
-- Delivery confirmations for Two-Way Promises: what was delivered, when,
-- for how much, and the evidence (a note or a photo reference).
CREATE TABLE IF NOT EXISTS deliveries (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  promise_id INTEGER NOT NULL REFERENCES promises(id),
  delivery_date TEXT NOT NULL,
  -- The date the delivery was AGREED for (v0.11.0, Phase 2 item 2e):
  -- the delay endpoint derives lateness as delivery_date minus this
  -- date, floored at 0 — never from a caller-supplied number of days.
  expected_delivery_date TEXT NOT NULL DEFAULT '',
  products TEXT NOT NULL DEFAULT '',
  price INTEGER NOT NULL DEFAULT 0,
  evidence TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
-- Real phone calls (Twilio): one row per outbound call. `status` is the
-- telephony state Twilio reports (queued, ringing, in-progress,
-- completed, busy, no-answer, failed, canceled). `outcome` is what the
-- conversation achieved (promise_locked, dispute, opted_out, completed,
-- no_answer, failed). `history` is the JSON conversation turns, so the
-- stateless TwiML webhook can continue the call turn by turn. This table
-- is an audit log only — the status webhook never settles, promises, or
-- changes an invoice.
CREATE TABLE IF NOT EXISTS calls (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  invoice_id INTEGER NOT NULL REFERENCES invoices(id),
  shop_id INTEGER NOT NULL REFERENCES shops(id),
  twilio_sid TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'queued',
  outcome TEXT NOT NULL DEFAULT '',
  duration INTEGER NOT NULL DEFAULT 0,
  history TEXT NOT NULL DEFAULT '[]',
  no_input INTEGER NOT NULL DEFAULT 0,
  -- Who placed the call (v0.11.14, auto-call): 'manual' for a staff
  -- tap on Call by phone, 'auto' for the calling server. Added to old
  -- DBs by ensureColumn in lib/db.ts — pre-existing rows are manual.
  source TEXT NOT NULL DEFAULT 'manual',
  -- Per-call Media Streams token (v0.10.1, security fix 5): minted when
  -- the call row is created, handed to Twilio as a <Stream> custom
  -- parameter, and verified by the bridge before the stream is
  -- accepted — a bare CallSid alone must never impersonate Twilio.
  stream_token TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
-- Auto-call settings (v0.11.14): one row (id = 1), edited by the admin
-- from the dashboard. enabled = the calling server runs at all;
-- window_start/end = the Dhaka hours auto-calls may run (HH:MM);
-- days_overdue = how many days past the due date before the first
-- auto-call; max_per_day = the cap on auto-calls per invoice per day.
CREATE TABLE IF NOT EXISTS auto_call_settings (
  id INTEGER PRIMARY KEY,
  -- v0.11.17, per-distributor settings: one row per distributor, keyed
  -- by distributor_id (UNIQUE), not one global row. The old table
  -- enforced a single row with CHECK (id = 1); databases created
  -- before this change are rebuilt on startup by lib/db.ts, which
  -- copies the old global row values into a row for each distributor.
  distributor_id INTEGER NOT NULL DEFAULT 1,
  -- v0.11.16, review P1: OFF by default (was 1). A seeded demo with
  -- real Twilio credentials plus an external tick trigger must never
  -- start phoning retailers on its own — the admin turns it on
  -- explicitly. The schema inserts the row on every fresh database,
  -- so this default IS the fresh-deploy behaviour; the
  -- DEFAULT_AUTO_CALL_SETTINGS constant in lib/db.ts is only the
  -- fallback when no row exists. Databases that already stored
  -- enabled = 1 keep it — the admin toggles it off from the dashboard.
  enabled INTEGER NOT NULL DEFAULT 0,
  window_start TEXT NOT NULL DEFAULT '10:00',
  window_end TEXT NOT NULL DEFAULT '18:00',
  days_overdue INTEGER NOT NULL DEFAULT 1,
  max_per_day INTEGER NOT NULL DEFAULT 1,
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (distributor_id)
);
-- One auto-call slot per invoice per Dhaka date (v0.11.18, review
-- P1): the tick reserves its slot atomically BEFORE dialling, so two
-- overlapping ticks cannot both call the same invoice. `slot` is the
-- attempt number within the day (1..maxPerDay) — the reservation is
-- the lease; the calls row remains the once-per-day record. Old rows
-- are harmless (the UNIQUE key includes the date) and never need
-- cleanup. Added here, so fresh and old databases both get it:
-- getDb() runs this schema on every open.
CREATE TABLE IF NOT EXISTS auto_call_reservations (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  invoice_id INTEGER NOT NULL REFERENCES invoices(id),
  dhaka_date TEXT NOT NULL,
  slot INTEGER NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (invoice_id, dhaka_date, slot)
);
-- Manual-call lease (v0.13.0, Batch 2, audit J-P1-03): one row per
-- invoice while a manual (or auto) call placed through
-- requestPhoneCall is in progress. A second tap on the same invoice
-- finds the row and is refused 409 "already being called" instead of
-- dialling the retailer twice. The row is released when Twilio's
-- status callback reports a terminal outcome (completed / failed /
-- no-answer / busy / canceled), when the dial itself fails, or by
-- stale cleanup (older than 15 minutes — a call that never got a
-- callback must never block all later calls). Unlike
-- auto_call_reservations, a lease is never kept for the day: it
-- guards the call in progress, not the daily limit.
CREATE TABLE IF NOT EXISTS manual_call_leases (
  invoice_id INTEGER PRIMARY KEY REFERENCES invoices(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
INSERT OR IGNORE INTO auto_call_settings (id) VALUES (1);
-- Failed staff sign-ins (v0.10.1, security fix 3): one row per username
-- that has failed recently. 5 consecutive failures lock the account for
-- 15 minutes; a successful sign-in deletes the row. Only failures for
-- existing, active users are recorded — unknown usernames never create
-- rows, so the table cannot be filled with junk or used to enumerate
-- accounts.
CREATE TABLE IF NOT EXISTS login_attempts (
  username TEXT PRIMARY KEY,
  failures INTEGER NOT NULL DEFAULT 0,
  locked_until TEXT
);
-- bKash payment attempts (v0.10.0): one row per checkout session. The
-- idempotency_key is minted per create so a retry never reuses a
-- paymentID; status is created | executed | verified | failed. Only a
-- query-verified attempt (transactionStatus === 'Completed', exact
-- amount) ever settles an invoice — the callback alone settles nothing.
-- v0.11.2: status gains pending_verification (a transient verification
-- failure — network/5xx, or a query saying still pending — leaves the
-- attempt retryable instead of failed; see lib/bkash-verify.ts), and
-- reserved_until is the moment the amount this checkout reserves
-- stops counting against the invoice balance (30 minutes after
-- creation; verified/failed attempts hold no reservation).
CREATE TABLE IF NOT EXISTS payment_attempts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  invoice_id INTEGER NOT NULL REFERENCES invoices(id),
  amount INTEGER NOT NULL,
  -- UNIQUE (v0.11.0, Phase 1 item 1d): one bKash paymentID belongs to
  -- exactly one attempt, so two attempts can never claim the same
  -- checkout. NULL until bKash returns a paymentID at create time.
  bkash_payment_id TEXT UNIQUE,
  bkash_trx_id TEXT,
  status TEXT NOT NULL DEFAULT 'created', -- created | executed | pending_verification | verified | failed
  reserved_until TEXT,
  idempotency_key TEXT NOT NULL UNIQUE,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
-- bKash payment reconciliations (v0.11.2): money bKash confirmed as
-- collected that could NOT be applied to its invoice at settle time
-- (amount above the remaining balance, or the invoice no longer OPEN).
-- The payment itself is still recorded (matched = 0, so it never
-- counts toward the balance), and this row is the staff-visible trail:
-- status OPEN until staff resolve it via POST
-- /api/payments/bkash/reconcile — either by applying the payment to
-- the same invoice once room opens, or by resolving it with a note
-- (e.g. refunded offline). payment_id is the unmatched payment row;
-- resolution_note / resolved_at record how it was closed.
CREATE TABLE IF NOT EXISTS payment_reconciliations (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  attempt_id INTEGER NOT NULL REFERENCES payment_attempts(id),
  invoice_id INTEGER NOT NULL REFERENCES invoices(id),
  payment_id INTEGER REFERENCES payments(id),
  amount INTEGER NOT NULL,
  trx_id TEXT,
  reason TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'OPEN', -- OPEN | RESOLVED
  resolution_note TEXT,
  resolved_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
-- bKash transaction numbers staff wrote down (v0.11.7): after the
-- retailer pays on their own phone, staff note the bKash transaction
-- number the retailer shows them, with the invoice, the staff
-- username who noted it, and when. A note only — it never settles or
-- verifies anything; the owner checks it against the bKash statement
-- and marks paid. Declared here so fresh databases get it; getDb()
-- runs this schema on every open, so old databases gain it too.
CREATE TABLE IF NOT EXISTS bkash_trx_notes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  invoice_id INTEGER NOT NULL REFERENCES invoices(id),
  trx_number TEXT NOT NULL,
  recorded_by TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
-- Retailer access links (v0.11.0, Phase 1 item 1b): one row per signed
-- one-time link a staff member generates for a shop. Only the SHA-256
-- of the token is stored — the token itself is never in the database.
-- A link is single-use (used_at set on first open) and expires after
-- 24 hours; reuse or expiry fails at the link page, never silently.
CREATE TABLE IF NOT EXISTS retailer_links (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  shop_id INTEGER NOT NULL REFERENCES shops(id),
  token_hash TEXT NOT NULL UNIQUE,
  expires_at TEXT NOT NULL,
  used_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
-- Retailer sessions (v0.11.0, Phase 1 item 1b): opened by consuming a
-- valid link. The browser cookie holds the raw token; only its SHA-256
-- is stored here. A session is bound to one shop id — every retailer
-- route checks the session's shop owns the invoice. Sessions last
-- 24 hours; there is no password and no phone number involved.
CREATE TABLE IF NOT EXISTS retailer_sessions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  shop_id INTEGER NOT NULL REFERENCES shops(id),
  token_hash TEXT NOT NULL UNIQUE,
  expires_at TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
-- Staff accounts (v0.10.0, item C): replaces the shared DUEMATE_STAFF_PIN.
-- role is admin | staff. password_changed_at is NULL until the user sets
-- their own password — those users must change it before any staff route
-- answers. active = 0 disables the account (and its sessions).
CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  username TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'staff', -- admin | staff
  -- Tenant (v0.11.16, review P0): the ONE distributor this account
  -- belongs to. The admin is scoped like any staff account — no global
  -- view of another distributor's data. No REFERENCES clause here on
  -- purpose: the admin bootstrap (lib/admin-bootstrap.mjs) inserts the
  -- first admin before the distributors rows are ensured, and a foreign
  -- key would fail that insert on a fresh database. Old databases gain
  -- the column via ensureColumn in lib/db.ts (default 1).
  distributor_id INTEGER NOT NULL DEFAULT 1,
  password_changed_at TEXT,
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
-- AI-endpoint rate limits (v0.11.0, Phase 3 item 3b): one row per
-- staff session (SHA-256 of the session token — the raw token is never
-- stored) per endpoint, counting requests in the current 10-minute
-- window. 30 requests per 10 minutes per session per endpoint; see
-- lib/ai-rate-limit.ts for the numbers.
CREATE TABLE IF NOT EXISTS ai_rate_limits (
  session_hash TEXT NOT NULL,
  endpoint TEXT NOT NULL,
  window_start INTEGER NOT NULL,
  count INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (session_hash, endpoint)
);
-- Login sessions: the browser cookie holds the raw token; only its
-- SHA-256 is stored here. Sessions expire 8 hours after login.
CREATE TABLE IF NOT EXISTS sessions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id),
  token_hash TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
