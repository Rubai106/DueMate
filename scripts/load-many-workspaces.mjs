// Load check with many businesses at once, all signed in and all with data.
//
//   DUEMATE_LOAD_TEST_DISPOSABLE=true DATABASE_URL=postgres://…/x_demo \
//   BASE=http://127.0.0.1:3450 node scripts/load-many-workspaces.mjs [out.json]
//
// Makes 50 businesses of 200 shops and 1,000 bills each, and one of 2,500
// shops and 10,000 bills (60,000 bills in all). Then 1, 10, 25 and 50 owners,
// each from a different business, open real pages and report cash.
//
// Anything but the expected answer counts as an error. Every page is searched
// for another business's shop names. At the end every accepted cash report
// must be in the database once, and no balance may have moved.
//
// It writes: local database ending in _demo and a loopback address only. The
// numbers describe one computer that runs the database, the app and this
// script together. They say nothing about the free live site.
import { randomBytes, randomUUID, scryptSync } from "node:crypto";
import { writeFileSync } from "node:fs";
import os from "node:os";
import pg from "pg";

const base = process.env.BASE ?? "http://127.0.0.1:3450", url = new URL(process.env.DATABASE_URL ?? "postgres://none/none");
const local = (h) => ["127.0.0.1", "localhost"].includes(h);
if (process.env.DUEMATE_LOAD_TEST_DISPOSABLE !== "true" || !local(url.hostname) || !/_demo$/.test(url.pathname) || !local(new URL(base).hostname)) {
  console.error("Refusing: needs DUEMATE_LOAD_TEST_DISPOSABLE=true, a local database ending in _demo and a loopback BASE."); process.exit(2);
}
const SMALL = 50, SECONDS = Number(process.env.LEVEL_SECONDS ?? 12), LEVELS = [1, 10, 25, 50];
const db = new pg.Client({ connectionString: url.href }); await db.connect();
const q = async (s, a = []) => (await db.query(s, a)).rows;

// --- Data ---------------------------------------------------------------
const run = randomUUID().slice(0, 6), password = randomBytes(12).toString("hex"), salt = randomBytes(16);
const hash = `${salt.toString("hex")}:${scryptSync(password, salt, 64).toString("hex")}`;
const t0 = Date.now(), sites = [];
for (let w = 0; w <= SMALL; w++) {
  const [shops, bills] = w === SMALL ? [2500, 10000] : [200, 1000];
  const code = `Q${run}${String(w).padStart(2, "0")}Z`; // in every shop name of this business
  const id = (await q("INSERT INTO distributors(name,status,approved_at) VALUES($1,'approved',now()) RETURNING id", [`Load ${code}`]))[0].id;
  await q("INSERT INTO users(username,password_hash,role,distributor_id,password_changed_at) VALUES($1,$2,'admin',$3,now())", [`load-${code}`, hash, id]);
  await q("INSERT INTO shops(distributor_id,name,phone,weekly_cap) SELECT $1, $2||' shop '||n, '017'||lpad((($3::int*3000)+n)::text,8,'0'), 50000 FROM generate_series(1,$4::int) n", [id, code, w, shops]);
  await q(`WITH s AS (SELECT id, row_number() OVER (ORDER BY id) - 1 AS k FROM shops WHERE distributor_id=$1)
    INSERT INTO invoices(distributor_id,shop_id,number,amount,due_date)
    SELECT $1, s.id, 'L-'||n, 1000+(n*37)%40000, current_date - ((n*7)%90)::int + 20 FROM generate_series(1,$2::int) n JOIN s ON s.k = n % $3::int`, [id, bills, shops]);
  sites.push({ id, code, user: `load-${code}` });
}
await db.query("ANALYZE");
const total = (await q("SELECT (SELECT count(*) FROM invoices)::int AS bills, (SELECT count(*) FROM shops)::int AS shops"))[0];
console.log(`data: ${sites.length} businesses, ${total.shops} shops, ${total.bills} bills in ${((Date.now() - t0) / 1000).toFixed(1)}s`);
for (const s of sites) s.bills = (await q("SELECT id FROM invoices WHERE distributor_id=$1 ORDER BY id LIMIT 200", [s.id])).map((r) => r.id);
const owed = async () => (await q("SELECT sum(f.accounting_remainder)::bigint AS n FROM invoice_financial_state f JOIN invoices i ON i.id = f.id WHERE i.distributor_id = ANY($1)", [sites.map((s) => s.id)]))[0].n;
const before = await owed();

// --- Sign in ------------------------------------------------------------
for (const s of sites) {
  const page = await fetch(base + "/login", { redirect: "manual" }); await page.text();
  const token = page.headers.getSetCookie().join(";").match(/duemate_csrf=([^;]+)/)[1];
  const r = await fetch(base + "/api/auth/login", { method: "POST", redirect: "manual", body: JSON.stringify({ username: s.user, password }),
    headers: { "Content-Type": "application/json", cookie: `duemate_csrf=${token}`, "x-csrf-token": decodeURIComponent(token), origin: base } });
  if (r.status !== 200) throw new Error(`sign-in ${s.user}: ${r.status} ${(await r.text()).slice(0, 200)}`);
  await r.text();
  s.headers = { cookie: `${r.headers.getSetCookie().map((c) => c.split(";")[0]).find((c) => c.startsWith("duemate_session="))}; duemate_csrf=${token}`, "x-csrf-token": decodeURIComponent(token), origin: base };
}

