// v0.22.0 — server-rendered page timings per synthetic workspace.
//   BASE=http://localhost:3432 node scripts/page-timing-0220.mjs
// Logs in as each persona's owner (and SR) and reports the median of 3
// timed requests (after one warm-up) per page, plus status and bytes.
const base = process.env.BASE ?? "http://localhost:3432";
const personas = (process.env.PERSONAS ?? "a,b,c,s2500").split(",");
async function login(username) {
  const r0 = await fetch(base + "/login");
  const csrf = (r0.headers.get("set-cookie") ?? "").match(/duemate_csrf=([^;]+)/)?.[1] ?? "";
  const r = await fetch(base + "/api/auth/login", {
    method: "POST", redirect: "manual",
    headers: { "Content-Type": "application/json", cookie: `duemate_csrf=${csrf}`, "x-csrf-token": decodeURIComponent(csrf), origin: base },
    body: JSON.stringify({ username, password: `${username}-pass` }),
  });
  if (r.status !== 200) throw new Error(`login ${username}: ${r.status}`);
  return `${(r.headers.get("set-cookie") ?? "").split(";")[0]}; duemate_csrf=${csrf}`;
}
async function time(cookie, path) {
  let status = 0, bytes = 0;
  const t = [];
  for (let i = 0; i < 4; i++) {
    const s = performance.now();
    const r = await fetch(base + path, { headers: { cookie }, redirect: "manual" });
    const body = await r.arrayBuffer();
    if (i > 0) t.push(performance.now() - s);
    status = r.status; bytes = body.byteLength;
  }
  return { ms: Math.round(t.sort((a, b) => a - b)[1]), status, kb: Math.round(bytes / 1024) };
}
const PAGES = ["/dashboard", "/dashboard/queue", "/dashboard/ledger", "/dashboard/ageing", "/dashboard/ageing?bucket=d30_plus&sort=amount&page=3",
  "/dashboard/routes", "/dashboard/adjustments", "/dashboard/settlement", "/dashboard/promises", "/dashboard/disputes", "/dashboard/add-records", "/api/export/ledger"];
const results = [];
for (const p of personas) {
  const owner = await login(`persona-${p}-owner`);
  const row = { persona: p };
  for (const path of PAGES) row[path] = await time(owner, path);
  const sr = await login(`persona-${p}-sr1`);
  row["SR /api/sr/tasks"] = await time(sr, "/api/sr/tasks");
  row["SR /sr"] = await time(sr, "/sr");
  row["SR /dashboard (must redirect)"] = await time(sr, "/dashboard");
  results.push(row);
  console.log(JSON.stringify(row));
}
