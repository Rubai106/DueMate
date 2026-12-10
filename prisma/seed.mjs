// Seed the demo dataset (labelled as demo data in the UI).
// Run: npm run seed
//
// v0.18.0: Postgres. The seed runs the migrations first (so the
// schema exists), then inserts the demo rows through a pg Pool.
// DATABASE_URL is required — there is no SQLite fallback. Never
// put DATABASE_URL in a file in this repo; it comes from the
// environment (or .env via loadEnvFile, dev only).
import { createHash, randomBytes, scryptSync } from "node:crypto";
import pg from "pg";
import { runMigrations } from "../scripts/migrate.mjs";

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

const DATABASE_URL = process.env.DATABASE_URL ?? "";
if (!DATABASE_URL) {
  throw new Error(
    "DATABASE_URL is not set — the seed needs the Postgres connection string (see .env.example). " +
      "This app no longer falls back to SQLite."
  );
}

await runMigrations({ databaseUrl: DATABASE_URL });

const pool = new pg.Pool({ connectionString: DATABASE_URL });
const q = (sql, params = []) => pool.query(sql, params);

try {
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
  const { bootstrapAdmin } = await import("../lib/admin-bootstrap.mjs");
  await bootstrapAdmin(pool, process.env);

  const existing = await q("SELECT COUNT(*) AS n FROM shops");
  if (Number(existing.rows[0].n) > 0) {
    console.log("Already seeded — drop the database to reseed.");
    process.exit(0);
  }

  // v0.11.17, per-distributor auto-call settings: one row per
  // distributor. Migration 0002 already creates the distributor 1
  // row; this re-asserts both rows. Idempotent: the seed only runs
  // on a fresh database, but ON CONFLICT DO NOTHING keeps it safe
  // to re-run.
  await q(
    "INSERT INTO auto_call_settings (distributor_id) VALUES (1) ON CONFLICT (distributor_id) DO NOTHING"
  );
  await q(
    "INSERT INTO auto_call_settings (distributor_id) VALUES (2) ON CONFLICT (distributor_id) DO NOTHING"
  );

  const insertShop = async (name, phone, cap, distributorId) =>
    Number(
      (
        await q(
          "INSERT INTO shops (name, phone, weekly_cap, distributor_id) VALUES ($1, $2, $3, $4) RETURNING id",
          [name, phone, cap, distributorId]
        )
      ).rows[0].id
    );
  const insertInvoice = async (shopId, number, amount, dueDate, status) =>
    Number(
      (
        await q(
          "INSERT INTO invoices (shop_id, number, amount, due_date, status) VALUES ($1, $2, $3, $4, $5) RETURNING id",
          [shopId, number, amount, dueDate, status]
        )
      ).rows[0].id
    );
  const insertPromise = async (invoiceId, amount, promisedDate, status) =>
    Number(
      (
        await q(
          "INSERT INTO promises (invoice_id, amount, promised_date, status) VALUES ($1, $2, $3, $4) RETURNING id",
          [invoiceId, amount, promisedDate, status]
        )
      ).rows[0].id
    );

  await q(
    "INSERT INTO distributors (id, name) OVERRIDING SYSTEM VALUE VALUES (1, $1) ON CONFLICT (id) DO NOTHING",
    ["DueMate demo distributor"]
  );
  await q(
    "INSERT INTO distributors (id, name) OVERRIDING SYSTEM VALUE VALUES (2, $1) ON CONFLICT (id) DO NOTHING",
    ["Demo Distributor 2"]
  );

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
    for (const [username, password, distributorId] of [
      ["demo-staff-d1", "demo-d1-staff", 1],
      ["demo-staff-d2", "demo-d2-staff", 2],
    ]) {
      await q(
        "INSERT INTO users (username, password_hash, role, distributor_id, password_changed_at) VALUES ($1, $2, 'staff', $3, now())",
        [username, demoStaffHash(password), distributorId]
      );
    }
  }

  const rahela = await insertShop("Rahela Store", "01710000001", 50000, 1);
  const karim = await insertShop("Karim Traders", "01710000002", 50000, 1);
  const alam = await insertShop("Alam Store", "01710000003", 40000, 1);
  const newm = await insertShop("New Market Store", "01710000004", 60000, 1);
  // Cross-distributor retailer: the SAME shop phone as Karim Traders, but
  // under Demo Distributor 2 — so Karim's weekly Promise Lock cap is shared
  // across both distributors (the ৳30,000 LOCKED promise on INV-221 already
  // counts against this shop's room too).
  const karimD2 = await insertShop("Karim Traders (Distributor 2)", "01710000002", 50000, 2);

  // Default-deny (v0.11.0, Phase 2 item 2d): calls need an explicit
  // permission record, so the seed grants one for every demo shop —
  // captured_by 'seed', channel 'seed-demo', scope 'ai-calls' — or the
  // demo call buttons would all answer 403. DEMO FIXTURE ONLY: these rows
  // are seed-written grants, NOT retailer consent — no retailer was asked.
  // A staff-set toggle must never be described as verified retailer
  // consent (v0.11.16, review P1 item 5); only a record whose channel
  // shows the retailer themself granted it counts as that. Real shops get
  // no record until staff grant it.
  // v0.19.0, item A1 (strict consent): the demo grant is RECORDED —
  // consent_version 'demo-1' + granted_at — so the demo/pitch flow
  // still works under the strict gate, which requires a recorded
  // grant. The label still says "Demo seed — a fixture, not consent".
  for (const id of [rahela, karim, alam, newm, karimD2]) {
    await q(
      "INSERT INTO shop_permissions (shop_id, calls_allowed, captured_by, captured_at, scope, channel, consent_version, consent_granted_at) VALUES ($1, true, 'seed', now(), 'ai-calls', 'seed-demo', 'demo-1', now())",
      [id]
    );
  }

  const invRahela = await insertInvoice(rahela, "INV-219", 12500, "2026-12-05", "DISPUTED");
  const invKarim = await insertInvoice(karim, "INV-221", 30000, "2026-12-12", "OPEN");
  await insertInvoice(alam, "INV-223", 8200, "2026-12-13", "OPEN");
  const invNewm = await insertInvoice(newm, "INV-218", 15000, "2026-11-25", "SETTLED");
  await insertInvoice(karimD2, "INV-225", 20000, "2026-12-14", "OPEN");

  await q("INSERT INTO disputes (invoice_id, reason) VALUES ($1, $2)", [
    invRahela,
    "2 cartons arrived damaged",
  ]);
  await insertPromise(invKarim, 30000, "2026-12-12", "LOCKED");
  const keptPromise = await insertPromise(invNewm, 15000, "2026-11-25", "KEPT");
  // The seeded receipt carries a real hash, like one minted by closePromise:
  // SHA-256 of code|promise_id|amount|promised_date, so it verifies.
  // The hash is computed from the promise id the database just returned,
  // so it stays correct whatever the sequence says.
  const receiptHash = createHash("sha256")
    .update(`DM-1042|${keptPromise}|15000|2026-11-25`)
    .digest("hex");
  await q("INSERT INTO receipts (promise_id, code, hash) VALUES ($1, $2, $3)", [
    keptPromise,
    "DM-1042",
    receiptHash,
  ]);
  // The seeded payment was paid on time (due 2026-11-25, paid 2026-11-24),
  // so it counts as on-time payment history in prioritisation.
  await q(
    "INSERT INTO payments (invoice_id, amount, source, reference, matched, paid_at) VALUES ($1, $2, 'STRIPE', $3, true, $4)",
    [invNewm, 15000, "INV-218", "2026-11-24"]
  );

  console.log(
    "Seeded: 2 distributors, 5 shops, 5 invoices, 1 dispute, 2 promises, 1 receipt (DM-1042)" +
      (SEED_DEMO_STAFF
        ? ", demo staff demo-staff-d1 (distributor 1) + demo-staff-d2 (distributor 2)."
        : ", no demo staff (DUEMATE_SEED_DEMO_STAFF is not true).")
  );
} finally {
  await pool.end();
}
