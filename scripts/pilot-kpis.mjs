// Pilot KPI report (v0.21.2). READ-ONLY: it runs SELECTs only.
//
//   DATABASE_URL=... node scripts/pilot-kpis.mjs <distributorId> <fromYYYY-MM-DD> <toYYYY-MM-DD> [--json]
//
// Computes, for one workspace and one window, the ledger-derived pilot
// measures defined in CONGRESS/rc4/validation-packet.md §3. Staff minutes
// and complaints are NOT in the database and must come from the pilot's
// own time log. Refuses to report on a disposable demo dataset, so seed
// numbers can never be presented as pilot results.
import pg from "pg";

const [distributorId, from, to] = process.argv.slice(2);
const asJson = process.argv.includes("--json");
if (!/^\d+$/.test(distributorId ?? "") || !/^\d{4}-\d{2}-\d{2}$/.test(from ?? "") || !/^\d{4}-\d{2}-\d{2}$/.test(to ?? "")) {
  console.error("Usage: node scripts/pilot-kpis.mjs <distributorId> <from YYYY-MM-DD> <to YYYY-MM-DD> [--json]");
  process.exit(2);
}
if (!process.env.DATABASE_URL) {
  console.error("DATABASE_URL is not set.");
  process.exit(2);
}
const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL, max: 1, options: "-c jit=off -c default_transaction_read_only=on" });
const one = async (sql, params) => (await pool.query(sql, params)).rows[0];
const P = [Number(distributorId), from, to];
// v0.28.0 (OPS-7): report days are Dhaka business days, like paid_at. The
// conversion is in the SQL because options in DATABASE_URL replace the
// pool's, so a session timezone set here could be lost.
const dhakaDay = (column) => `(${column} AT TIME ZONE 'Asia/Dhaka')::date BETWEEN $2::date AND $3::date`;
const W = (alias) => dhakaDay(`${alias}.created_at`);

try {
  const disposable = (await one("SELECT disposable FROM dataset_settings LIMIT 1")).disposable;
  if (disposable) {
    console.error("This is a disposable sample dataset — its numbers are fixtures, not pilot results. Refusing.");
    process.exit(3);
  }
  const inScope = await one(
    `SELECT COUNT(*)::int AS n FROM invoices
     WHERE distributor_id=$1 AND due_date < ($3::date + 1)
       AND (status <> 'SETTLED' OR due_date >= $2::date)`, P);
  const confirmed = await one(
    `SELECT COUNT(DISTINCT c.invoice_id)::int AS n FROM confirmations c JOIN invoices i ON i.id=c.invoice_id
     WHERE i.distributor_id=$1 AND ${W("c")}`, P);
  const commitments = await one(
    `SELECT COUNT(*)::int AS made,
            COUNT(*) FILTER (WHERE p.status='KEPT')::int AS kept,
            COUNT(*) FILTER (WHERE p.status='BROKEN' OR p.expired_at IS NOT NULL)::int AS broken_or_expired,
            COALESCE(SUM(p.amount),0)::bigint AS amount_promised
     FROM promises p JOIN invoices i ON i.id=p.invoice_id WHERE i.distributor_id=$1 AND ${W("p")}`, P);
  const verified = await one(
    `SELECT COUNT(*)::int AS n, COALESCE(SUM(a.amount),0)::bigint AS amount
     FROM allocated_payments a JOIN invoices i ON i.id=a.invoice_id
     WHERE i.distributor_id=$1 AND a.paid_at >= $2::date AND a.paid_at < ($3::date + 1)`, P);
  const pending = await one(
    `SELECT COUNT(*)::int AS n, COALESCE(SUM(p.amount),0)::bigint AS amount
     FROM payments p JOIN invoices i ON i.id=p.invoice_id
     WHERE i.distributor_id=$1 AND NOT p.matched AND p.source='CASH' AND ${W("p")}`, P);
  const disputes = await one(
    `SELECT COUNT(*)::int AS opened, COUNT(*) FILTER (WHERE d.status='RESOLVED')::int AS resolved
     FROM disputes d JOIN invoices i ON i.id=d.invoice_id WHERE i.distributor_id=$1 AND ${W("d")}`, P);
  const human = await one(
    `SELECT COUNT(*)::int AS n FROM escalations e JOIN invoices i ON i.id=e.invoice_id WHERE i.distributor_id=$1 AND ${W("e")}`, P);
  const refusals = await one(
    `SELECT COUNT(*)::int AS n FROM shop_permissions sp JOIN shops s ON s.id=sp.shop_id
     WHERE s.distributor_id=$1 AND ${dhakaDay("sp.withdrawn_at")}`, P);

  const rate = (a, b) => (b >= 30 ? `${((100 * a) / b).toFixed(1)}%` : `n<30 — report counts only`);
  const report = {
    workspace: Number(distributorId),
    window: { from, to },
    invoicesInScope: inScope.n,
    balancesConfirmedByRetailer: { count: confirmed.n, share: rate(confirmed.n, inScope.n) },
    commitments: { ...commitments, amount_promised: Number(commitments.amount_promised), keptShare: rate(commitments.kept, commitments.made) },
    verifiedMoney: { payments: verified.n, amount: Number(verified.amount) },
    pendingCashNotCounted: { payments: pending.n, amount: Number(pending.amount) },
    disputes,
    requestsForAPerson: human.n,
    contactPermissionsWithdrawn: refusals.n,
    notInDatabase: ["staff minutes per invoice (pilot time log)", "unwanted-contact complaints (retailer feedback)", "baseline-period figures from the previous method"],
  };
  if (asJson) console.log(JSON.stringify(report, null, 2));
  else for (const [k, v] of Object.entries(report)) console.log(`${k}: ${typeof v === "object" ? JSON.stringify(v) : v}`);
} finally {
  await pool.end();
}
