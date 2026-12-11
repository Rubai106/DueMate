import pg from "pg";
import { runMigrations } from "./migrate.mjs";
import { bootstrapAdmin } from "../lib/admin-bootstrap.mjs";

await runMigrations();
const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
try { await bootstrapAdmin(pool, process.env); } finally { await pool.end(); }
