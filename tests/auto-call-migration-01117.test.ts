import { test, after } from "node:test";
import assert from "node:assert/strict";
import { register } from "node:module";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { removeTestDir } from "./test-helpers.ts";

register("./auth-hooks.mjs", import.meta.url);

// The DB path is read when lib/db.ts is first imported, so the old-shape
// database must be built and DATABASE_FILE set BEFORE the import below.
const dir = mkdtempSync(path.join(tmpdir(), "duemate-autocall-migration-"));
const dbPath = path.join(dir, "old.db");

// An old-shape database: the pre-v0.11.17 auto_call_settings table
// (one global row, CHECK (id = 1), no distributor_id) holding a
// distinctive global row, so the migration has values to copy.
const setup = new DatabaseSync(dbPath);
setup.exec(
  "CREATE TABLE auto_call_settings (" +
    "id INTEGER PRIMARY KEY CHECK (id = 1), " +
    "enabled INTEGER NOT NULL DEFAULT 0, " +
    "window_start TEXT NOT NULL DEFAULT '10:00', " +
    "window_end TEXT NOT NULL DEFAULT '18:00', " +
    "days_overdue INTEGER NOT NULL DEFAULT 1, " +
    "max_per_day INTEGER NOT NULL DEFAULT 1, " +
    "updated_at TEXT NOT NULL DEFAULT (datetime('now')))"
);
setup.exec(
  "INSERT INTO auto_call_settings (id, enabled, window_start, window_end, days_overdue, max_per_day) " +
    "VALUES (1, 1, '09:00', '17:00', 2, 3)"
);
setup.close();

process.env.DATABASE_FILE = dbPath;

const db = await import("../lib/db.ts");

after(() => removeTestDir(dir, db));

test("Migration: an old global auto-call row is copied to distributor 2 (v0.11.17)", () => {
  const d1 = db.getAutoCallSettings(1);
  const d2 = db.getAutoCallSettings(2);
  assert.deepEqual(d1, { enabled: true, windowStart: "09:00", windowEnd: "17:00", daysOverdue: 2, maxPerDay: 3 });
  assert.deepEqual(d2, { enabled: true, windowStart: "09:00", windowEnd: "17:00", daysOverdue: 2, maxPerDay: 3 });
  // The rebuilt table is keyed by distributor_id, one row per distributor.
  const cols = db.getDb().prepare("PRAGMA table_info(auto_call_settings)").all() as unknown as { name: string }[];
  assert.ok(cols.some((c) => c.name === "distributor_id"));
  const rows = db.getDb().prepare("SELECT distributor_id FROM auto_call_settings ORDER BY distributor_id").all() as unknown as {
    distributor_id: number;
  }[];
  assert.deepEqual(
    rows.map((r) => r.distributor_id),
    [1, 2]
  );
  // Saving one distributor leaves the other alone.
  db.saveAutoCallSettings({ windowStart: "10:00" }, 1);
  assert.equal(db.getAutoCallSettings(1).windowStart, "10:00");
  assert.equal(db.getAutoCallSettings(2).windowStart, "09:00");
});
