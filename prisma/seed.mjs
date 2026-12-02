// Seed the demo dataset (labelled as demo data in the UI).
// Run: npm run seed
import { DatabaseSync } from "node:sqlite";
import { readFileSync, mkdirSync } from "node:fs";
import { createHash, randomBytes, scryptSync } from "node:crypto";
import path from "node:path";

// v0.11.0, Phase 2 item 2g-i: the seed respects DATABASE_FILE exactly
// like the app does (lib/db.ts) — same env var, same default — so
// seeding a throwaway or Render-disk path writes there, not always to
// data/duemate.db.
// v0.11.3: plain Node does not read `.env` — only Next.js does —
// so without this the seed never saw DUEMATE_ADMIN_PASSWORD from
// the file and silently created no admin. Load it first, before
// anything below reads process.env. A missing .env is a no-op and
// real environment variables always win (see lib/load-env.mjs).
import { loadEnvFile } from "../lib/load-env.mjs";

loadEnvFile();
// Demo staff gate (v0.11.17): the two demo staff accounts below have
// published passwords, so the seed creates them ONLY when
// DUEMATE_SEED_DEMO_STAFF is exactly "true". Default off. This flag is
// for demo databases with fixture data only, never set it on a database
// with real records.
const SEED_DEMO_STAFF =
  String(process.env.DUEMATE_SEED_DEMO_STAFF ?? "").trim().toLowerCase() === "true";

const DB_PATH = process.env.DATABASE_FILE ?? path.join(process.cwd(), "data", "duemate.db");
mkdirSync(path.dirname(DB_PATH), { recursive: true });
const db = new DatabaseSync(DB_PATH);
db.exec("PRAGMA foreign_keys = ON;");
db.exec(readFileSync(path.join(process.cwd(), "lib", "schema.sql"), "utf8"));

// Admin bootstrap (v0.11.0, Phase 1 item 1c): NO default password.
// The seed creates an admin ONLY when the deployer sets
// DUEMATE_ADMIN_PASSWORD (at least 8 characters) and no admin exists
// yet — password_changed_at stays NULL so the app forces a change
// before any staff route answers. Same scrypt format as
// lib/auth.ts hashPassword (saltHex:hashHex). Once an admin exists,
// bootstrap is disabled: setting the variable later creates or
// resets nothing. (Demo staff accounts do not count — see
// lib/admin-bootstrap.mjs.) Runs before the already-seeded early exit
// below, so older databases get the bootstrap too.
import { bootstrapAdmin } from "../lib/admin-bootstrap.mjs";

bootstrapAdmin(db, process.env);

const existing = db.prepare("SELECT COUNT(*) AS n FROM shops").get();
if (existing.n > 0) {
  console.log("Already seeded — delete data/duemate.db to reseed.");
  process.exit(0);
}

// v0.11.17, per-distributor auto-call settings: one row per distributor.
// The schema already creates the distributor 1 row; this creates the
// distributor 2 row (and re-asserts distributor 1). Idempotent: the
// seed only runs on a fresh database, but WHERE NOT EXISTS keeps it
// safe to re-run.
db.exec(
  "INSERT INTO auto_call_settings (distributor_id) SELECT 1 WHERE NOT EXISTS (SELECT 1 FROM auto_call_settings WHERE distributor_id = 1)"
);
db.exec(
  "INSERT INTO auto_call_settings (distributor_id) SELECT 2 WHERE NOT EXISTS (SELECT 1 FROM auto_call_settings WHERE distributor_id = 2)"
);

const shop = db.prepare(
  "INSERT INTO shops (name, phone, weekly_cap, distributor_id) VALUES (?, ?, ?, ?)"
);
const inv = db.prepare(
  "INSERT INTO invoices (shop_id, number, amount, due_date, status) VALUES (?, ?, ?, ?, ?)"
);
const prom = db.prepare(
  "INSERT INTO promises (invoice_id, amount, promised_date, status) VALUES (?, ?, ?, ?)"
);

db.prepare("INSERT OR IGNORE INTO distributors (id, name) VALUES (1, ?)").run("DueMate demo distributor");
db.prepare("INSERT OR IGNORE INTO distributors (id, name) VALUES (2, ?)").run("Demo Distributor 2");

