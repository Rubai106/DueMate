// v0.15.0, Batch 4 — demo-day preflight (audit J-P1-05): one command,
// one checklist. The checks run against a throwaway DB seeded to look
// exactly like the demo fixture (seed names/numbers, exact counts),
// so a FAIL here means the check itself is wrong, not the data.
//
// The DB path is read when lib/db.ts is first imported, so the temp DB
// must be chosen BEFORE any app module is loaded. All dynamic imports
// are at the TOP of this file (see v0.11.12, test 216).
import { test, after } from "node:test";
import "./preflight-network.mjs";
import assert from "node:assert/strict";
import { register } from "node:module";
import { mkdtempSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { execFileSync } from "node:child_process";
import { removeTestDir, withCsrf } from "./test-helpers.ts";
import { setupTestSchema, teardownTestSchema } from "./pg-test-setup.mjs";

register("./auth-hooks.mjs", import.meta.url);
const { schema, db } = await setupTestSchema("preflight_0150", {disposable:true});

const dir = mkdtempSync(path.join(tmpdir(), "duemate-0150-preflight-"));
// The demo-deploy env the preflight expects.
process.env.DUEMATE_SEED_DEMO_STAFF = "true";
process.env.AUTO_CALL_TICK_SECRET = "test-tick-secret";
process.env.RETAILER_LINK_SECRET = "test-retailer-secret";
process.env.RECEIPT_HMAC_SECRET = "test-receipt-secret";
process.env.GROQ_API_KEY = "test-groq-key";
delete process.env.NEXT_PUBLIC_APP_URL;

const auth = await import("../lib/auth.ts");
const preflight = await import("../lib/preflight.ts");
const loginRoute = await import("../app/api/auth/login/route.ts");
const preflightRoute = await import("../app/api/admin/preflight/route.ts");

after(() => teardownTestSchema(schema, db));

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const okProbe = async () => ({ reachable: true, ok: true });
const deadProbe = async () => ({ reachable: false, ok: false });

// The demo seed fixture, rebuilt with the app's own writers: seed
// shop names / invoice numbers, exact counts (5 shops / 5 invoices /
// 2 promises / 1 receipt / 1 dispute).
const bossId = await db.createUser("boss", auth.hashPassword("bosspass1"), "admin");
// v0.28.0 (AUTH-4): preflight is for the platform admin; an ordinary owner is refused below.
await db.getPool().query("UPDATE users SET is_platform_admin=true WHERE id=$1", [bossId]);
const ownerId = await db.createUser("plain-owner", auth.hashPassword("ownerpass1"), "admin", 1);
await db.setUserPassword(ownerId, auth.hashPassword("ownerpass1"), new Date().toISOString());
await db.setUserPassword(bossId, auth.hashPassword("bosspass1"), new Date().toISOString());
const d1Id = await db.createUser("demo-staff-d1", auth.hashPassword("demo-d1-staff"), "staff", 1);
await db.setUserPassword(d1Id, auth.hashPassword("demo-d1-staff"), new Date().toISOString());
const d2Id = await db.createUser("demo-staff-d2", auth.hashPassword("demo-d2-staff"), "staff", 2);
await db.setUserPassword(d2Id, auth.hashPassword("demo-d2-staff"), new Date().toISOString());

const shop1 = await db.createShop("Rahela Store", "01710000001", 50000, 1);
const shop2 = await db.createShop("Karim Traders", "01710000002", 50000, 1);
const shop3 = await db.createShop("Alam Store", "01710000003", 50000, 1);
const shop4 = await db.createShop("New Market Store", "01710000004", 50000, 1);
const shop5 = await db.createShop("Karim Traders (Distributor 2)", "01710000005", 50000, 2);
const inv218 = await db.createInvoice(shop1, "INV-218", 12500, "2026-12-05");
const inv219 = await db.createInvoice(shop2, "INV-219", 30000, "2026-12-12");
const inv221 = await db.createInvoice(shop3, "INV-221", 8200, "2026-12-13");
const inv223 = await db.createInvoice(shop4, "INV-223", 15000, "2026-11-25");
await db.createInvoice(shop5,"STAGE-250",40000,"2026-12-14");
const inv225 = await db.createInvoice(shop5, "INV-225", 20000, "2026-12-14");
await db.getPool().query("INSERT INTO promises (invoice_id, amount, promised_date, status) VALUES ($1, $2, $3, 'LOCKED')", [inv219, 30000, "2026-12-12"]);
const promiseId = Number(
  (await db.getPool().query("INSERT INTO promises (invoice_id, amount, promised_date, status) VALUES ($1, $2, $3, 'KEPT') RETURNING id", [inv223, 15000, "2026-11-25"])).rows[0].id,
);
await db.getPool().query("INSERT INTO receipts (promise_id, code, hash) VALUES ($1, 'DM-1042', 'test-hash')", [promiseId]);
await db.getPool().query("INSERT INTO disputes (invoice_id, reason, category) VALUES ($1, 'Damaged cartons', 'RETURN')", [inv218]);

function check(result: preflight.PreflightResult, id: string): preflight.PreflightCheck {
  const found = result.checks.find((c) => c.id === id);
  assert.ok(found, `preflight must include a ${id} check`);
  return found;
}

function cookieOf(res: Response): string | null {
  const getSetCookie = (res.headers as Headers & { getSetCookie?: () => string[] }).getSetCookie;
  return getSetCookie?.call(res.headers)?.[0] ?? res.headers.get("set-cookie") ?? null;
}

async function loginSession(username: string, password: string): Promise<string> {
  const res = await loginRoute.POST(
    new Request("http://localhost/api/auth/login", withCsrf( {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ username, password }),
    })),
  );
  assert.equal(res.status, 200, `login as ${username} must succeed`);
  return cookieOf(res)!;
}

