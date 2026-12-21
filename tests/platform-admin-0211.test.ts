// v0.21.1 — platform-admin privilege correction, auditable workspace
// decisions, unverified-contact model (number release), atomic signup
// rate limiting with trusted-proxy IP parsing, and the approval gate on
// the speech routes. Two parts:
//   1. An UPGRADE test: a database migrated to 0011 with two distributors
//      and several distributor-scoped admins, then migrated to 0012 —
//      exactly who keeps platform authority.
//   2. Route-level authorization on a fully migrated schema.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { register } from "node:module";
import pg from "pg";
import { withCsrf } from "./test-helpers.ts";
import { setupTestSchema, teardownTestSchema } from "./pg-test-setup.mjs";
import { createTestSchema, dropTestSchema, testDatabaseUrl } from "./pg-isolated-schema.mjs";
import { runMigrations } from "../scripts/migrate.mjs";

register("./auth-hooks.mjs", import.meta.url);

// ---------------------------------------------------------------- part 1
async function upgradeFixture(envOverride: string | undefined) {
  const schema = await createTestSchema("pa_upgrade", 11);
  const pool = new pg.Pool({ connectionString: testDatabaseUrl(), max: 2, options: `-c search_path=${schema}` });
  const ins = (u: string, role: string, d: number) =>
    pool.query(
      "INSERT INTO users (username, password_hash, role, distributor_id, password_changed_at) VALUES ($1,'x:y',$2,$3,now()) RETURNING id",
      [u, role, d]
    );
  // State BEFORE 0011, reproduced after it: 0011 already ran inside count=11,
  // so re-apply its blanket grant to the accounts that existed at upgrade.
  await ins("admin", "admin", 1);
  await ins("owner-d1", "admin", 1);
  await ins("owner-d2", "admin", 2);
  await ins("staff-d2", "staff", 2);
  await pool.query("UPDATE users SET is_platform_admin = true WHERE role = 'admin'");
  const before = (await pool.query("SELECT username FROM users WHERE is_platform_admin ORDER BY username")).rows.map(
    (r) => r.username
  );
  const prev = process.env.DUEMATE_PLATFORM_ADMIN_USERNAMES;
  if (envOverride === undefined) delete process.env.DUEMATE_PLATFORM_ADMIN_USERNAMES;
  else process.env.DUEMATE_PLATFORM_ADMIN_USERNAMES = envOverride;
  try {
    await runMigrations({ databaseUrl: testDatabaseUrl(), schema });
  } finally {
    if (prev === undefined) delete process.env.DUEMATE_PLATFORM_ADMIN_USERNAMES;
    else process.env.DUEMATE_PLATFORM_ADMIN_USERNAMES = prev;
  }
  const afterRows = (await pool.query("SELECT username FROM users WHERE is_platform_admin ORDER BY username")).rows.map(
    (r) => r.username
  );
  const audit = (await pool.query("SELECT username, action, actor FROM platform_admin_audit ORDER BY username")).rows;
  return { schema, pool, before, after: afterRows, audit };
}

test("upgrade: 0011 granted platform authority to every distributor-scoped admin; 0012 keeps only the bootstrap admin", async () => {
  const f = await upgradeFixture(undefined);
  try {
    assert.deepEqual(f.before, ["admin", "owner-d1", "owner-d2"], "the 0011 defect is reproduced");
    assert.deepEqual(f.after, ["admin"]);
    assert.deepEqual(
      f.audit.map((a) => `${a.username}:${a.action}`),
      ["admin:retained", "owner-d1:revoked", "owner-d2:revoked"]
    );
    assert.ok(f.audit.every((a) => a.actor === "migration:0012"));
    const staff = (await f.pool.query("SELECT role, distributor_id, is_platform_admin FROM users WHERE username='staff-d2'")).rows[0];
    assert.equal(staff.role, "staff");
    assert.equal(staff.distributor_id, 2);
    assert.equal(staff.is_platform_admin, false);
    // Tenant roles are untouched: the revoked owners are still admins of their own distributor.
    const owners = (await f.pool.query("SELECT username, role, distributor_id FROM users WHERE username LIKE 'owner-%' ORDER BY username")).rows;
    assert.deepEqual(owners.map((o) => `${o.username}:${o.role}:${o.distributor_id}`), ["owner-d1:admin:1", "owner-d2:admin:2"]);
    // The audit trail is append-only.
    await assert.rejects(f.pool.query("UPDATE platform_admin_audit SET action='granted'"), /append-only/);
    await assert.rejects(f.pool.query("DELETE FROM platform_admin_audit"), /append-only/);
  } finally {
    await f.pool.end();
    await dropTestSchema(f.schema);
  }
});

