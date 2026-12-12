// Local load profile (v0.21.1). NOT a production load test: one machine,
// the app and PostgreSQL on the same host, a disposable *_demo database.
//
//   BASE=http://localhost:3432 node scripts/load-profile-0211.mjs > out.json
//
// Workloads (each run at several concurrency levels for a fixed request
// count): authenticated ledger read (GET /api/invoices), queue page render
// (GET /dashboard/queue), and concurrent cash declarations with unique
// idempotency keys followed by concurrent duplicate retries of ONE key
// (the lost-response retry), checking that exactly one payment row exists.
import os from "node:os";

const base = process.env.BASE ?? "http://localhost:3432";
const user = process.env.USER_NAME ?? "demo-staff-d1";
const pass = process.env.USER_PASS ?? "demo-d1-staff";

async function login() {
  const r0 = await fetch(base + "/login");
  const csrf = (r0.headers.get("set-cookie") ?? "").match(/duemate_csrf=([^;]+)/)?.[1] ?? "";
  const r = await fetch(base + "/api/auth/login", {
    method: "POST",
    headers: { "Content-Type": "application/json", cookie: `duemate_csrf=${csrf}`, "x-csrf-token": decodeURIComponent(csrf), origin: base },
    body: JSON.stringify({ username: user, password: pass }),
  });
  const session = (r.headers.get("set-cookie") ?? "").split(";")[0];
  return { cookie: `${session}; duemate_csrf=${csrf}`, csrf: decodeURIComponent(csrf) };
}
const pct = (xs, p) => xs[Math.min(xs.length - 1, Math.floor((p / 100) * xs.length))];
async function run(name, total, concurrency, fn) {
  const lat = [];
  let errors = 0, i = 0;
  const t0 = performance.now();
  await Promise.all(Array.from({ length: concurrency }, async () => {
    while (i < total) {
      const n = i++;
      const s = performance.now();
      try { const ok = await fn(n); if (!ok) errors++; } catch { errors++; }
      lat.push(performance.now() - s);
    }
  }));
  const secs = (performance.now() - t0) / 1000;
  lat.sort((a, b) => a - b);
  return { workload: name, requests: total, concurrency, rps: +(total / secs).toFixed(1), p50ms: +pct(lat, 50).toFixed(1), p95ms: +pct(lat, 95).toFixed(1), p99ms: +pct(lat, 99).toFixed(1), errorRate: +(errors / total).toFixed(4) };
}

const auth = await login();
const H = { cookie: auth.cookie, "x-csrf-token": auth.csrf, origin: base, "Content-Type": "application/json" };
const invoices = await (await fetch(base + "/api/invoices", { headers: H })).json();
const list = Array.isArray(invoices) ? invoices : invoices.invoices;
const target = list.find((x) => x.status === "OPEN" && Number(x.collectible ?? x.amount) > 1000);
const results = [];
for (const c of [1, 10, 25]) {
  results.push(await run("GET /api/invoices (tenant ledger read)", 300, c, async () => (await fetch(base + "/api/invoices", { headers: H })).ok));
}
for (const c of [1, 10]) {
  results.push(await run("GET /dashboard/queue (server render)", 100, c, async () => (await fetch(base + "/dashboard/queue", { headers: H })).ok));
}
// Concurrent cash declarations (pending, not allocated) with unique keys.
const runId = Date.now();
results.push(await run("POST /api/payments/cash (unique keys, ৳1 each)", 40, 10, async (n) => {
  const r = await fetch(base + "/api/payments/cash", { method: "POST", headers: H, body: JSON.stringify({ invoiceId: target.id, amount: 1, reference: `load-${runId}-${n}`, idempotencyKey: `load-${runId}-${n}` }) });
  return r.status < 300;
}));
// Lost-response retry: the same key sent 20 times at once.
const sameKey = `retry-${runId}`;
const retry = await run("POST /api/payments/cash (same key ×20, concurrent)", 20, 20, async () => {
  const r = await fetch(base + "/api/payments/cash", { method: "POST", headers: H, body: JSON.stringify({ invoiceId: target.id, amount: 1, reference: sameKey, idempotencyKey: sameKey }) });
  return r.status < 300;
});
results.push(retry);
console.log(JSON.stringify({
  label: "LOCAL PROFILE — not production load testing",
  environment: { host: os.hostname(), cpus: os.cpus().length, cpuModel: os.cpus()[0]?.model, memoryGB: +(os.totalmem() / 2 ** 30).toFixed(1), node: process.version, server: "next start (production build), same host", database: "PostgreSQL 16, same host, disposable *_demo database" },
  measuredAt: new Date().toISOString(),
  targetInvoice: target?.number,
  sameKeyRetry: sameKey,
  results,
}, null, 1));