test("preflight: clean demo fixture is all-green except the honest skip/warn", async () => {
  const result = await preflight.runPreflight({ probe: okProbe });
  assert.equal(result.ok, true, "a clean demo fixture must be ok");
  assert.equal(check(result, "groq").status, "pass");
  assert.equal(check(result, "twilio").status, "warn", "no Twilio configured is a warn, not a fail");
  assert.equal(check(result, "demo-accounts").status, "pass");
  assert.equal(check(result, "seed-counts").status, "pass");
  assert.match(check(result, "seed-counts").detail, /5 shops \/ 6 invoices \/ 2 promises \/ 1 receipt/);
  assert.equal(check(result, "tick-secret").status, "pass");
  assert.equal(check(result, "auto-call").status, "pass", "auto-call OFF is the safe demo state");
  assert.equal(check(result, "sample-khata").status, "pass", "the removed button is the expected state");
  assert.equal(check(result, "live-url").status, "skip", "no live URL configured must skip, never fake a pass");
  assert.ok(check(result, "live-url").fix, "a skipped live check still names the fix");
  assert.equal(check(result, "secrets").status, "pass");
});

test("preflight: flag off fails demo accounts; extra shop fails seed counts; tick secret missing fails", async () => {
  process.env.DUEMATE_SEED_DEMO_STAFF = "false";
  try {
    const noFlag = await preflight.runPreflight({ probe: okProbe });
    assert.equal(noFlag.ok, false);
    assert.equal(check(noFlag, "demo-accounts").status, "fail");
    assert.match(check(noFlag, "demo-accounts").fix ?? "", /DUEMATE_SEED_DEMO_STAFF=true/);
  } finally {
    process.env.DUEMATE_SEED_DEMO_STAFF = "true";
  }

  const extraShop = await db.createShop("Extra Shop", "01710000009", 50000, 1);
  try {
    const mutated = await preflight.runPreflight({ probe: okProbe });
    assert.equal(mutated.ok, false);
    assert.equal(check(mutated, "seed-counts").status, "fail");
    assert.match(check(mutated, "seed-counts").fix ?? "", /reset-demo/);
  } finally {
    await db.getPool().query("DELETE FROM shops WHERE id = $1", [extraShop]);
  }

  delete process.env.AUTO_CALL_TICK_SECRET;
  try {
    const noSecret = await preflight.runPreflight({ probe: okProbe });
    assert.equal(noSecret.ok, false);
    assert.equal(check(noSecret, "tick-secret").status, "fail");
    assert.match(check(noSecret, "tick-secret").fix ?? "", /Render dashboard/);
  } finally {
    process.env.AUTO_CALL_TICK_SECRET = "test-tick-secret";
  }
});

test("preflight: Groq unreachable fails; auto-call ON warns; live URL probes honestly", async () => {
  const dead = await preflight.runPreflight({ probe: deadProbe });
  assert.equal(dead.ok, false);
  assert.equal(check(dead, "groq").status, "fail");

  delete process.env.GROQ_API_KEY;
  try {
    const noKey = await preflight.runPreflight({ probe: okProbe });
    assert.equal(check(noKey, "groq").status, "fail");
    assert.match(check(noKey, "groq").fix ?? "", /GROQ_API_KEY/);
  } finally {
    process.env.GROQ_API_KEY = "test-groq-key";
  }

  await db.saveAutoCallSettings({ enabled: true }, 1);
  try {
    const on = await preflight.runPreflight({ probe: okProbe });
    assert.equal(on.ok, true, "auto-call ON is a warn, not a fail");
    assert.equal(check(on, "auto-call").status, "warn");
    assert.match(check(on, "auto-call").fix ?? "", /Turn auto-call off/);
  } finally {
    await db.saveAutoCallSettings({ enabled: false }, 1);
  }

  const liveOk = await preflight.runPreflight({ probe: okProbe, publicUrl: "https://demo.example" });
  assert.equal(check(liveOk, "live-url").status, "pass");
  const liveDead = await preflight.runPreflight({ probe: deadProbe, publicUrl: "https://demo.example" });
  assert.equal(liveDead.ok, false);
  assert.equal(check(liveDead, "live-url").status, "fail");
  assert.match(check(liveDead, "live-url").fix ?? "", /Render dashboard/);
});

