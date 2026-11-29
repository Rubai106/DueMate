// Seed the demo dataset (labelled as demo data in the UI).
// Run: npm run seed
import { DatabaseSync } from "node:sqlite";
import { readFileSync, mkdirSync } from "node:fs";
import { createHash } from "node:crypto";
import path from "node:path";

const DB_PATH = path.join(process.cwd(), "data", "duemate.db");
mkdirSync(path.dirname(DB_PATH), { recursive: true });
const db = new DatabaseSync(DB_PATH);
db.exec("PRAGMA foreign_keys = ON;");
db.exec(readFileSync(path.join(process.cwd(), "lib", "schema.sql"), "utf8"));

const existing = db.prepare("SELECT COUNT(*) AS n FROM shops").get();
if (existing.n > 0) {
  console.log("Already seeded — delete data/duemate.db to reseed.");
  process.exit(0);
}

const shop = db.prepare(
  "INSERT INTO shops (name, phone, weekly_cap) VALUES (?, ?, ?)"
);
const inv = db.prepare(
  "INSERT INTO invoices (shop_id, number, amount, due_date, status) VALUES (?, ?, ?, ?, ?)"
);
const prom = db.prepare(
  "INSERT INTO promises (invoice_id, amount, promised_date, status) VALUES (?, ?, ?, ?)"
);

const rahela = Number(shop.run("Rahela Store", "01710000001", 50000).lastInsertRowid);
const karim = Number(shop.run("Karim Traders", "01710000002", 50000).lastInsertRowid);
const alam = Number(shop.run("Alam Store", "01710000003", 40000).lastInsertRowid);
const newm = Number(shop.run("New Market Store", "01710000004", 60000).lastInsertRowid);

const invRahela = Number(inv.run(rahela, "INV-219", 12500, "2026-12-05", "DISPUTED").lastInsertRowid);
const invKarim = Number(inv.run(karim, "INV-221", 30000, "2026-12-12", "OPEN").lastInsertRowid);
inv.run(alam, "INV-223", 8200, "2026-12-13", "OPEN");
const invNewm = Number(inv.run(newm, "INV-218", 15000, "2026-11-25", "SETTLED").lastInsertRowid);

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

console.log("Seeded: 4 shops, 4 invoices, 1 dispute, 2 promises, 1 receipt (DM-1042).");