test("upgrade: an explicitly designated platform admin (DUEMATE_PLATFORM_ADMIN_USERNAMES) is retained and audited", async () => {
  const f = await upgradeFixture("owner-d2, not a valid name; DROP");
  try {
    assert.deepEqual(f.after, ["admin", "owner-d2"]);
    assert.deepEqual(
      f.audit.map((a) => `${a.username}:${a.action}`),
      ["admin:retained", "owner-d1:revoked", "owner-d2:retained"]
    );
  } finally {
    await f.pool.end();
    await dropTestSchema(f.schema);
  }
});

// ---------------------------------------------------------------- part 2
const { schema, db } = await setupTestSchema("platform_admin");
after(() => teardownTestSchema(schema, db));
const { bootstrapAdmin } = await import("../lib/admin-bootstrap.mjs");
assert.equal((await bootstrapAdmin(db.getPool(), { DUEMATE_ADMIN_PASSWORD: "platform-admin-pass" })).created, true);

const registerRoute = await import("../app/api/auth/register/route.ts");
const loginRoute = await import("../app/api/auth/login/route.ts");
const changePw = await import("../app/api/auth/change-password/route.ts");
const shopsRoute = await import("../app/api/shops/route.ts");
const platformRoute = await import("../app/api/platform/workspaces/route.ts");
const platformIdRoute = await import("../app/api/platform/workspaces/[id]/route.ts");
const asrRoute = await import("../app/api/call/asr/route.ts");
const ttsRoute = await import("../app/api/call/tts/route.ts");
const { clientIpFromHeaders } = await import("../lib/client-ip.ts");
const { hashPassword } = await import("../lib/auth.ts");

function cookieOf(res: Response): string {
  const g = (res.headers as Headers & { getSetCookie?: () => string[] }).getSetCookie;
  return (g?.call(res.headers)?.[0] ?? res.headers.get("set-cookie") ?? "").split(";")[0] ?? "";
}
function req(url: string, cookie: string | null, init: RequestInit = {}): Request {
  const headers = new Headers(init.headers ?? {});
  if (cookie) headers.set("cookie", cookie);
  if (init.body && typeof init.body === "string") headers.set("Content-Type", "application/json");
  return new Request(url, withCsrf({ ...init, headers }));
}
const post = (url: string, cookie: string | null, body: unknown, headers: Record<string, string> = {}) =>
  req(url, cookie, { method: "POST", headers, body: JSON.stringify(body) });
const ctx = (id: number) => ({ params: Promise.resolve({ id: String(id) }) });

async function signup(mobile: string, ip: string, business = "Test Traders") {
  const res = await registerRoute.POST(
    post("http://localhost/api/auth/register", null, {
      businessName: business, ownerName: "Owner Name", mobile, password: "owner-password-1", consent: true,
    }, { "x-forwarded-for": ip })
  );
  return { res, body: await res.json().catch(() => null), cookie: cookieOf(res) };
}
async function login(username: string, password: string) {
  const res = await loginRoute.POST(post("http://localhost/api/auth/login", null, { username, password }));
  return { res, cookie: cookieOf(res), body: await res.json().catch(() => null) };
}

// Platform admin signs in and sets a password (bootstrap forces a change).
let platformCookie = (await login("admin", "platform-admin-pass")).cookie;
{
  const r = await changePw.POST(post("http://localhost/api/auth/change-password", platformCookie, {
    currentPassword: "platform-admin-pass", newPassword: "platform-admin-pass-2",
  }));
  assert.ok(r.status < 300, `change-password ${r.status}`);
  platformCookie = (await login("admin", "platform-admin-pass-2")).cookie;
}
// A distributor-scoped admin of distributor 2 that is NOT a platform admin
// (the account migration 0011 would have promoted).
await db.getPool().query(
  "INSERT INTO users (username, password_hash, role, distributor_id, password_changed_at) VALUES ('owner-d2', $1, 'admin', 2, now())",
  [hashPassword("tenant-admin-pass")]
);
const tenantAdminCookie = (await login("owner-d2", "tenant-admin-pass")).cookie;