test("preflight: sample-khata check fails on a dead button reference", async () => {
  // A temp repo root with a panel that still references the missing
  // file is the Batch 2 bug — the check must catch it.
  const fakeRoot = path.join(dir, "fake-repo");
  mkdirSync(path.join(fakeRoot, "app"), { recursive: true });
  writeFileSync(
    path.join(fakeRoot, "app", "ImportPanel.tsx"),
    `fetch("/sample-khata.png") // the removed button, still referenced`,
  );
  const broken = await preflight.runPreflight({ probe: okProbe, repoRoot: fakeRoot });
  assert.equal(broken.ok, false);
  assert.equal(check(broken, "sample-khata").status, "fail");

  writeFileSync(path.join(fakeRoot, "app", "ImportPanel.tsx"), `// no sample reference here`);
  const fixed = await preflight.runPreflight({ probe: okProbe, repoRoot: fakeRoot });
  assert.equal(check(fixed, "sample-khata").status, "pass");
});

test("preflight: admin route is admin-only and returns the same checks", async () => {
  const noAuth = await preflightRoute.GET(new Request("http://localhost/api/admin/preflight"));
  assert.equal(noAuth.status, 401);

  const staffCookie = await loginSession("demo-staff-d1", "demo-d1-staff");
  const asStaff = await preflightRoute.GET(
    new Request("http://localhost/api/admin/preflight", withCsrf( { headers: { cookie: staffCookie } })),
  );
  assert.equal(asStaff.status, 403);
  const ownerCookie = await loginSession("plain-owner", "ownerpass1");
  const asOwner = await preflightRoute.GET(
    new Request("http://localhost/api/admin/preflight", withCsrf( { headers: { cookie: ownerCookie } })),
  );
  assert.equal(asOwner.status, 403, "a workspace owner is not the platform admin");

  const bossCookie = await loginSession("boss", "bosspass1");
  const asAdmin = await preflightRoute.GET(
    new Request("http://localhost/api/admin/preflight", withCsrf( { headers: { cookie: bossCookie } })),
  );
  assert.equal(asAdmin.status, 200);
  const body = (await asAdmin.json()) as preflight.PreflightResult;
  assert.equal(body.ok, true);
  assert.ok(Array.isArray(body.checks) && body.checks.length >= 9);
  assert.ok(body.checks.every((c) => ["pass", "fail", "warn", "skip"].includes(c.status)));
});

test("preflight: the CLI script prints the checklist and exits 1 when a check fails", () => {
  const baseEnv = {
    ...process.env,
    DUEMATE_SEED_DEMO_STAFF: "true",
    AUTO_CALL_TICK_SECRET: "test-tick-secret",
    RETAILER_LINK_SECRET: "test-retailer-secret",
    RECEIPT_HMAC_SECRET: "test-receipt-secret",
    GROQ_API_KEY: "test-groq-key",
  };
  delete baseEnv.NEXT_PUBLIC_APP_URL;
  // With the tick secret removed the run MUST fail: the script prints
  // every check, names the fix, and exits 1 — deterministically, with
  // no dependence on whether the sandbox egress reaches Groq.
  const env = { ...baseEnv };
  delete env.AUTO_CALL_TICK_SECRET;
  let out = "";
  let code = -1;
  try {
    out = execFileSync("node", ["--import", "./tests/preflight-network.mjs", path.join(repoRoot, "scripts", "preflight.mjs")], {
      env,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    }).toString();
    code = 0;
  } catch (e) {
    const err = e as { status?: number; stdout?: string };
    code = err.status ?? -1;
    out = err.stdout ?? "";
  }
  assert.equal(code, 1, "a failing check must exit 1");
  assert.match(out, /\[FAIL\] Auto-call tick secret set/);
  assert.match(out, /Fix: Set AUTO_CALL_TICK_SECRET by hand in the Render dashboard/);
  assert.match(out, /\[PASS\] Sample accounts present and active/);
  assert.match(out, /\[PASS\] Seed loaded/);
  assert.match(out, /\[SKIP\] Live site awake/);
  assert.match(out, /1 check\(s\) FAIL/);
});
