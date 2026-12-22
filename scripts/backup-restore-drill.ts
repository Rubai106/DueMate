// v0.22.0 — backup, restore and upgrade drill on DISPOSABLE databases.
//
//   node --experimental-strip-types scripts/backup-restore-drill.ts
//
// Never reads DATABASE_URL. It needs a superuser URL to a LOCAL server
// (DRILL_ADMIN_URL, default postgres://duemate:duemate@localhost:5432/postgres)
// and only creates/drops databases whose names end in "_drill".
//
// 1. UPGRADE: a database at the v0.21.3 schema (migrations 0001–0014) with
//    synthetic data is upgraded to v0.22.0 (0015–0017); every invoice's
//    face value, verified payments and collectible must be unchanged.
// 2. BACKUP: two synthetic workspaces with every kind of financial record
//    (verified cash, pending cash, approved and pending credit notes, a
//    dispute, roles, a route with an SR, a field visit, an import batch)
//    are dumped with pg_dump (custom format).
// 3. RESTORE: the dump is restored into a fresh database with pg_restore.
// 4. VERIFY: per-workspace balances, users and roles, routes, audit row
//    counts, triggers, sequences, tenant isolation and append-only guards
//    match the source; no migration is pending; a new invoice can be
//    created (sequences restored) and an audit row still cannot be deleted.
// Evidence is written to CONGRESS/production-readiness/evidence/.
import { execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createHash } from "node:crypto";
import pg from "pg";
import { runner } from "node-pg-migrate";

const ADMIN = process.env.DRILL_ADMIN_URL ?? "postgres://duemate:duemate@localhost:5432/postgres";
const admin = new URL(ADMIN);
if (!/^(localhost|127\.0\.0\.1)$/.test(admin.hostname)) throw new Error("The drill runs only against a local PostgreSQL server.");
const urlFor = (db: string) => { const u = new URL(ADMIN); u.pathname = "/" + db; return u.toString(); };
const SRC = "duemate_src_drill", RESTORED = "duemate_restored_drill", UPGRADE = "duemate_upgrade_drill";
const log: string[] = [];
const say = (m: string) => { log.push(m); console.log(m); };

async function adminQuery(sql: string) {
  const c = new pg.Client({ connectionString: ADMIN });
  await c.connect();
  try { await c.query(sql); } finally { await c.end(); }
}
async function fresh(db: string) {
  if (!db.endsWith("_drill")) throw new Error("refusing: drill databases must end in _drill");
  await adminQuery(`DROP DATABASE IF EXISTS ${db} WITH (FORCE)`);
  await adminQuery(`CREATE DATABASE ${db}`);
}
async function migrate(db: string, count?: number) {
  await runner({ databaseUrl: urlFor(db), dir: join(process.cwd(), "migrations"), direction: "up", migrationsTable: "pgmigrations", log: () => {}, ...(count ? { count } : {}) });
}
async function withClient<T>(db: string, fn: (c: pg.Client) => Promise<T>): Promise<T> {
  const c = new pg.Client({ connectionString: urlFor(db) });
  await c.connect();
  try { return await fn(c); } finally { await c.end(); }
}