const a = await signup("01810000001", "10.1.0.1", "Alpha Traders");
const b = await signup("01810000002", "10.1.0.2", "Beta Traders");
assert.equal(a.res.status, 201);
assert.equal(b.res.status, 201);
assert.deepEqual(a.body.contact, { mobile: "01810000001", verified: false }, "a typed number is never reported as verified");

test("ordinary workspace admins cannot list, inspect, approve, suspend or unsuspend other workspaces", async () => {
  for (const cookie of [a.cookie, tenantAdminCookie]) {
    assert.equal((await platformRoute.GET(req("http://localhost/api/platform/workspaces", cookie))).status, 403);
    assert.equal(
      (await platformIdRoute.GET(req(`http://localhost/api/platform/workspaces/${b.body.distributorId}`, cookie), ctx(b.body.distributorId))).status,
      403
    );
    for (const action of ["approve", "suspend", "unsuspend", "release_mobile"]) {
      const r = await platformIdRoute.POST(
        post(`http://localhost/api/platform/workspaces/${b.body.distributorId}`, cookie, {
          action, reason: "attempted escalation", verification: { method: "in_person", note: "fake approval" },
        }),
        ctx(b.body.distributorId)
      );
      assert.equal(r.status, 403, `${action} must be refused`);
    }
  }
  const ws = await db.getWorkspace(b.body.distributorId);
  assert.equal(ws?.status, "trial", "nothing changed");
  const events = await db.listWorkspaceEvents(b.body.distributorId);
  assert.equal(events.length, 0);
});

test("platform admin: approval requires a verification record and is audited with the actor", async () => {
  const noRecord = await platformIdRoute.POST(
    post(`http://localhost/api/platform/workspaces/${a.body.distributorId}`, platformCookie, { action: "approve" }),
    ctx(a.body.distributorId)
  );
  assert.equal(noRecord.status, 400);
  assert.match((await noRecord.json()).error, /verification record/);
  assert.equal((await db.getWorkspace(a.body.distributorId))?.status, "trial");

  const ok = await platformIdRoute.POST(
    post(`http://localhost/api/platform/workspaces/${a.body.distributorId}`, platformCookie, {
      action: "approve", verification: { method: "phone_callback", note: "Called 01810000001, spoke to the owner" },
    }),
    ctx(a.body.distributorId)
  );
  assert.equal(ok.status, 200);
  const okBody = await ok.json();
  assert.equal(okBody.status, "approved");
  assert.equal(okBody.ownerContactVerified, true);

  const again = await platformIdRoute.POST(
    post(`http://localhost/api/platform/workspaces/${a.body.distributorId}`, platformCookie, {
      action: "approve", verification: { method: "in_person", note: "second approval attempt" },
    }),
    ctx(a.body.distributorId)
  );
  assert.equal(again.status, 409);

  const events = await (await platformIdRoute.GET(
    req(`http://localhost/api/platform/workspaces/${a.body.distributorId}`, platformCookie), ctx(a.body.distributorId)
  )).json();
  assert.equal(events.events.length, 1);
  assert.equal(events.events[0].action, "approve");
  assert.equal(events.events[0].actor_username, "admin");
  assert.equal(events.events[0].from_status, "trial");
  const v = (await db.getPool().query("SELECT method, note FROM workspace_verifications WHERE distributor_id=$1", [a.body.distributorId])).rows;
  assert.deepEqual(v, [{ method: "phone_callback", note: "Called 01810000001, spoke to the owner" }]);
  await assert.rejects(db.getPool().query("DELETE FROM workspace_verifications"), /append-only/);
  await assert.rejects(db.getPool().query("UPDATE workspace_status_events SET reason='x'"), /append-only/);

  const list = await (await platformRoute.GET(req("http://localhost/api/platform/workspaces", platformCookie))).json();
  const rowA = list.workspaces.find((w: { id: number }) => w.id === a.body.distributorId);
  const rowB = list.workspaces.find((w: { id: number }) => w.id === b.body.distributorId);
  assert.equal(rowA.ownerContactVerified, true);
  assert.equal(rowB.ownerContactVerified, false);
});

