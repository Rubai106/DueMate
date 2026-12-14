// Idempotent CLI for external scheduler (optional; app also captures
// opportunistically). Run: node --experimental-strip-types scripts/capture-snapshots.mjs
import { captureSnapshot } from "../lib/intelligence-db.ts";
import { getPool, closeDb } from "../lib/db.ts";
const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Dhaka" }).format(new Date());
const { rows } = await getPool().query("SELECT id FROM distributors WHERE status <> 'suspended'");
for (const r of rows) { await captureSnapshot(r.id, today, "cli"); console.log("snapshot", r.id, today); }
await closeDb();