// ---- 1. UPGRADE from the v0.21.3 schema ---------------------------------
async function upgradeDrill() {
  await fresh(UPGRADE);
  await migrate(UPGRADE, 14);
  const before = await withClient(UPGRADE, async (c) => {
    await c.query("UPDATE dataset_settings SET disposable = false");
    const d = (await c.query("INSERT INTO distributors(name) VALUES('Upgrade Traders') RETURNING id")).rows[0].id;
    for (let s = 1; s <= 20; s++) {
      const shop = (await c.query("INSERT INTO shops(name,distributor_id) VALUES($1,$2) RETURNING id", [`Upgrade Shop ${s}`, d])).rows[0].id;
      for (let i = 1; i <= 5; i++) {
        const amount = 1000 * ((s * 7 + i * 3) % 13 + 1);
        const inv = (await c.query("INSERT INTO invoices(shop_id,number,amount,due_date,distributor_id) VALUES($1,$2,$3,current_date - $4::int,$5) RETURNING id",
          [shop, `UP-${s}-${i}`, amount, (s * i) % 40, d])).rows[0].id;
        if (i % 2 === 0) await c.query("INSERT INTO payments(invoice_id,shop_id,amount,source,matched,environment,idempotency_key) VALUES($1,$2,$3,'CASH',true,'operational',$4)", [inv, shop, Math.floor(amount / 2), `up-${inv}`]);
        if (i === 3) await c.query("INSERT INTO payments(invoice_id,shop_id,amount,source,matched,environment,idempotency_key) VALUES($1,$2,500,'CASH',false,'operational',$3)", [inv, shop, `up-p-${inv}`]);
      }
    }
    return (await c.query("SELECT id, amount, allocated_total, collectible, pending_declarations, status FROM invoice_financial_state ORDER BY id")).rows;
  });
  await migrate(UPGRADE);
  const after = await withClient(UPGRADE, async (c) =>
    (await c.query("SELECT id, amount, allocated_total, collectible, pending_declarations, status, credited_total, pending_adjustments FROM invoice_financial_state ORDER BY id")).rows);
  const same = before.length === after.length && before.every((b, k) =>
    ["id", "amount", "allocated_total", "collectible", "pending_declarations", "status"].every((f) => String(b[f]) === String(after[k][f])) &&
    Number(after[k].credited_total) === 0 && Number(after[k].pending_adjustments) === 0);
  say(`UPGRADE 0014→latest (0018): ${before.length} invoices, balances unchanged: ${same}`);
  if (!same) throw new Error("upgrade changed balances");
  return { invoices: before.length, balancesUnchanged: same };
}

// ---- 2. SEED the source with the real application code ------------------
async function seedSource() {
  await fresh(SRC);
  await migrate(SRC);
  process.env.DATABASE_URL = urlFor(SRC);
  const db = await import("../lib/db.ts");
  await db.getPool().query("UPDATE dataset_settings SET disposable = false");
  const ws: number[] = [];
  for (const name of ["Drill Distributor A", "Drill Distributor B"]) {
    const d = (await db.getPool().query("INSERT INTO distributors(name) VALUES($1) RETURNING id", [name])).rows[0].id as number;
    ws.push(d);
    const owner = await db.createUser(`owner-${d}`, "x", "admin", d);
    const accountant = await db.createUser(`acct-${d}`, "x", "accountant", d);
    const sr = await db.createUser(`sr-${d}`, "x", "sr", d);
    await db.createUser(`staff-${d}`, "x", "staff", d);
    const route = await db.createRoute(d, `Route ${d}`, sr);
    const shops: number[] = [];
    for (let s = 1; s <= 12; s++) shops.push(await db.createShop(`Drill Shop ${d}-${s}`, "", 100000, d));
    await db.assignShopsToRoute(d, route, shops.slice(0, 6));
    let n = 0;
    for (const shop of shops) {
      for (let i = 1; i <= 4; i++) {
        n++;
        const amount = 1000 * ((n * 5 + d * 3) % 17 + 2) + (ws.length === 2 ? 250 : 0);
        const inv = await db.createInvoice(shop, `DR-${d}-${n}`, amount, new Date(Date.now() - ((n * 3) % 45) * 864e5).toISOString().slice(0, 10));
        if (n % 3 === 0) {
          const r = await db.recordCashPaymentAtomic(inv, Math.floor(amount / 3), "CASH", "drill", `drill-cash-${d}-${n}`);
          if (r.ok && n % 6 === 0) await db.confirmCashPaymentAtomic(r.paymentId, d);
        }
        if (n % 5 === 0) {
          const c = await db.createAdjustment({ distributorId: d, actor: { id: accountant, role: "accountant" }, invoiceId: inv, category: "return", description: "drill return", quantity: 2, amount: 500, reason: "drill", supportingRef: "", idempotencyKey: `drill-adj-${d}-${n}`, submit: true });
          const id = (c.body as { adjustment?: { id: number } }).adjustment?.id;
          if (id && n % 10 === 0) await db.decideAdjustment({ distributorId: d, actor: { id: owner, role: "admin" }, id, decision: "approve", note: "" });
        }
        if (n % 11 === 0) await db.getPool().query("UPDATE invoices SET status='DISPUTED' WHERE id=$1", [inv]);
      }
    }
    await db.recordFieldVisit({ distributorId: d, userId: sr, shopId: shops[0], invoiceId: null, outcome: "proposed_date", proposedAmount: 2000, proposedDate: "2026-12-30", note: "drill" });
    await db.confirmImportAtomic([{ shopName: `Drill Shop ${d}-1`, number: `IMP-${d}-1`, amount: 3000, dueDate: "2026-12-31" }] as never, d, undefined, { createdBy: owner, sourceKind: "csv", sourceName: "drill.csv" });
  }
  await db.getPool().end();
  return ws;
}