// Demo staff accounts (v0.11.16, tenant isolation review P0) — one per
// distributor, so the fixture proves isolation both ways: demo-staff-d1
// sees only distributor 1's shops/invoices/promises, demo-staff-d2 only
// distributor 2's. DEMO ONLY — these passwords are published in this
// file, so change or delete these accounts before any real use.
// password_changed_at is set, so they can sign in immediately (no
// forced-change gate). Same scrypt format as lib/auth.ts hashPassword.
// Gated on DUEMATE_SEED_DEMO_STAFF=true (v0.11.17): the seed creates no
// demo staff by default, so a database seeded without the flag has no
// published-password accounts at all. Set the flag only for demo
// databases with fixture data, never on a database with real records.
if (SEED_DEMO_STAFF) {
  const demoStaffHash = (password) => {
    const salt = randomBytes(16);
    const hash = scryptSync(password, salt, 64).toString("hex");
    return `${salt.toString("hex")}:${hash}`;
  };
  const mkDemoStaff = db.prepare(
    "INSERT INTO users (username, password_hash, role, distributor_id, password_changed_at) VALUES (?, ?, 'staff', ?, datetime('now'))"
  );
  mkDemoStaff.run("demo-staff-d1", demoStaffHash("demo-d1-staff"), 1);
  mkDemoStaff.run("demo-staff-d2", demoStaffHash("demo-d2-staff"), 2);
}

const rahela = Number(shop.run("Rahela Store", "01710000001", 50000, 1).lastInsertRowid);
const karim = Number(shop.run("Karim Traders", "01710000002", 50000, 1).lastInsertRowid);
const alam = Number(shop.run("Alam Store", "01710000003", 40000, 1).lastInsertRowid);
const newm = Number(shop.run("New Market Store", "01710000004", 60000, 1).lastInsertRowid);
// Cross-distributor retailer: the SAME shop phone as Karim Traders, but
// under Demo Distributor 2 — so Karim's weekly Promise Lock cap is shared
// across both distributors (the ৳30,000 LOCKED promise on INV-221 already
// counts against this shop's room too).
const karimD2 = Number(shop.run("Karim Traders (Distributor 2)", "01710000002", 50000, 2).lastInsertRowid);

// Default-deny (v0.11.0, Phase 2 item 2d): calls need an explicit
// permission record, so the seed grants one for every demo shop —
// captured_by 'seed', channel 'seed-demo', scope 'ai-calls' — or the
// demo call buttons would all answer 403. DEMO FIXTURE ONLY: these rows
// are seed-written grants, NOT retailer consent — no retailer was asked.
// A staff-set toggle must never be described as verified retailer
// consent (v0.11.16, review P1 item 5); only a record whose channel
// shows the retailer themself granted it counts as that. Real shops get
// no record until staff grant it.
const grant = db.prepare(
  "INSERT INTO shop_permissions (shop_id, calls_allowed, captured_by, captured_at, scope, channel) VALUES (?, 1, 'seed', datetime('now'), 'ai-calls', 'seed-demo')"
);
for (const id of [rahela, karim, alam, newm, karimD2]) grant.run(id);

const invRahela = Number(inv.run(rahela, "INV-219", 12500, "2026-12-05", "DISPUTED").lastInsertRowid);
const invKarim = Number(inv.run(karim, "INV-221", 30000, "2026-12-12", "OPEN").lastInsertRowid);
inv.run(alam, "INV-223", 8200, "2026-12-13", "OPEN");
const invNewm = Number(inv.run(newm, "INV-218", 15000, "2026-11-25", "SETTLED").lastInsertRowid);
inv.run(karimD2, "INV-225", 20000, "2026-12-14", "OPEN");

db.prepare("INSERT INTO disputes (invoice_id, reason) VALUES (?, ?)").run(
  invRahela,
  "2 cartons arrived damaged"
);
prom.run(invKarim, 30000, "2026-12-12", "LOCKED");
const keptPromise = Number(prom.run(invNewm, 15000, "2026-11-25", "KEPT").lastInsertRowid);
// The seeded receipt carries a real hash, like one minted by closePromise:
// SHA-256 of code|promise_id|amount|promised_date, so it verifies.
const receiptHash = createHash("sha256")
  .update(`DM-1042|${keptPromise}|15000|2026-11-25`)
  .digest("hex");
db.prepare("INSERT INTO receipts (promise_id, code, hash) VALUES (?, ?, ?)").run(
  keptPromise,
  "DM-1042",
  receiptHash
);
// The seeded payment was paid on time (due 2026-11-25, paid 2026-11-24),
// so it counts as on-time payment history in prioritisation.
db.prepare(
  "INSERT INTO payments (invoice_id, amount, source, reference, matched, paid_at) VALUES (?, ?, 'STRIPE', ?, 1, ?)"
).run(invNewm, 15000, "INV-218", "2026-11-24");

console.log(
  "Seeded: 2 distributors, 5 shops, 5 invoices, 1 dispute, 2 promises, 1 receipt (DM-1042)" +
    (SEED_DEMO_STAFF
      ? ", demo staff demo-staff-d1 (distributor 1) + demo-staff-d2 (distributor 2)."
      : ", no demo staff (DUEMATE_SEED_DEMO_STAFF is not true).")
);
