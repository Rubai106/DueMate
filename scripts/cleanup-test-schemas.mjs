// Test-schema cleanup (v0.19.0, item F13).
//
// Every test file gets its own schema on the shared Postgres database
// (tests/pg-test-setup.mjs: `test_<slug>`), and a crashed or killed run
// can leave those schemas behind. This script lists them and, only
// when asked, drops them — so the shared database does not slowly fill
// with dead test schemas.
//
// Safety rules (these are the point of the script — do not weaken them):
//   - It ONLY touches schemas whose name matches `test_[a-z0-9_]+`.
//     The `public` schema — the seeded demo data (5 shops, 5 invoices,
//     2 promises, receipt DM-1042) — is never a candidate: the name
//     check rejects it before any SQL runs, and the drop path asserts
//     it again. Nothing in this script can drop `public`, `pg_*`, or
//     `information_schema`.
//   - LIST-ONLY BY DEFAULT. Running it with no flags (or `--list`)
//     only prints the leftover schemas and exits 0. Dropping needs the
//     explicit `--drop` flag.
//   - DATABASE_URL is required; the script never falls back to any
//     other database.
//
// Usage:
//   DATABASE_URL=<redacted> node scripts/cleanup-test-schemas.mjs [--list]
//   DATABASE_URL=<redacted> node scripts/cleanup-test-schemas.mjs --drop
//
// Run this AFTER the full test suite, never during it — the suite
// creates new test schemas as it runs, so a mid-suite drop would
// delete schemas a running test file still needs. The demo-accounts
// reset script (scripts/reset-demo.mjs) is the only thing that touches
// the public schema, and it stays skipped on the shared database.
import pg from "pg";

const TEST_SCHEMA_RE = /^test_[a-z0-9_]{1,50}$/;

function usage() {
  console.log(
    "Usage: DATABASE_URL=<redacted> node scripts/cleanup-test-schemas.mjs [--list | --drop]\n" +
      "  --list  (default) list leftover test_* schemas, drop nothing.\n" +
      "  --drop  drop every listed test_* schema. Never touches the public schema.",
  );
}

const args = process.argv.slice(2);
if (args.includes("--help") || args.includes("-h")) {
  usage();
  process.exit(0);
}
const drop = args.includes("--drop");
const unknown = args.filter((a) => a !== "--list" && a !== "--drop");
if (unknown.length > 0) {
  console.error(`Unknown argument(s): ${unknown.join(" ")}`);
  usage();
  process.exit(1);
}

const databaseUrl = process.env.DATABASE_URL ?? "";
if (!databaseUrl) {
  console.error("DATABASE_URL is not set — refusing to run without an explicit target database.");
  process.exit(1);
}

/** The leftover per-file test schemas, validated before they are ever used in SQL. */
async function listTestSchemas(client) {
  const res = await client.query(
    "SELECT schema_name FROM information_schema.schemata WHERE schema_name LIKE 'test\\_%' ESCAPE '\\' ORDER BY 1",
  );
  const names = res.rows.map((r) => r.schema_name);
  for (const name of names) {
    // Defence in depth: the LIKE above should only ever return
    // test_* names, but a name is only ever interpolated into a DROP
    // after it passes this strict shape check. Anything else aborts
    // the whole run instead of being skipped silently.
    if (!TEST_SCHEMA_RE.test(name)) {
      throw new Error(`Refusing to handle unexpected schema name: ${JSON.stringify(name)}`);
    }
    if (name === "public") throw new Error("Refusing to touch the public schema.");
  }
  return names;
}

const client = new pg.Client({ connectionString: databaseUrl });
await client.connect();
try {
  const schemas = await listTestSchemas(client);
  if (schemas.length === 0) {
    console.log("No leftover test_* schemas found — nothing to do.");
    process.exit(0);
  }
  console.log(`Found ${schemas.length} leftover test schema(s):`);
  for (const name of schemas) console.log(`  ${name}`);
  if (!drop) {
    console.log("List-only mode: dropped nothing. Re-run with --drop to remove them.");
    process.exit(0);
  }
  for (const name of schemas) {
    if (!TEST_SCHEMA_RE.test(name) || name === "public") {
      throw new Error(`Refusing to drop unexpected schema name: ${JSON.stringify(name)}`);
    }
    await client.query(`DROP SCHEMA IF EXISTS "${name}" CASCADE`);
    console.log(`Dropped ${name}`);
  }
  console.log(`Dropped ${schemas.length} test schema(s). The public schema was not touched.`);
} finally {
  await client.end();
}