// ---- fingerprint ----------------------------------------------------------
async function fingerprint(db: string) {
  return withClient(db, async (c) => {
    const one = async (sql: string) => (await c.query(sql)).rows;
    const fp = {
      balances: await one(`SELECT s.distributor_id, count(*)::int AS invoices, sum(f.amount)::bigint AS face, sum(f.allocated_total)::bigint AS verified,
        sum(f.credited_total)::bigint AS credited, sum(f.collectible)::bigint AS collectible, sum(f.pending_declarations)::bigint AS pending_cash,
        sum(f.pending_adjustments)::bigint AS pending_credits, count(*) FILTER (WHERE f.status='DISPUTED')::int AS disputed
        FROM invoice_financial_state f JOIN shops s ON s.id = f.shop_id GROUP BY 1 ORDER BY 1`),
      invoiceRows: createHash("sha256").update(JSON.stringify(await one("SELECT id, number, amount, credited_total, balance_version, status, distributor_id FROM invoices ORDER BY id"))).digest("hex"),
      users: await one("SELECT username, role, distributor_id, active, md5(password_hash) AS pw FROM users ORDER BY username"),
      routes: await one("SELECT r.name, u.username AS sr, (SELECT count(*)::int FROM shops s WHERE s.route_id = r.id) AS shops FROM routes r LEFT JOIN users u ON u.id = r.sr_user_id ORDER BY r.name"),
      counts: (await one(`SELECT (SELECT count(*) FROM payments)::int AS payments, (SELECT count(*) FROM invoice_adjustments)::int AS adjustments,
        (SELECT count(*) FROM adjustment_events)::int AS adjustment_events, (SELECT count(*) FROM field_visits)::int AS visits,
        (SELECT count(*) FROM import_batches)::int AS batches, (SELECT count(*) FROM pgmigrations)::int AS migrations`))[0],
      triggers: Number((await one("SELECT count(*)::int AS n FROM pg_trigger WHERE NOT tgisinternal"))[0].n),
      crossTenantRows: Number((await one("SELECT count(*)::int AS n FROM invoices i JOIN shops s ON s.id = i.shop_id WHERE i.distributor_id <> s.distributor_id"))[0].n),
    };
    return fp;
  });
}

// v0.28.0: a client newer than the server writes a dump the server cannot
// restore (pg_dump 17+ sets transaction_timeout, unknown to 16); an older one
// cannot dump at all. Say so instead of failing halfway through.
async function sameMajorVersion() {
  const c = new pg.Client({ connectionString: ADMIN });
  await c.connect();
  const server = Math.floor(Number((await c.query("SHOW server_version_num")).rows[0].server_version_num) / 10000);
  await c.end();
  for (const tool of ["pg_dump", "pg_restore"]) {
    const major = Number(/(\d+)/.exec(execFileSync(tool, ["--version"]).toString())?.[1]);
    if (major !== server) throw new Error(`${tool} is version ${major} but the server is ${server}. Use client tools of the same major version.`);
  }
}

