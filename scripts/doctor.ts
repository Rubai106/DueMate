// v0.25.0 — `npm run doctor`: check this installation's configuration in one
// command. Reads .env if present, validates every setting (names only, never
// values), connects to the database, and checks for unapplied migrations.
// Makes no network call other than to DATABASE_URL. Exit code 1 when a
// required item needs attention.
//
//   npm run doctor
import pg from "pg";
import { integrationStatus, STATE_LABEL } from "../lib/integrations.ts";
import { validateEnvironment } from "../lib/env-check.ts";

const { errors, warnings } = validateEnvironment(process.env);
let pool: pg.Pool | null = null;
if ((process.env.DATABASE_URL ?? "").trim()) {
  try { pool = new pg.Pool({ connectionString: process.env.DATABASE_URL, max: 1, connectionTimeoutMillis: 5000 }); } catch { pool = null; }
}
const query = pool ? (sql: string, params?: unknown[]) => pool!.query(sql, params as unknown[]) : null;
const items = await integrationStatus(query as never, process.env, null);
await pool?.end().catch(() => {});

const pad = (s: string, n: number) => (s + " ".repeat(n)).slice(0, n);
console.log("\nDueMate doctor — configuration check (values are never printed)\n");
console.log("Required");
for (const i of items.filter((x) => x.required)) console.log(`  ${pad(STATE_LABEL[i.state], 22)} ${pad(i.name, 30)} ${i.detail}${i.fix ? `\n  ${" ".repeat(22)} → ${i.fix}` : ""}`);
console.log("\nOptional");
for (const i of items.filter((x) => !x.required)) console.log(`  ${pad(STATE_LABEL[i.state], 22)} ${pad(i.name, 30)} ${i.detail}${i.fix ? `\n  ${" ".repeat(22)} → ${i.fix}` : ""}`);
if (errors.length || warnings.length) {
  console.log("\nSettings");
  for (const e of errors) console.log(`  ERROR    ${e}`);
  for (const w of warnings) console.log(`  warning  ${w}`);
}
const bad = items.some((i) => i.required && i.state !== "ok") || errors.length > 0;
console.log(bad ? "\nResult: needs attention — fix the items marked above, then run `npm run doctor` again.\n" : "\nResult: ready.\n");
process.exit(bad ? 1 : 0);
