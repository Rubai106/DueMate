export {};
// v0.22.0 — query profile over the synthetic persona/scale workspaces.
//   DATABASE_URL=…_demo node --experimental-strip-types scripts/profile-0220.ts
// Prints the median of 3 runs (after one warm-up) per function per workspace.
const url = process.env.DATABASE_URL ?? "";
if (!/_demo$/.test(new URL(url).pathname)) throw new Error("refusing: the database name must end in _demo");
const db = await import("../lib/db.ts");
const pool = db.getPool();
const ws = (await pool.query("SELECT d.id, d.name, (SELECT count(*)::int FROM shops s WHERE s.distributor_id=d.id) shops, (SELECT count(*)::int FROM invoices i WHERE i.distributor_id=d.id) invoices FROM distributors d WHERE d.name LIKE '%(synthetic)' ORDER BY 3")).rows;
const asOf = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Dhaka" }).format(new Date());
async function time(fn: () => Promise<unknown>) {
  await fn();
  const t: number[] = [];
  for (let i = 0; i < 3; i++) { const s = performance.now(); await fn(); t.push(performance.now() - s); }
  return Math.round(t.sort((a, b) => a - b)[1]);
}
const out: Record<string, unknown>[] = [];
for (const w of ws) {
  const sr = (await pool.query("SELECT id FROM users WHERE distributor_id=$1 AND role='sr' ORDER BY id LIMIT 1", [w.id])).rows[0]?.id;
  const row: Record<string, unknown> = { workspace: w.name, shops: w.shops, invoices: w.invoices };
  row.sidebarCounts = await time(() => db.sidebarCounts(w.id));
  row.ageingReport = await time(() => db.ageingReport(w.id, { asOf }));
  row.ageingInvoicesPage = await time(() => db.ageingInvoices(w.id, { asOf }, "overdue", 50, 0));
  row.ageingByAmountLastPage = await time(() => db.ageingInvoices(w.id, { asOf }, "amount", 50, Math.max(0, w.invoices - 100)));
  row.routeSummaries = await time(() => db.routeSummaries(w.id, asOf));
  row.exportLedgerRows = await time(() => db.exportLedgerRows(w.id, asOf));
  row.lookupInvoices = await time(() => db.lookupInvoices(w.id, "synthetic shop 01"));
  row.pendingChecks = await time(() => db.pendingChecks(w.id));
  row.listAdjustments = await time(() => db.listAdjustments(w.id, { limit: 300 }));
  row.listInvoicesFull = await time(() => db.listInvoices(w.id));
  if (sr) row.srTasks = await time(async () => { const ids = await db.srShopIds(w.id, sr); return db.ageingInvoices(w.id, { asOf, shopIds: ids }, "overdue", 300, 0); });
  out.push(row);
  console.log(JSON.stringify(row));
}
await pool.end();
