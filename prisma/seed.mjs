// Seed the demo dataset (labelled as demo data in the UI).
// Run: npm run seed
import { DatabaseSync } from "node:sqlite";
import { readFileSync, mkdirSync } from "node:fs";
import { createHash, randomBytes, scryptSync } from "node:crypto";
import path from "node:path";

const DB_PATH = path.join(process.cwd(), "data", "duemate.db");
mkdirSync(path.dirname(DB_PATH), { recursive: true });
const db = new DatabaseSync(DB_PATH);
db.exec("PRAGMA foreign_keys = ON;");
db.exec(readFileSync(path.join(process.cwd(), "lib", "schema.sql"), "utf8"));

// Default admin account (v0.10.0): username `admin`, password `changeme`.
// This is a documented default that MUST be changed on first sign-in —
// password_changed_at stays NULL so the app forces a change before any
// staff route answers. Same scrypt format as lib/auth.ts hashPassword
// (saltHex:hashHex). Idempotent: only created when no `admin` user
// exists, and never resets an existing password. Runs before the
// already-seeded early exit below, so older databases get the admin too.
const adminExists = db.prepare("SELECT id FROM users WHERE username = ?").get("admin");
if (!adminExists) {
  const salt = randomBytes(16);
  const hash = scryptSync("changeme", salt, 64).toString("hex");
  db.prepare(
    "INSERT INTO users (username, password_hash, role, password_changed_at) VALUES (?, ?, 'admin', NULL)"
  ).run("admin", `${salt.toString("hex")}:${hash}`);
  console.log("Created default admin account (admin / changeme — change the password on first sign-in).");
}

const existing = db.prepare("SELECT COUNT(*) AS n FROM shops").get();
if (existing.n > 0) {
  console.log("Already seeded — delete data/duemate.db to reseed.");
  process.exit(0);
}

const shop = db.prepare(
  "INSERT INTO shops (name, phone, weekly_cap, distributor_id) VALUES (?, ?, ?, ?)"
);
const inv = db.prepare(
  "INSERT INTO invoices (shop_id, number, amount, due_date, status) VALUES (?, ?, ?, ?, ?)"
);
const prom = db.prepare(
  "INSERT INTO promises (invoice_id, amount, promised_date, status) VALUES (?, ?, ?, ?)"
);

db.prepare("INSERT INTO distributors (id, name) VALUES (1, ?)").run("DueMate demo distributor");
db.prepare("INSERT INTO distributors (id, name) VALUES (2, ?)").run("Demo Distributor 2");

const rahela = Number(shop.run("Rahela Store", "01710000001", 50000, 1).lastInsertRowid);
const karim = Number(shop.run("Karim Traders", "01710000002", 50000, 1).lastInsertRowid);
const alam = Number(shop.run("Alam Store", "01710000003", 40000, 1).lastInsertRowid);
const newm = Number(shop.run("New Market Store", "01710000004", 60000, 1).lastInsertRowid);
// Cross-distributor retailer: the SAME shop phone as Karim Traders, but
// under Demo Distributor 2 — so Karim's weekly Promise Lock cap is shared
// across both distributors (the ৳30,000 LOCKED promise on INV-221 already
// counts against this shop's room too).
const karimD2 = Number(shop.run("Karim Traders (Distributor 2)", "01710000002", 50000, 2).lastInsertRowid);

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

console.log("Seeded: 2 distributors, 5 shops, 5 invoices, 1 dispute, 2 promises, 1 receipt (DM-1042).");