async function main() {
  const started = new Date().toISOString();
  await sameMajorVersion();
  const upgrade = await upgradeDrill();
  const ws = await seedSource();
  const source = await fingerprint(SRC);
  say(`SOURCE: ${source.balances.length} workspaces, ${source.counts.payments} payments, ${source.counts.adjustments} credit notes, ${source.triggers} triggers`);

  const dir = mkdtempSync(join(tmpdir(), "duemate-drill-"));
  const dump = join(dir, "duemate.dump");
  execFileSync("pg_dump", ["--format=custom", "--no-owner", "--no-privileges", "--file", dump, urlFor(SRC)]);
  const dumpBytes = statSync(dump).size;
  say(`BACKUP: pg_dump custom format, ${dumpBytes} bytes`);

  await fresh(RESTORED);
  execFileSync("pg_restore", ["--no-owner", "--no-privileges", "--exit-on-error", "--dbname", urlFor(RESTORED), dump]);
  say("RESTORE: pg_restore into a fresh database completed");

  const restored = await fingerprint(RESTORED);
  const checks: Record<string, boolean> = {
    balancesMatch: JSON.stringify(restored.balances) === JSON.stringify(source.balances),
    invoiceRowsMatch: restored.invoiceRows === source.invoiceRows,
    usersAndRolesMatch: JSON.stringify(restored.users) === JSON.stringify(source.users),
    routesMatch: JSON.stringify(restored.routes) === JSON.stringify(source.routes),
    auditCountsMatch: JSON.stringify(restored.counts) === JSON.stringify(source.counts),
    triggersMatch: restored.triggers === source.triggers,
    workspacesIsolated: restored.crossTenantRows === 0 && restored.balances.length === ws.length,
  };
  // No migration pending on the restored copy.
  await migrate(RESTORED);
  checks.noPendingMigrations = (await fingerprint(RESTORED)).counts.migrations === source.counts.migrations;
  // Writable after restore (sequences restored) and guards still active.
  await withClient(RESTORED, async (c) => {
    const shop = (await c.query("SELECT id FROM shops ORDER BY id LIMIT 1")).rows[0].id;
    const inv = await c.query("INSERT INTO invoices(shop_id,number,amount,due_date,distributor_id) SELECT $1,'POST-RESTORE-1',1000,current_date,distributor_id FROM shops WHERE id=$1 RETURNING id", [shop]);
    checks.writableAfterRestore = inv.rowCount === 1;
    try { await c.query("DELETE FROM adjustment_events WHERE id = (SELECT min(id) FROM adjustment_events)"); checks.appendOnlyGuardActive = false; }
    catch { checks.appendOnlyGuardActive = true; }
    try { await c.query("UPDATE invoices SET credited_total = credited_total + 1 WHERE id = (SELECT invoice_id FROM invoice_adjustments WHERE status='approved' LIMIT 1)"); checks.creditedTotalGuardActive = false; }
    catch { checks.creditedTotalGuardActive = true; }
  });
  for (const [k, v] of Object.entries(checks)) say(`VERIFY ${k}: ${v}`);
  const ok = Object.values(checks).every(Boolean);
  const evidence = { ranAt: started, postgres: execFileSync("pg_dump", ["--version"]).toString().trim(), upgrade, dumpBytes, source, restored, checks, ok, log };
  writeFileSync(join(process.cwd(), "CONGRESS/production-readiness/evidence/backup-restore-drill.json"), JSON.stringify(evidence, null, 2));
  for (const db of [SRC, RESTORED, UPGRADE]) await adminQuery(`DROP DATABASE IF EXISTS ${db} WITH (FORCE)`);
  say(ok ? "DRILL PASSED" : "DRILL FAILED");
  process.exit(ok ? 0 : 1);
}
main().catch((e) => {
  console.error(e);
  // Shown on the run page, not only in the log.
  if (process.env.GITHUB_ACTIONS) console.log(`::error title=Backup drill::${String(e?.message ?? e).replace(/\s+/g, " ").slice(0, 400)}`);
  process.exit(1);
});
