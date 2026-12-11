import { loadEnvFile } from "../lib/load-env.mjs";
import pg from "pg";
loadEnvFile();
if (process.env.DUEMATE_SEED_DEMO_STAFF !== "true" || process.env.DUEMATE_DEMO_DATASET !== "true") throw Error("Refusing to reset: demo reset requires DUEMATE_SEED_DEMO_STAFF=true and DUEMATE_DEMO_DATASET=true");
const url = new URL(process.env.DATABASE_URL);
if (!["localhost","127.0.0.1","[::1]"].includes(url.hostname) || !/_demo$/.test(url.pathname)) throw Error("Only a dedicated local _demo database can be reset");
const client = new pg.Client({connectionString:url.href});
await client.connect();
try {
  const safe = await client.query("SELECT disposable AND current_database() ~ '_demo$' AND current_user=(SELECT pg_get_userbyid(datdba) FROM pg_database WHERE datname=current_database()) AS ok FROM dataset_settings");
  if (!safe.rows[0]?.ok) throw Error("This database is not an owned disposable fixture");
} finally { await client.end(); }
process.env.DUEMATE_RESET_FIXTURE = "true";
await import("../prisma/seed.mjs");
