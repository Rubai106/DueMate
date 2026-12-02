// Reset the demo database to the freshly seeded fixture (v0.11.16,
// review item 9): delete the SQLite file (and its -wal/-shm sidecars)
// and re-run the seed. The seed exits at once when shops already
// exist, so deleting the file first is what makes this a real reset.
//
// Usage: DUEMATE_SEED_DEMO_STAFF=true node scripts/reset-demo.mjs
//   The flag is REQUIRED (v0.11.18 guard): without it the script
//   refuses to run, so it can never wipe a real database by mistake.
//   DATABASE_FILE may point at another database (it defaults to
//   data/duemate.db, the same default the app and the seed use).
//   On Render the file lives on the persistent disk
//   (/app/data/duemate.db) — run this from a Render shell, not from
//   your laptop, or it resets the local file instead.
//   This deletes ALL data in that database — demo shops, invoices,
//   promises, calls, users — and replaces it with the seeded demo
//   fixture. Back it up first (DEPLOY.md, "Back up and restore the
//   database") if anything in it matters.
//   The seed creates the first admin only when DUEMATE_ADMIN_PASSWORD
//   is set in the environment (or .env); without it, no admin exists
//   after the reset and /login says so — same as a first deploy.
import { rmSync, existsSync } from "node:fs";
import { execFileSync } from "node:child_process";
import path from "node:path";

// Guard (v0.11.18, review P1): this script deletes the ENTIRE
// database file. It only runs when the operator explicitly confirms
// the target is a disposable demo database by setting
// DUEMATE_SEED_DEMO_STAFF=true in the environment — the same flag the
// seed uses for demo staff. Without it, refuse and exit 1 BEFORE
// deleting anything, so a mistyped DATABASE_FILE (or a run against a
// real database) can never wipe real records. Usage:
//   DUEMATE_SEED_DEMO_STAFF=true node scripts/reset-demo.mjs
if (String(process.env.DUEMATE_SEED_DEMO_STAFF ?? "").trim().toLowerCase() !== "true") {
  console.error(
    "Refusing to reset: this deletes the entire database. " +
      "Set DUEMATE_SEED_DEMO_STAFF=true to confirm the target is a disposable demo database, then run again."
  );
  process.exit(1);
}

const dbFile = process.env.DATABASE_FILE ?? path.join(process.cwd(), "data", "duemate.db");

for (const suffix of ["", "-wal", "-shm"]) {
  rmSync(dbFile + suffix, { force: true });
}
console.log(`Deleted ${dbFile} (and any -wal/-shm sidecars). Re-seeding…`);
// This reset is for a demo database by definition, so the seed runs with
// DUEMATE_SEED_DEMO_STAFF=true: the freshly seeded fixture keeps its demo
// staff accounts (demo-staff-d1 / demo-staff-d2). Without the flag the
// seed creates no demo staff (v0.11.17).
execFileSync(process.execPath, ["prisma/seed.mjs"], {
  stdio: "inherit",
  env: { ...process.env, DUEMATE_SEED_DEMO_STAFF: "true" },
});
console.log(
  existsSync(dbFile)
    ? `Reset done — ${dbFile} is the freshly seeded demo database.`
    : "Seed finished, but the database file is not where expected — check DATABASE_FILE."
);
