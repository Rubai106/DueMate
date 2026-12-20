// v0.11.8, gap 3: escalations get an assignee and a notification.
// The assignee must name an ACTIVE staff/admin account; the
// notification is the dashboard channel — the assignee sees the case
// in their "Assigned to you" list. No external send is claimed:
// staff accounts hold no phone number and no SMS/push provider is
// wired, so the response says exactly where the assignee sees it.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { register } from "node:module";
import { mkdtempSync } from "node:fs";
import { removeTestDir, withCsrf } from "./test-helpers.ts";
import { tmpdir } from "node:os";
import path from "node:path";
import { setupTestSchema, teardownTestSchema } from "./pg-test-setup.mjs";

register("./auth-hooks.mjs", import.meta.url);
const { schema, db } = await setupTestSchema("escalations_assign");


const auth = await import("../lib/auth.ts");
const escalateRoute = await import("../app/api/escalations/route.ts");
const assignRoute = await import("../app/api/escalations/assign/route.ts");
const loginRoute = await import("../app/api/auth/login/route.ts");

after(async () => {
  await teardownTestSchema(schema, db);
});

const bossId = await db.createUser("boss", auth.hashPassword("bosspass1"), "admin");
await db.setUserPassword(bossId, auth.hashPassword("bosspass1"), new Date().toISOString());
const rahimId = await db.createUser("rahim", auth.hashPassword("rahimpass1"), "staff");
await db.setUserPassword(rahimId, auth.hashPassword("rahimpass1"), new Date().toISOString());
const karimId = await db.createUser("karim", auth.hashPassword("karimpass1"), "staff");
await db.setUserPassword(karimId, auth.hashPassword("karimpass1"), new Date().toISOString());
await db.setUserActive(karimId, false);

const shop = await db.createShop("Escalation Shop", "01710000029", 50000);
const invoice = await db.createInvoice(shop, "INV-E1", 10000, "2026-12-20");
// One open escalation per bill: a second escalate on the same invoice
// is a 409 ("already with a person"), so each case that creates a case
// gets its own invoice instead of reusing the first test's.
let invoiceSeq = 1;
const freshInvoice = () => db.createInvoice(shop, `INV-E${++invoiceSeq}`, 10000, "2026-12-20");

function cookieOf(res: Response): string | null {
  const getSetCookie = (res.headers as Headers & { getSetCookie?: () => string[] }).getSetCookie;
  const raw = getSetCookie?.call(res.headers)?.[0] ?? res.headers.get("set-cookie") ?? "";
  return raw.split(";")[0] || null;
}

async function bossSession(): Promise<string> {
  const res = await loginRoute.POST(
    new Request("http://localhost/api/auth/login", withCsrf( {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ username: "boss", password: "bosspass1" }),
    }))
  );
  assert.equal(res.status, 200, "fixture login as boss must succeed");
  return cookieOf(res)!;
}

async function postJson(
  handler: (req: Request) => Promise<Response>,
  url: string,
  cookie: string | null,
  body: Record<string, unknown>
): Promise<{ res: Response; body: Record<string, unknown> }> {
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (cookie) headers.cookie = cookie;
  const res = await handler(new Request(url, withCsrf( { method: "POST", headers, body: JSON.stringify(body) })));
  return { res, body: (await res.json()) as Record<string, unknown> };
}

test("gap3: escalation with an assignee stores it and names the dashboard notify", async () => {
  const cookie = await bossSession();
  const { res, body } = await postJson(
    escalateRoute.POST as (req: Request) => Promise<Response>,
    "http://localhost/api/escalations",
    cookie,
    { invoiceId: invoice, summary: "Retailer claims double charge", assignee: "rahim" }
  );
  assert.equal(res.status, 201, `escalate must work: ${JSON.stringify(body)}`);
  assert.equal(body.assignee, "rahim");
  const notify = body.notify as { channel: string; assignee: string | null; message: string };
  assert.equal(notify.channel, "dashboard");
  assert.equal(notify.assignee, "rahim");
  assert.match(notify.message, /Assigned to you/);
  const stored = (await db.listEscalations()).find((e) => e.id === Number(body.id));
  assert.equal(stored?.assignee, "rahim", "assignee is stored on the row");
});

