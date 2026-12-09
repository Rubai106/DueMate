// Reset the demo database to the freshly seeded fixture (v0.11.16,
// review item 9; v0.18.0: Postgres — the old version deleted the
// SQLite file and its -wal/-shm sidecars; now the reset drops the
// whole public schema and re-runs the seed, which migrates first and
// then inserts the fixture. The seed exits at once when shops already
// exist, so dropping the schema first is what makes this a real reset.
//
// Usage: DUEMATE_SEED_DEMO_STAFF=true node scripts/reset-demo.mjs
//   The flag is REQUIRED (v0.11.18 guard): without it the script
//   refuses to run, so it can never wipe a real database by mistake.
//   DATABASE_URL must be set (the same connection string the app and
//   the seed use). On Render, run this from the service's Shell tab,
//   not from your laptop, or it resets the database your local
//   DATABASE_URL points at instead.
//   This deletes ALL data in that database — demo shops, invoices,
//   promises, calls, users — and replaces it with the seeded demo
//   fixture. Back it up first (DEPLOY.md, "Back up and restore the
//   database") if anything in it matters.
//   The seed creates the first admin only when DUEMATE_ADMIN_PASSWORD
//   is set in the environment (or .env); without it, no admin exists
//   after the reset and /login says so — same as a first deploy.
import { execFileSync } from "node:child_process";
import pg from "pg";

// Guard (v0.11.18, review P1): this script deletes the ENTIRE
// database. It only runs when the operator explicitly confirms
// the target is a disposable demo database by setting
// DUEMATE_SEED_DEMO_STAFF=true in the environment — the same flag the
// seed uses for demo staff. Without it, refuse and exit 1 BEFORE
// deleting anything, so a mistyped DATABASE_URL (or a run against a
// real database) can never wipe real records. Usage:
//   DUEMATE_SEED_DEMO_STAFF=true node scripts/reset-demo.mjs
if (String(process.env.DUEMATE_SEED_DEMO_STAFF ?? "").trim().toLowerCase() !== "true") {
  console.error(
    "Refusing to reset: this deletes the entire database. " +
      "Set DUEMATE_SEED_DEMO_STAFF=true to confirm the target is a disposable demo database, then run again."
  );
  process.exit(1);
}

const databaseUrl = process.env.DATABASE_URL ?? "";
if (!databaseUrl) {
  console.error(
    "Refusing to reset: DATABASE_URL is not set — the reset needs the Postgres connection string."
  );
  process.exit(1);
}

const client = new pg.Client({ connectionString: databaseUrl });
await client.connect();
try {
  // Drop every table, type and migration record in one move; the
  // seed re-creates them all (migrations first, then the fixture).
  await client.query("DROP SCHEMA public CASCADE");
  await client.query("CREATE SCHEMA public");
} finally {
  await client.end();
}
console.log("Dropped the public schema. Re-seeding…");
// This reset is for a demo database by definition, so the seed runs with
// DUEMATE_SEED_DEMO_STAFF=true: the freshly seeded fixture keeps its demo
// staff accounts (demo-staff-d1 / demo-staff-d2). Without the flag the
// seed creates no demo staff (v0.11.17).
execFileSync(process.execPath, ["prisma/seed.mjs"], {
  stdio: "inherit",
  env: { ...process.env, DUEMATE_SEED_DEMO_STAFF: "true" },
});
console.log("Reset done — the database is the freshly seeded demo database.");
