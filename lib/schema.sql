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
  distributor_id INTEGER NOT NULL DEFAULT 1, -- distributors.id; no FK so a shop can be created before distributors are seeded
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
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS payments (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  invoice_id INTEGER REFERENCES invoices(id),
  amount INTEGER NOT NULL,
  source TEXT NOT NULL DEFAULT 'STRIPE', -- STRIPE | CASH
  reference TEXT NOT NULL DEFAULT '',
  matched INTEGER NOT NULL DEFAULT 0,
  -- When the money actually arrived (ISO date). Used for on-time payment
  -- history in prioritisation; defaults to insert time.
  paid_at TEXT NOT NULL DEFAULT (datetime('now')),
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS disputes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  invoice_id INTEGER NOT NULL REFERENCES invoices(id),
  reason TEXT NOT NULL,
  -- Structured category for retailer-reported problems; free-text detail
  -- lives in `reason`. MISSING_PAYMENT | RETURN | WRONG_CHARGE | OTHER
  category TEXT NOT NULL DEFAULT 'OTHER',
  status TEXT NOT NULL DEFAULT 'OPEN', -- OPEN | RESOLVED
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS shop_permissions (
  shop_id INTEGER PRIMARY KEY REFERENCES shops(id),
  calls_allowed INTEGER NOT NULL DEFAULT 1
);
CREATE TABLE IF NOT EXISTS escalations (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  invoice_id INTEGER NOT NULL REFERENCES invoices(id),
  summary TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'OPEN', -- OPEN | DONE
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS receipts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  promise_id INTEGER NOT NULL REFERENCES promises(id),
  code TEXT NOT NULL UNIQUE,
  -- SHA-256 of code|promise_id|amount|promised_date, computed at issue
  -- time. Anyone can re-check a receipt with GET /api/receipts/verify.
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
  -- Per-call Media Streams token (v0.10.1, security fix 5): minted when
  -- the call row is created, handed to Twilio as a <Stream> custom
  -- parameter, and verified by the bridge before the stream is
  -- accepted — a bare CallSid alone must never impersonate Twilio.
  stream_token TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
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
CREATE TABLE IF NOT EXISTS payment_attempts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  invoice_id INTEGER NOT NULL REFERENCES invoices(id),
  amount INTEGER NOT NULL,
  bkash_payment_id TEXT,
  bkash_trx_id TEXT,
  status TEXT NOT NULL DEFAULT 'created', -- created | executed | verified | failed
  idempotency_key TEXT NOT NULL UNIQUE,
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
  password_changed_at TEXT,
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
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