test("gap3: unknown or disabled assignee is 400 and stores nothing", async () => {
  const cookie = await bossSession();
  const before = (await db.listEscalations()).length;
  const inv = await freshInvoice();
  const ghost = await postJson(
    escalateRoute.POST as (req: Request) => Promise<Response>,
    "http://localhost/api/escalations",
    cookie,
    { invoiceId: inv, summary: "Ghost handoff", assignee: "nobody" }
  );
  assert.equal(ghost.res.status, 400);
  assert.match(String(ghost.body.error), /no staff account named/);
  const disabled = await postJson(
    escalateRoute.POST as (req: Request) => Promise<Response>,
    "http://localhost/api/escalations",
    cookie,
    { invoiceId: inv, summary: "Disabled handoff", assignee: "karim" }
  );
  assert.equal(disabled.res.status, 400);
  assert.match(String(disabled.body.error), /disabled/);
  assert.equal((await db.listEscalations()).length, before, "rejected escalations store nothing");
});

test("gap3: no assignee means unassigned and visible to all staff", async () => {
  const cookie = await bossSession();
  const { res, body } = await postJson(
    escalateRoute.POST as (req: Request) => Promise<Response>,
    "http://localhost/api/escalations",
    cookie,
    { invoiceId: await freshInvoice(), summary: "Nobody owns this yet" }
  );
  assert.equal(res.status, 201);
  assert.equal(body.assignee, "");
  const notify = body.notify as { channel: string; assignee: string | null; message: string };
  assert.equal(notify.channel, "dashboard");
  assert.equal(notify.assignee, null);
  assert.match(notify.message, /Unassigned/);
  assert.equal((await db.listEscalations()).find((e) => e.id === Number(body.id))?.assignee, "");
});

test("gap3: reassign moves the case, clearing returns it to unassigned", async () => {
  const cookie = await bossSession();
  const inv = await freshInvoice();
  const created = await postJson(
    escalateRoute.POST as (req: Request) => Promise<Response>,
    "http://localhost/api/escalations",
    cookie,
    { invoiceId: inv, summary: "Needs a second pair of eyes" }
  );
  assert.equal(created.res.status, 201, `escalate must work: ${JSON.stringify(created.body)}`);
  const duplicate = await postJson(
    escalateRoute.POST as (req: Request) => Promise<Response>,
    "http://localhost/api/escalations",
    cookie,
    { invoiceId: inv, summary: "Same bill again" }
  );
  assert.equal(duplicate.res.status, 409, "a bill already with a person cannot be escalated again");
  assert.match(String(duplicate.body.error), /already with a person/);
  const id = Number(created.body.id);
  const moved = await postJson(
    assignRoute.POST as (req: Request) => Promise<Response>,
    "http://localhost/api/escalations/assign",
    cookie,
    { escalationId: id, assignee: "rahim" }
  );
  assert.equal(moved.res.status, 200, `reassign must work: ${JSON.stringify(moved.body)}`);
  assert.equal(moved.body.assignee, "rahim");
  assert.equal((await db.listEscalations()).find((e) => e.id === id)?.assignee, "rahim");
  const cleared = await postJson(
    assignRoute.POST as (req: Request) => Promise<Response>,
    "http://localhost/api/escalations/assign",
    cookie,
    { escalationId: id, assignee: "" }
  );
  assert.equal(cleared.res.status, 200);
  assert.equal(cleared.body.assignee, "");
  assert.equal((await db.listEscalations()).find((e) => e.id === id)?.assignee, "");
});

test("gap3: assign refuses unknown people and missing cases, and needs a session", async () => {
  const cookie = await bossSession();
  const created = await postJson(
    escalateRoute.POST as (req: Request) => Promise<Response>,
    "http://localhost/api/escalations",
    cookie,
    { invoiceId: await freshInvoice(), summary: "Assign guards" }
  );
  assert.equal(created.res.status, 201, `escalate must work: ${JSON.stringify(created.body)}`);
  const id = Number(created.body.id);
  const ghost = await postJson(
    assignRoute.POST as (req: Request) => Promise<Response>,
    "http://localhost/api/escalations/assign",
    cookie,
    { escalationId: id, assignee: "nobody" }
  );
  assert.equal(ghost.res.status, 400);
  const missing = await postJson(
    assignRoute.POST as (req: Request) => Promise<Response>,
    "http://localhost/api/escalations/assign",
    cookie,
    { escalationId: 99999, assignee: "rahim" }
  );
  assert.equal(missing.res.status, 404);
  const noAuth = await postJson(
    assignRoute.POST as (req: Request) => Promise<Response>,
    "http://localhost/api/escalations/assign",
    null,
    { escalationId: id, assignee: "rahim" }
  );
  assert.equal(noAuth.res.status, 401);
  const noAuthCreate = await postJson(
    escalateRoute.POST as (req: Request) => Promise<Response>,
    "http://localhost/api/escalations",
    null,
    { invoiceId: await freshInvoice(), summary: "No session" }
  );
  assert.equal(noAuthCreate.res.status, 401);
});