test("platform admin cannot use ordinary tenant routes to read another workspace", async () => {
  const shop = await shopsRoute.POST(post("http://localhost/api/shops", b.cookie, { name: "Beta Corner Store", phone: "01910000009", weeklyCap: 1000 }));
  assert.ok(shop.status === 201 || shop.status === 200, `shop create ${shop.status}`);
  const asPlatform = await (await shopsRoute.GET(req("http://localhost/api/shops", platformCookie))).json();
  const names = JSON.stringify(asPlatform);
  assert.doesNotMatch(names, /Beta Corner Store/);
  const asOwnerB = JSON.stringify(await (await shopsRoute.GET(req("http://localhost/api/shops", b.cookie))).json());
  assert.match(asOwnerB, /Beta Corner Store/);
  const asOwnerA = JSON.stringify(await (await shopsRoute.GET(req("http://localhost/api/shops", a.cookie))).json());
  assert.doesNotMatch(asOwnerA, /Beta Corner Store/);
});

test("squatted number: a platform admin can release an unverified workspace's number so the real holder can register", async () => {
  const squat = await signup("01810000077", "10.1.0.77", "Squatter Ltd");
  assert.equal(squat.res.status, 201);
  const genuineFirst = await signup("01810000077", "10.1.0.78", "Real Owner Traders");
  assert.equal(genuineFirst.res.status, 409);
  assert.match(genuineFirst.body.error, /unverified account can be released/);

  const noReason = await platformIdRoute.POST(
    post(`http://localhost/api/platform/workspaces/${squat.body.distributorId}`, platformCookie, { action: "release_mobile" }),
    ctx(squat.body.distributorId)
  );
  assert.equal(noReason.status, 400);

  const released = await platformIdRoute.POST(
    post(`http://localhost/api/platform/workspaces/${squat.body.distributorId}`, platformCookie, {
      action: "release_mobile", reason: "Holder of 01810000077 called in; trade licence checked",
    }),
    ctx(squat.body.distributorId)
  );
  assert.equal(released.status, 200);
  assert.equal((await released.json()).status, "suspended");
  // The squatter's session ended and the number no longer signs in.
  assert.equal((await shopsRoute.GET(req("http://localhost/api/shops", squat.cookie))).status, 401);
  assert.notEqual((await login("01810000077", "owner-password-1")).res.status, 200);
  // Nothing was deleted: the workspace and the moved account still exist.
  const moved = (await db.getPool().query("SELECT username FROM users WHERE distributor_id=$1", [squat.body.distributorId])).rows;
  assert.equal(moved.length, 1);
  assert.match(moved[0].username, /^released-\d+-01810000077$/);

  const genuine = await signup("01810000077", "10.1.0.79", "Real Owner Traders");
  assert.equal(genuine.res.status, 201);

  // An approved (verified) workspace's number can never be released.
  const refuse = await platformIdRoute.POST(
    post(`http://localhost/api/platform/workspaces/${a.body.distributorId}`, platformCookie, {
      action: "release_mobile", reason: "should be refused",
    }),
    ctx(a.body.distributorId)
  );
  assert.equal(refuse.status, 409);
});

test("signup rate limit is atomic: 12 simultaneous attempts from one address admit exactly 5", async () => {
  const results = await Promise.all(
    Array.from({ length: 12 }, (_, i) => signup(`0182000${String(i).padStart(4, "0")}`, "10.2.0.1"))
  );
  const statuses = results.map((r) => r.res.status);
  assert.equal(statuses.filter((s) => s === 201).length, 5, statuses.join(","));
  assert.equal(statuses.filter((s) => s === 429).length, 7);
});

test("signup rate limit: a client-written X-Forwarded-For entry cannot mint fresh addresses", async () => {
  const statuses: number[] = [];
  for (let i = 0; i < 7; i++) {
    // The proxy appends the real address (10.3.0.1) after whatever the client sent.
    const r = await signup(`0183000${String(i).padStart(4, "0")}`, `203.0.113.${i}, 10.3.0.1`);
    statuses.push(r.res.status);
  }
  assert.deepEqual(statuses, [201, 201, 201, 201, 201, 429, 429]);
});

test("client IP parsing trusts only the configured proxy hops", () => {
  const h = (v: string) => new Headers({ "x-forwarded-for": v });
  assert.equal(clientIpFromHeaders(h("1.1.1.1, 10.0.0.9"), 1), "10.0.0.9");
  assert.equal(clientIpFromHeaders(h("1.1.1.1, 10.0.0.9, 172.16.0.1"), 2), "10.0.0.9");
  assert.equal(clientIpFromHeaders(h("10.0.0.9"), 0), "", "hops=0 ignores the header");
  assert.equal(clientIpFromHeaders(h("not-an-ip"), 1), "");
  assert.equal(clientIpFromHeaders(new Headers(), 1), "");
  assert.equal(clientIpFromHeaders(h("2001:db8::1"), 1), "2001:db8::1");
});

