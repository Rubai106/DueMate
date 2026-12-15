// 20-concurrent-authenticated-user load profile (v0.23.13 rewrite).
//
// Why the rewrite: the v0.23.12 version signed half its users in as
// "owner-demo" — an account the seed never creates (the seed creates
// demo-staff-d1 / demo-staff-d2) — never failed when a login returned
// 401, and counted only 5xx responses as read errors. Its
// "20 concurrent users, 500/500 OK" was therefore NOT evidence of 20
// authenticated users: half the sessions were unauthenticated and
// their 401/307 responses were counted as successes.
//
// This version makes the claim checkable:
//   * 20 DISTINCT users are provisioned in the disposable demo DB
//     (10 in seeded distributor 1, 10 in distributor 2 — the same
//     direct-seed pattern as scripts/cash-review.mjs; the register
//     API caps signups per IP, so it cannot mint 20 owners from one
//     address, and pretending otherwise would be its own dishonesty).
//   * Every login must return 200 with a session cookie, or the run
//     fails before any load is generated. Session tokens and
//     usernames are asserted distinct (20 of each).
//   * Every session is verified authenticated with real data:
//     GET /api/auth/me must name that user, GET /api/shops and
//     GET /api/invoices must return that distributor's seeded rows.
//   * Reads and writes run mixed and concurrent: each user issues
//     24 reads and 1 shop-create write interleaved (480 reads +
//     20 writes). EVERY non-expected status counts as an error
//     (reads expect 200, writes expect 201) — a 401/403/404/307 is
//     a failure, never a success. Redirects are not followed, so an
//     auth bounce cannot masquerade as a 200 login page.
//   * Each write is verified afterwards: the created shop must
//     appear in that user's GET /api/shops.
//   * Exit 0 only if logins, verification, reads, writes and the
//     final health check all pass with zero errors; exit 1 on any
//     error; exit 2 when the safety guard refuses to run.
//
//   DUEMATE_LOAD_TEST_DISPOSABLE=true \
//   DATABASE_URL=<local duemate_demo> \
//   BASE_URL=http://127.0.0.1:3220 \
//   node scripts/load-20-users.mjs
//
// SAFETY: this script WRITES (20 synthetic users, 20 shops). It
// refuses to run unless DUEMATE_LOAD_TEST_DISPOSABLE=true,
// DATABASE_URL points at a local database named exactly
// duemate_demo marked disposable, and BASE_URL is loopback. Never
// point it at real data or the live deployment: the numbers it
// reports describe the local production build only.
import { randomBytes, randomUUID, scryptSync } from "node:crypto";
import pg from "pg";

// --- Disposable-demo guard (before anything touches the app/DB) --
if (process.env.DUEMATE_LOAD_TEST_DISPOSABLE !== "true") {
  console.error(
    "Refusing to run: set DUEMATE_LOAD_TEST_DISPOSABLE=true to confirm " +
      "the target is a disposable demo database. This check writes data."
  );
  process.exit(2);
}
let dbUrl;
try {
  dbUrl = new URL(process.env.DATABASE_URL ?? "");
} catch {
  console.error("Refusing to run: DATABASE_URL is required and must be a valid URL.");
  process.exit(2);
}
if (!["127.0.0.1", "localhost"].includes(dbUrl.hostname) || dbUrl.pathname !== "/duemate_demo") {
  console.error(
    "Refusing to run: DATABASE_URL must point at a local database named " +
      `exactly duemate_demo (got host=${dbUrl.hostname} db=${dbUrl.pathname}).`
  );
  process.exit(2);
}
const base = (process.env.BASE_URL ?? process.env.BASE ?? "http://127.0.0.1:3220").replace(/\/$/, "");
const baseUrl = new URL(base);
if (!["127.0.0.1", "localhost"].includes(baseUrl.hostname)) {
  console.error(`Refusing to run: BASE_URL must be loopback (got ${base}).`);
  process.exit(2);
}

const USER_COUNT = 20;
const READS_PER_USER = 24;
const run = Date.now().toString(36);