// --- Load ---------------------------------------------------------------
const PAGES = ["/dashboard", "/dashboard/queue", "/dashboard/settlement", "/dashboard/retailers", "/dashboard/promises"];
const errors = []; let foreign = 0, accepted = 0;
const pct = (a, p) => { const s = [...a].sort((x, y) => x - y); return s.length ? Math.round(s[Math.min(s.length - 1, Math.floor((p / 100) * s.length))]) : null; };
async function open(s, p) {
  const at = performance.now();
  try {
    const r = await fetch(base + p, { headers: s.headers, redirect: "manual", signal: globalThis.AbortSignal.timeout(30000) }), text = await r.text();
    const ms = performance.now() - at;
    if (r.status !== 200) errors.push(`${p}: ${r.status}`);
    const codes = new Set(text.match(new RegExp(`Q${run}\\d\\dZ`, "g")) ?? []);
    if ([...codes].some((c) => c !== s.code)) { foreign++; errors.push(`${p}: shows another business`); }
    else if (p === "/dashboard/retailers" && !codes.has(s.code)) errors.push(`${p}: own shops missing`);
    return ms;
  } catch (e) { errors.push(`${p}: ${e.name}`); return performance.now() - at; }
}
async function cash(s) {
  const at = performance.now();
  try {
    const r = await fetch(base + "/api/payments/cash", { method: "POST", redirect: "manual", signal: globalThis.AbortSignal.timeout(30000), headers: { ...s.headers, "Content-Type": "application/json" },
      body: JSON.stringify({ invoiceId: s.bills[s.n++ % s.bills.length], amount: 10, idempotencyKey: randomUUID() }) });
    const text = await r.text();
    if (r.status === 200) accepted++; else errors.push(`cash: ${r.status} ${text.slice(0, 120)}`);
  } catch (e) { errors.push(`cash: ${e.name}`); }
  return performance.now() - at;
}
const small = sites.slice(0, SMALL), big = sites[SMALL];
for (const s of sites) s.n = 0;
for (const p of PAGES) await open(small[0], p); // the first request compiles nothing, but warms the pool
errors.length = 0;
const levels = [];
for (const users of LEVELS) {
  const reads = [], writes = [], stop = performance.now() + SECONDS * 1000;
  await Promise.all(small.slice(0, users).map(async (s, i) => {
    for (let n = i; performance.now() < stop; n++) {
      if (n % 6 === 5) writes.push(await cash(s)); else reads.push(await open(s, PAGES[n % 6]));
      await new Promise((r) => setTimeout(r, 500)); // a person looks at the page before pressing again
    }
  }));
  levels.push({ users, seconds: SECONDS, pagesOpened: reads.length, pageP50ms: pct(reads, 50), pageP95ms: pct(reads, 95), pageMaxMs: pct(reads, 100), cashReports: writes.length, cashP95ms: pct(writes, 95) });
  console.log(JSON.stringify(levels.at(-1)));
}
const large = {};
for (const p of PAGES) { const a = []; for (let i = 0; i < 5; i++) a.push(await open(big, p)); large[p] = pct(a, 50); }

// --- What must still be true ----------------------------------------------
const saved = Number((await q("SELECT count(*)::int AS n FROM payments p JOIN invoices i ON i.id=p.invoice_id WHERE i.distributor_id = ANY($1)", [sites.map((s) => s.id)]))[0].n);
if (saved !== accepted) errors.push(`cash saved ${saved}, accepted ${accepted}`);
if ((await owed()) !== before) errors.push("a balance moved without an owner's confirmation");
const report = { date: new Date().toISOString().slice(0, 10), machine: `${os.cpus()[0].model.trim()}, ${os.cpus().length} threads, ${Math.round(os.totalmem() / 2 ** 30)} GB, ${os.platform()}; database, app and test on the same computer`,
  node: process.version, database: (await q("SHOW server_version"))[0].server_version, businesses: sites.length, shops: total.shops, bills: total.bills, levels,
  largestBusiness: { shops: 2500, bills: 10000, oneUserMedianMs: large }, cashReportsAccepted: accepted, cashReportsSaved: saved, balancesMoved: (await owed()) !== before, pagesShowingAnotherBusiness: foreign, errors: errors.length, errorSamples: [...new Set(errors)].slice(0, 10) };
console.log(JSON.stringify(report, null, 1));
if (process.argv[2]) writeFileSync(process.argv[2], JSON.stringify(report, null, 2) + "\n");
await db.end(); process.exit(errors.length ? 1 : 0);