test("speech routes (ASR, TTS) are behind the approval gate: an unapproved trial workspace is refused before any provider call", async () => {
  const asr = await asrRoute.POST(req("http://localhost/api/call/asr", b.cookie, { method: "POST", body: new FormData() }));
  assert.equal(asr.status, 403);
  assert.match((await asr.json()).error, /unlocks after your workspace is approved/);
  const tts = await ttsRoute.POST(post("http://localhost/api/call/tts", b.cookie, { text: "হ্যালো" }));
  assert.equal(tts.status, 403);
  assert.match((await tts.json()).error, /unlocks after your workspace is approved/);
});

test("suspension is audited and ends sessions; unsuspend returns a never-approved workspace to trial", async () => {
  const s = await platformIdRoute.POST(
    post(`http://localhost/api/platform/workspaces/${b.body.distributorId}`, platformCookie, { action: "suspend", reason: "test" }),
    ctx(b.body.distributorId)
  );
  assert.equal(s.status, 200);
  assert.equal((await shopsRoute.GET(req("http://localhost/api/shops", b.cookie))).status, 401);
  const u = await platformIdRoute.POST(
    post(`http://localhost/api/platform/workspaces/${b.body.distributorId}`, platformCookie, { action: "unsuspend" }),
    ctx(b.body.distributorId)
  );
  assert.equal((await u.json()).status, "trial");
  const actions = (await db.listWorkspaceEvents(b.body.distributorId)).map((e) => `${e.action}:${e.from_status}->${e.to_status}`);
  assert.deepEqual(actions, ["suspend:trial->suspended", "unsuspend:suspended->trial"]);
});

test("invoice numbers are unique per workspace: another tenant's number is neither refused nor revealed (migration 0013)", async () => {
  const invoicesRoute = await import("../app/api/invoices/route.ts");
  const importRoute = await import("../app/api/import/confirm/route.ts");
  const c = await signup("01810000123", "10.4.0.1", "Gamma Traders");
  const d = await signup("01810000124", "10.4.0.2", "Delta Traders");
  const mkShop = async (cookie: string, name: string) =>
    (await (await shopsRoute.POST(post("http://localhost/api/shops", cookie, { name, phone: "", weeklyCap: 1000 }))).json()).id as number;
  const shopC = await mkShop(c.cookie, "Gamma Shop");
  const shopD = await mkShop(d.cookie, "Delta Shop");
  const mkInv = (cookie: string, shopId: number, number: string) =>
    invoicesRoute.POST(post("http://localhost/api/invoices", cookie, { shopId, number, amount: 1000, dueDate: "2026-12-20" }));
  assert.equal((await mkInv(c.cookie, shopC, "INV-001")).status, 201);
  assert.equal((await mkInv(d.cookie, shopD, "INV-001")).status, 201, "another workspace may use the same number");
  const dup = await mkInv(c.cookie, shopC, "INV-001");
  assert.equal(dup.status, 409);
  assert.match((await dup.json()).error, /^You already have an invoice with this number\.$/);
  // Khata import in D of a number only C uses is created, not skipped.
  const imp = await importRoute.POST(post("http://localhost/api/import/confirm", d.cookie, {
    rows: [{ shopName: "Delta Shop", number: "INV-777", amount: 500, dueDate: "2026-12-21" }],
  }));
  assert.equal((await mkInv(c.cookie, shopC, "INV-777")).status, 201);
  const imp2 = await importRoute.POST(post("http://localhost/api/import/confirm", d.cookie, {
    rows: [{ shopName: "Delta Shop", number: "INV-001", amount: 500, dueDate: "2026-12-21" }],
  }));
  const impBody = JSON.stringify(await imp.json());
  const imp2Body = JSON.stringify(await imp2.json());
  assert.ok(imp.status < 300, impBody);
  assert.doesNotMatch(impBody, /already exists/);
  assert.match(imp2Body, /INV-001 already exists/, "its own duplicate is still skipped, never overwritten");
  const rows = (await db.getPool().query("SELECT distributor_id, number FROM invoices WHERE number IN ('INV-001','INV-777') ORDER BY distributor_id, number")).rows;
  assert.deepEqual(rows.map((r) => `${r.distributor_id === c.body.distributorId ? "C" : "D"}:${r.number}`), ["C:INV-001", "C:INV-777", "D:INV-001", "D:INV-777"]);
});