const db = new pg.Client({ connectionString: dbUrl.href });
await db.connect();
try {
  const disposable = (await db.query("SELECT disposable FROM dataset_settings")).rows[0]?.disposable;
  if (disposable !== true) {
    console.error("Refusing to run: dataset_settings.disposable is not true in duemate_demo.");
    process.exit(2);
  }
  // The seeded distributors carry the data each session must see.
  const distributors = (
    await db.query("SELECT id FROM distributors WHERE id IN (1, 2) ORDER BY id")
  ).rows.map((r) => r.id);
  if (distributors.length !== 2) {
    console.error(
      "Refusing to run: seeded distributors 1 and 2 not found — seed the demo dataset first " +
        "(DUEMATE_DEMO_DATASET=true npm run seed)."
    );
    process.exit(2);
  }

  // --- Provision 20 distinct users (10 per seeded distributor) ---
  const accounts = [];
  for (let i = 0; i < USER_COUNT; i++) {
    const username = `load-${run}-${i}-${randomUUID().slice(0, 8)}`;
    const password = randomBytes(18).toString("hex");
    const salt = randomBytes(16);
    const hash = `${salt.toString("hex")}:${scryptSync(password, salt, 64).toString("hex")}`;
    const distributorId = distributors[i % 2];
    await db.query(
      `INSERT INTO users(username,password_hash,role,distributor_id,password_changed_at)
       VALUES($1,$2,'staff',$3,now())`,
      [username, hash, distributorId]
    );
    accounts.push({ username, password, distributorId });
  }

  // --- Login: any non-200 fails the run before load starts -------
  async function login(account) {
    const r0 = await fetch(base + "/login", { redirect: "manual" });
    await r0.text();
    const csrf = (r0.headers.getSetCookie?.() ?? [])
      .join(";")
      .match(/duemate_csrf=([^;]+)/)?.[1];
    if (!csrf) throw new Error(`login ${account.username}: no CSRF cookie from /login`);
    const r = await fetch(base + "/api/auth/login", {
      method: "POST",
      redirect: "manual",
      headers: {
        "Content-Type": "application/json",
        cookie: `duemate_csrf=${csrf}`,
        "x-csrf-token": decodeURIComponent(csrf),
        origin: base,
      },
      body: JSON.stringify({ username: account.username, password: account.password }),
    });
    const body = await r.text();
    if (r.status !== 200) {
      throw new Error(`login ${account.username}: HTTP ${r.status} ${body.slice(0, 200)}`);
    }
    const session = (r.headers.getSetCookie?.() ?? [])
      .map((c) => c.split(";")[0])
      .find((c) => c.startsWith("duemate_session="));
    if (!session) throw new Error(`login ${account.username}: 200 but no session cookie`);
    return {
      ...account,
      cookie: `${session}; duemate_csrf=${csrf}`,
      csrf: decodeURIComponent(csrf),
      sessionToken: session.slice("duemate_session=".length),
    };
  }
  // Logins run concurrently too — 20 sign-ins at once is part of
  // the profile — and Promise.all rejects on the first failure.
  const users = await Promise.all(accounts.map(login));
  const distinctUsers = new Set(users.map((u) => u.username)).size;
  const distinctSessions = new Set(users.map((u) => u.sessionToken)).size;
  if (distinctUsers !== USER_COUNT || distinctSessions !== USER_COUNT) {
    throw new Error(
      `expected ${USER_COUNT} distinct users/sessions, got ${distinctUsers} users / ${distinctSessions} sessions`
    );
  }
  console.log(`logins: ${USER_COUNT}/${USER_COUNT} HTTP 200, distinct users ${distinctUsers}, distinct sessions ${distinctSessions}`);

  // --- Verify every session is authenticated and sees real data --
  async function getJson(user, path) {
    const r = await fetch(base + path, { headers: { cookie: user.cookie }, redirect: "manual" });
    const text = await r.text();
    if (r.status !== 200) {
      throw new Error(`${user.username} GET ${path}: HTTP ${r.status} ${text.slice(0, 200)}`);
    }
    return JSON.parse(text);
  }
  await Promise.all(
    users.map(async (u) => {
      const me = await getJson(u, "/api/auth/me");
      if (me.loggedIn !== true || me.username !== u.username) {
        throw new Error(`${u.username} /api/auth/me mismatch: ${JSON.stringify(me).slice(0, 200)}`);
      }
      const shops = await getJson(u, "/api/shops");
      if (!Array.isArray(shops) || shops.length === 0 || !shops[0].name) {
        throw new Error(`${u.username} /api/shops returned no seeded shops`);
      }
      const invoices = await getJson(u, "/api/invoices");
      if (!Array.isArray(invoices) || invoices.length === 0 || !invoices[0].number) {
        throw new Error(`${u.username} /api/invoices returned no seeded invoices`);
      }
      u.seededShops = shops.length;
      u.seededInvoices = invoices.length;
    })
  );
  console.log(
    `verified: ${USER_COUNT}/${USER_COUNT} sessions authenticated via /api/auth/me, ` +
      `seeded shops/invoices visible (d1: ${users[0].seededShops} shops/${users[0].seededInvoices} invoices, ` +
      `d2: ${users[1].seededShops} shops/${users[1].seededInvoices} invoices)`
  );

  // --- Mixed concurrent load: 24 reads + 1 write per user --------
  const readPaths = [
    "/dashboard",
    "/dashboard/queue",
    "/dashboard/ledger",
    "/api/invoices",
    "/dashboard/settlement",
    "/dashboard/promises",
    "/api/shops",
    "/api/auth/me",
  ];
  const readLat = [];
  const writeLat = [];
  const statuses = {};
  let errors = 0;
  const errorSamples = [];
  const noteError = (msg) => {
    errors++;
    if (errorSamples.length < 10) errorSamples.push(msg);
  };

  const t0 = performance.now();
  await Promise.all(
    users.map(async (u, ui) => {
      for (let n = 0; n < READS_PER_USER + 1; n++) {
        // The write lands mid-stream, at a different point per user,
        // so writes contend with other users' reads.
        if (n === ui % (READS_PER_USER + 1)) {
          const s = performance.now();
          const shopName = `Load Shop ${run}-${ui}`;
          try {
            const r = await fetch(base + "/api/shops", {
              method: "POST",
              redirect: "manual",
              headers: {
                "Content-Type": "application/json",
                cookie: u.cookie,
                "x-csrf-token": u.csrf,
                origin: base,
              },
              body: JSON.stringify({ name: shopName, phone: `0171000${String(1000 + ui)}` }),
            });
            const text = await r.text();
            statuses[`write:${r.status}`] = (statuses[`write:${r.status}`] || 0) + 1;
            if (r.status !== 201) {
              noteError(`${u.username} POST /api/shops: HTTP ${r.status} ${text.slice(0, 160)}`);
            } else {
              u.createdShop = shopName;
            }
          } catch (e) {
            noteError(`${u.username} POST /api/shops: ${e.message}`);
          }
          writeLat.push(performance.now() - s);
          continue;
        }
        const p = readPaths[(ui + n) % readPaths.length];
        const s = performance.now();
        try {
          const r = await fetch(base + p, { headers: { cookie: u.cookie }, redirect: "manual" });
          const text = await r.text();
          statuses[`read:${r.status}`] = (statuses[`read:${r.status}`] || 0) + 1;
          if (r.status !== 200) {
            noteError(`${u.username} GET ${p}: HTTP ${r.status} ${text.slice(0, 160)}`);
          } else if (p.startsWith("/dashboard") && !text.includes("DueMate")) {
            noteError(`${u.username} GET ${p}: 200 but no DueMate dashboard content`);
          }
        } catch (e) {
          noteError(`${u.username} GET ${p}: ${e.message}`);
        }
        readLat.push(performance.now() - s);
      }
    })
  );
  const loadSecs = (performance.now() - t0) / 1000;

  // --- Verify every write actually landed -------------------------
  let writesVerified = 0;
  await Promise.all(
    users.map(async (u) => {
      if (!u.createdShop) return;
      try {
        const shops = await getJson(u, "/api/shops");
        if (shops.some((s) => s.name === u.createdShop)) writesVerified++;
        else noteError(`${u.username}: created shop "${u.createdShop}" not in /api/shops`);
      } catch (e) {
        noteError(e.message);
      }
    })
  );

  const health = await fetch(base + "/api/health/ready", { redirect: "manual" });
  const healthBody = await health.text();
  if (health.status !== 200) noteError(`health after load: HTTP ${health.status} ${healthBody.slice(0, 160)}`);

  const pct = (a, p) => {
    if (!a.length) return null;
    const sorted = [...a].sort((x, y) => x - y);
    return +sorted[Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length))].toFixed(1);
  };
  const report = {
    concurrentUsers: USER_COUNT,
    distinctUsers,
    distinctSessions,
    loginsOk: USER_COUNT,
    sessionsVerifiedWithData: USER_COUNT,
    readRequests: readLat.length,
    writeRequests: writeLat.length,
    writesVerified,
    loadSecs: +loadSecs.toFixed(1),
    statuses,
    errors,
    errorSamples,
    readP50Ms: pct(readLat, 50),
    readP95Ms: pct(readLat, 95),
    readP99Ms: pct(readLat, 99),
    readMaxMs: pct(readLat, 100),
    writeP50Ms: pct(writeLat, 50),
    writeP95Ms: pct(writeLat, 95),
    writeMaxMs: pct(writeLat, 100),
    healthAfter: health.status,
  };
  console.log(JSON.stringify(report, null, 1));
  if (errors > 0) {
    console.error(`LOAD PROFILE FAILED: ${errors} error(s) — see errorSamples above.`);
    process.exitCode = 1;
  } else {
    console.log(
      `LOAD PROFILE PASSED: ${USER_COUNT} authenticated users, ${readLat.length} reads + ` +
        `${writeLat.length} writes, 0 errors.`
    );
  }
} finally {
  await db.end();
}
