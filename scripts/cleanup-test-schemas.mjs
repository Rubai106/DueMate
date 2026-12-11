// A crashed test run may need review. Ownership proofs for automatic cleanup are process-local.
import pg from "pg";
import { testDatabaseUrl } from "../tests/pg-isolated-schema.mjs";
if (process.argv.slice(2).some(arg => arg !== "--list")) throw Error("Use a new disposable test database for recovery. This command only inventories schemas.");
const client = new pg.Client({connectionString:testDatabaseUrl()});
await client.connect();
try {
  const rows = await client.query("SELECT nspname FROM pg_namespace WHERE current_database()='duemate_test' AND nspowner=current_user::regrole AND obj_description(oid,'pg_namespace')='duemate-test-run' ORDER BY nspname");
  console.table(rows.rows);
} finally { await client.end(); }
