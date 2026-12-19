// v0.24.0 — repeatable read-latency comparison of two running builds.
//   A=http://localhost:3441 B=http://localhost:3442 node scripts/perf-compare.mjs
// Both servers must serve identically seeded synthetic data
// (scripts/seed-personas.ts). For each workspace, route and round the two
// builds are requested in alternating (ABBA) order, one request at a time,
// so neither build systematically benefits from cache warmth or load.
// Round 0 is a discarded warm-up. Reports median and p90 per route.
const A = process.env.A ?? "http://localhost:3441";
const B = process.env.B ?? "http://localhost:3442";
const ROUNDS = Number(process.env.ROUNDS ?? 7);
const personas = (process.env.PERSONAS ?? "c,s2500").split(",");
const ROUTES = process.env.ROUTES ? process.env.ROUTES.split(",") : ["/dashboard", "/dashboard/queue", "/dashboard/ledger", "/dashboard/ageing", "/dashboard/settlement",
  "/dashboard/promises", "/dashboard/disputes", "/api/export/ledger"];

async function login(base, username) {
  const r0 = await fetch(base + "/login");
  const csrf = (r0.headers.get("set-cookie") ?? "").match(/duemate_csrf=([^;]+)/)?.[1] ?? "";
  const r = await fetch(base + "/api/auth/login", { method: "POST", redirect: "manual",
    headers: { "Content-Type": "application/json", cookie: `duemate_csrf=${csrf}`, "x-csrf-token": decodeURIComponent(csrf), origin: base },
    body: JSON.stringify({ username, password: `${username}-pass` }) });
  if (r.status !== 200) throw new Error(`login ${username} on ${base}: ${r.status}`);
  return `${(r.headers.get("set-cookie") ?? "").split(";")[0]}; duemate_csrf=${csrf}`;
}
async function once(base, cookie, path) {
  const s = performance.now();
  const r = await fetch(base + path, { headers: { cookie }, redirect: "manual" });
  const b = await r.arrayBuffer();
  return { ms: performance.now() - s, status: r.status, bytes: b.byteLength };
}
const q = (xs, p) => { const s = [...xs].sort((a, b) => a - b); return s[Math.min(s.length - 1, Math.ceil(p * s.length) - 1)]; };
const out = [];
for (const p of personas) {
  const user = `persona-${p}-owner`;
  const ca = await login(A, user), cb = await login(B, user);
  for (const path of ROUTES) {
    const ta = [], tb = []; let sa = 0, sb = 0, ka = 0, kb = 0;
    for (let round = 0; round <= ROUNDS; round++) {
      const order = round % 2 === 0 ? ["A", "B", "B", "A"] : ["B", "A", "A", "B"];
      for (const v of order) {
        const r = await once(v === "A" ? A : B, v === "A" ? ca : cb, path);
        if (round === 0) continue;
        if (v === "A") { ta.push(r.ms); sa = r.status; ka = r.bytes; } else { tb.push(r.ms); sb = r.status; kb = r.bytes; }
      }
    }
    const row = { persona: p, path, A: { median: Math.round(q(ta, 0.5)), p90: Math.round(q(ta, 0.9)), status: sa, kb: Math.round(ka / 1024), n: ta.length },
      B: { median: Math.round(q(tb, 0.5)), p90: Math.round(q(tb, 0.9)), status: sb, kb: Math.round(kb / 1024), n: tb.length } };
    out.push(row);
    console.log(JSON.stringify(row));
  }
}
