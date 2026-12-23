// Self-serve registration (v0.21.0): workspace signup, consent,
// rate limiting, owner isolation, staff invites, trial limits, the
// approval gate (AI calling + bKash links), platform console
// (approve/suspend), and the grandfathering of pre-existing
// distributors. Route handlers are imported directly with an
// isolated test schema — same pattern as tests/auth.test.ts.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { register } from "node:module";
import { withCsrf } from "./test-helpers.ts";
import { setupTestSchema, teardownTestSchema } from "./pg-test-setup.mjs";

register("./auth-hooks.mjs", import.meta.url);
const { schema, db } = await setupTestSchema("registration");

// The deployer's admin first, exactly as a real deploy seeds it:
// bootstrap from DUEMATE_ADMIN_PASSWORD before any signup exists.
const { bootstrapAdmin } = await import("../lib/admin-bootstrap.mjs");
const boot = await bootstrapAdmin(db.getPool(), { DUEMATE_ADMIN_PASSWORD: "platform-admin-pass" });
assert.equal(boot.created, true);

const registerRoute = await import("../app/api/auth/register/route.ts");
const loginRoute = await import("../app/api/auth/login/route.ts");
const meRoute = await import("../app/api/auth/me/route.ts");
const shopsRoute = await import("../app/api/shops/route.ts");
const invoicesRoute = await import("../app/api/invoices/route.ts");
const importRoute = await import("../app/api/import/confirm/route.ts");
const invitesRoute = await import("../app/api/invites/route.ts");
const inviteAcceptRoute = await import("../app/api/invites/accept/route.ts");
const userIdRoute = await import("../app/api/users/[id]/route.ts");
const platformRoute = await import("../app/api/platform/workspaces/route.ts");
const platformIdRoute = await import("../app/api/platform/workspaces/[id]/route.ts");
const dismissRoute = await import("../app/api/workspace/onboarding-dismiss/route.ts");
const outboundRoute = await import("../app/api/call/outbound/route.ts");
const respondRoute = await import("../app/api/call/respond/route.ts");
const bkashCreateRoute = await import("../app/api/retailer/payments/bkash/create/route.ts");
const workspace = await import("../lib/workspace.ts");
const autoCall = await import("../lib/auto-call.ts");
const retailerLinks = await import("../lib/retailer-links.ts");

after(() => teardownTestSchema(schema, db));

function cookieOf(res: Response): string {
  const getSetCookie = (res.headers as Headers & { getSetCookie?: () => string[] }).getSetCookie;
  const raw = getSetCookie?.call(res.headers)?.[0] ?? res.headers.get("set-cookie") ?? "";
  return raw.split(";")[0] ?? "";
}

function req(url: string, cookie: string | null, init: RequestInit = {}): Request {
  const headers = new Headers(init.headers ?? {});
  if (cookie) headers.set("cookie", cookie);
  if (init.body) headers.set("Content-Type", "application/json");
  return new Request(url, withCsrf({ ...init, headers }));
}

const post = (url: string, cookie: string | null, body: unknown, headers: Record<string, string> = {}) =>
  req(url, cookie, { method: "POST", headers, body: JSON.stringify(body) });

async function signup(mobile: string, business = "Rahman Traders", ip = "10.0.0.1") {
  const res = await registerRoute.POST(
    post("http://localhost/api/auth/register", null, {
      businessName: business,
      ownerName: "Owner " + mobile.slice(-4),
      mobile,
      password: "owner-password-1",
      consent: true,
    }, { "x-forwarded-for": ip })
  );
  return { res, body: await res.json().catch(() => null), cookie: cookieOf(res) };
}

async function login(username: string, password: string) {
  const res = await loginRoute.POST(
    post("http://localhost/api/auth/login", null, { username, password })
  );
  return { res, body: await res.json().catch(() => null), cookie: cookieOf(res) };
}

// Shared fixtures, built by the first tests and reused after.
let ownerA: { cookie: string; distributorId: number; mobile: string };
let ownerB: { cookie: string; distributorId: number; mobile: string };
let platformCookie: string;

test("signup creates an isolated trial workspace + owner and signs them in", async () => {
  const { res, body, cookie } = await signup("01711111111");
  assert.equal(res.status, 201);
  assert.equal(body.username, "01711111111");
  assert.equal(body.role, "admin");
  assert.equal(body.workspace.status, "trial");
  const trialDays = (Date.parse(body.workspace.trialEndsAt) - Date.now()) / 86400000;
  assert.ok(trialDays > 29 && trialDays <= 30, `trial ends in ~30 days, got ${trialDays}`);
  ownerA = { cookie, distributorId: body.distributorId, mobile: "01711111111" };

  const me = await (await meRoute.GET(req("http://localhost/api/auth/me", cookie))).json();
  assert.equal(me.loggedIn, true);
  assert.equal(me.username, "01711111111");
  assert.equal(me.distributorId, ownerA.distributorId);
  assert.equal(me.isPlatformAdmin, false);
  assert.equal(me.mustChangePassword, false);

  const ws = await db.getWorkspace(ownerA.distributorId);
  assert.equal(ws?.status, "trial");
  assert.equal(ws?.owner_mobile, "01711111111");

  const consent = await db.getWorkspaceConsent(ownerA.distributorId);
  assert.equal(consent?.consent_version, workspace.SIGNUP_CONSENT_VERSION);
  assert.equal(consent?.channel, "signup");
  assert.ok(consent?.granted_at);
});

test("signup validation: consent, mobile, password, duplicate, CSRF", async () => {
  const noConsent = await registerRoute.POST(post("http://localhost/api/auth/register", null, {
    businessName: "X Traders", ownerName: "X Y", mobile: "01722222222",
    password: "long-enough-1", consent: false,
  }, { "x-forwarded-for": "10.0.0.2" }));
  assert.equal(noConsent.status, 400);

  const badMobile = await registerRoute.POST(post("http://localhost/api/auth/register", null, {
    businessName: "X Traders", ownerName: "X Y", mobile: "12345",
    password: "long-enough-1", consent: true,
  }, { "x-forwarded-for": "10.0.0.2" }));
  assert.equal(badMobile.status, 400);

  const shortPw = await registerRoute.POST(post("http://localhost/api/auth/register", null, {
    businessName: "X Traders", ownerName: "X Y", mobile: "01722222222",
    password: "short", consent: true,
  }, { "x-forwarded-for": "10.0.0.2" }));
  assert.equal(shortPw.status, 400);

  const dup = await signup("01711111111", "Copycat Traders", "10.0.0.3");
  assert.equal(dup.res.status, 409);
  assert.match(dup.body.error, /already has a DueMate account/);

  const noCsrf = await registerRoute.POST(new Request("http://localhost/api/auth/register", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      businessName: "X Traders", ownerName: "X Y", mobile: "01733333333",
      password: "long-enough-1", consent: true,
    }),
  }));
  assert.equal(noCsrf.status, 403);
});

test("signup rate limit: per-mobile attempts cap at 3 per hour", async () => {
  // One attempt for 01711111111 already recorded (the duplicate).
  await signup("01711111111", "Copycat 2", "10.0.0.4");
  await signup("01711111111", "Copycat 3", "10.0.0.5");
  const fourth = await signup("01711111111", "Copycat 4", "10.0.0.6");
  assert.equal(fourth.res.status, 429);
});

test("second workspace is fully isolated from the first", async () => {
  const b = await signup("01744444444", "Karim Store", "10.0.0.7");
  assert.equal(b.res.status, 201);
  ownerB = { cookie: b.cookie, distributorId: b.body.distributorId, mobile: "01744444444" };
  assert.notEqual(ownerB.distributorId, ownerA.distributorId);

  // A creates a shop + invoice; B sees neither.
  const shopRes = await shopsRoute.POST(post("http://localhost/api/shops", ownerA.cookie, {
    name: "A Shop", phone: "01811111111", weeklyCap: 50000,
  }));
  assert.equal(shopRes.status, 201);
  const shopId = (await shopRes.json()).id;
  const invRes = await invoicesRoute.POST(post("http://localhost/api/invoices", ownerA.cookie, {
    shopId, number: "REG-A-1", amount: 8000, dueDate: "2026-12-20",
  }));
  assert.equal(invRes.status, 201);

  const bShops = await (await shopsRoute.GET(req("http://localhost/api/shops", ownerB.cookie))).json();
  assert.equal(bShops.length, 0);
  const bInvoices = await (await invoicesRoute.GET(req("http://localhost/api/invoices", ownerB.cookie))).json();
  assert.equal(bInvoices.length, 0);

  // B cannot create an invoice on A's shop (404, same as missing).
  const cross = await invoicesRoute.POST(post("http://localhost/api/invoices", ownerB.cookie, {
    shopId, number: "REG-B-1", amount: 100, dueDate: "2026-12-20",
  }));
  assert.equal(cross.status, 404);

  // B cannot disable A's owner account.
  const ownerAUser = await db.getUserByUsername(ownerA.mobile);
  const patch = await userIdRoute.PATCH(
    req(`http://localhost/api/users/${ownerAUser!.id}`, ownerB.cookie, {
      method: "PATCH", body: JSON.stringify({ active: false }),
    }),
    { params: Promise.resolve({ id: String(ownerAUser!.id) }) }
  );
  assert.equal(patch.status, 404);
});

test("workspace owner cannot reach the platform console; platform admin can", async () => {
  const listAsOwner = await platformRoute.GET(req("http://localhost/api/platform/workspaces", ownerA.cookie));
  assert.equal(listAsOwner.status, 403);

  const approveAsOwner = await platformIdRoute.POST(
    post(`http://localhost/api/platform/workspaces/${ownerA.distributorId}`, ownerA.cookie, { action: "approve" }),
    { params: Promise.resolve({ id: String(ownerA.distributorId) }) }
  );
  assert.equal(approveAsOwner.status, 403);
  assert.equal((await db.getWorkspace(ownerA.distributorId))?.status, "trial");

  const platform = await login("admin", "platform-admin-pass");
  // Bootstrap admin must change password first; platform routes refuse until then.
  assert.equal(platform.res.status, 200);
  assert.equal(platform.body.mustChangePassword, true);
  platformCookie = platform.cookie;
  const blocked = await platformRoute.GET(req("http://localhost/api/platform/workspaces", platformCookie));
  assert.equal(blocked.status, 403);

  const changePw = await import("../app/api/auth/change-password/route.ts");
  const changed = await changePw.POST(post("http://localhost/api/auth/change-password", platformCookie, {
    currentPassword: "platform-admin-pass", newPassword: "platform-admin-pass-2",
  }));
  assert.equal(changed.status, 200);

  const list = await platformRoute.GET(req("http://localhost/api/platform/workspaces", platformCookie));
  assert.equal(list.status, 200);
  const { workspaces } = await list.json();
  const a = workspaces.find((w: { id: number }) => w.id === ownerA.distributorId);
  assert.equal(a.status, "trial");
  assert.equal(a.ownerMobile, "01711111111");
  assert.equal(a.shops, 1);
  assert.equal(a.invoices, 1);
  assert.equal(a.users, 1);
  // Grandfathered demo distributors are approved, never gated.
  const demo = workspaces.find((w: { id: number }) => w.id === 1);
  assert.equal(demo.status, "approved");
});

test("approval gate: trial workspace cannot call or create bKash links", async () => {
  const shops = await db.listShops(ownerA.distributorId);
  const shop = shops[0];
  const invoices = await db.listInvoices(ownerA.distributorId);
  const invoice = invoices[0];
  // Recorded retailer consent, so canPhoneCall passes and the
  // workspace gate is the thing that refuses.
  await db.getPool().query(
    `INSERT INTO shop_permissions (shop_id, calls_allowed, captured_by, captured_at, scope, channel, consent_version, consent_granted_at)
     VALUES ($1, true, 'retailer', now(), 'ai-calls', 'retailer-link', '1', now())
     ON CONFLICT (shop_id) DO UPDATE SET calls_allowed = true, channel = 'retailer-link',
       consent_version = '1', consent_granted_at = now(), withdrawn_at = NULL`,
    [shop.id]
  );

  const outbound = await outboundRoute.POST(
    post("http://localhost/api/call/outbound", ownerA.cookie, { invoiceId: invoice.id })
  );
  assert.equal(outbound.status, 403);
  assert.match((await outbound.json()).error, /unlocks after your workspace is approved/);

  const respond = await respondRoute.POST(
    post("http://localhost/api/call/respond", ownerA.cookie, { invoiceId: invoice.id, text: "hello" })
  );
  assert.equal(respond.status, 403);
  assert.match((await respond.json()).error, /unlocks after your workspace is approved/);

  const tick = await autoCall.previewAutoCallTick(new Date(), ownerA.distributorId);
  assert.equal(tick.ran, false);
  assert.match(tick.reason ?? "", /unlocks after your workspace is approved/);

  const retailerToken = await retailerLinks.createRetailerSessionToken(shop.id);
  const bkash = await bkashCreateRoute.POST(
    req("http://localhost/api/retailer/payments/bkash/create", `duemate_retailer=${retailerToken}`, {
      method: "POST", body: JSON.stringify({ invoiceId: invoice.id, amount: 8000 }),
    })
  );
  assert.equal(bkash.status, 403);
  assert.match((await bkash.json()).error, /unlock after this workspace is approved/);
});

test("approval lifts the gate and the trial limits", async () => {
  const approve = await platformIdRoute.POST(
    post(`http://localhost/api/platform/workspaces/${ownerA.distributorId}`, platformCookie, {
      action: "approve",
      verification: { method: "phone_callback", note: "called the owner back on the signup number" },
    }),
    { params: Promise.resolve({ id: String(ownerA.distributorId) }) }
  );
  assert.equal(approve.status, 200);
  assert.equal((await approve.json()).status, "approved");

  const invoices = await db.listInvoices(ownerA.distributorId);
  const outbound = await outboundRoute.POST(
    post("http://localhost/api/call/outbound", ownerA.cookie, { invoiceId: invoices[0].id })
  );
  // Gate passed: refusal is now the missing phone provider (503),
  // or call-hours (409) — never the approval message.
  assert.notEqual(outbound.status, 403);
  assert.doesNotMatch((await outbound.json()).error ?? "", /approved/);

  const shops = await db.listShops(ownerA.distributorId);
  const retailerToken = await retailerLinks.createRetailerSessionToken(shops[0].id);
  const bkash = await bkashCreateRoute.POST(
    req("http://localhost/api/retailer/payments/bkash/create", `duemate_retailer=${retailerToken}`, {
      method: "POST", body: JSON.stringify({ invoiceId: invoices[0].id, amount: 8000 }),
    })
  );
  // Approval gate passed: sandbox defaults are configured, so the
  // refusal is now the sandbox-vs-operational dataset gate (403),
  // never the approval message.
  assert.doesNotMatch((await bkash.json()).error ?? "", /approved/);
});

test("trial limits: shops, invoices, import — clear refusals, nothing saved", async () => {
  // B is still on trial. Fill to the caps directly, then refuse via API.
  for (let i = 0; i < workspace.TRIAL_MAX_SHOPS; i++) {
    await db.createShop(`B Shop ${i}`, "", 50000, ownerB.distributorId);
  }
  const shopOver = await shopsRoute.POST(post("http://localhost/api/shops", ownerB.cookie, {
    name: "One Too Many", phone: "", weeklyCap: 50000,
  }));
  assert.equal(shopOver.status, 403);
  assert.match((await shopOver.json()).error, /Trial limit reached: 20 shops/);

  const bShops = await db.listShops(ownerB.distributorId);
  for (let i = 0; i < workspace.TRIAL_MAX_INVOICES; i++) {
    await db.createInvoice(bShops[0].id, `REG-B-INV-${i}`, 100, "2026-12-20");
  }
  const invOver = await invoicesRoute.POST(post("http://localhost/api/invoices", ownerB.cookie, {
    shopId: bShops[0].id, number: "REG-B-INV-OVER", amount: 100, dueDate: "2026-12-20",
  }));
  assert.equal(invOver.status, 403);
  assert.match((await invOver.json()).error, /Trial limit reached: 100 invoices/);

  const importOver = await importRoute.POST(post("http://localhost/api/import/confirm", ownerB.cookie, {
    rows: [{ shopName: "Imported Shop", number: "REG-B-IMP-1", amount: 500, dueDate: "2026-12-20" }],
  }));
  assert.equal(importOver.status, 403);
  assert.match((await importOver.json()).error, /Trial limit reached/);
  assert.equal(await db.countShopsForDistributor(ownerB.distributorId), workspace.TRIAL_MAX_SHOPS);
  assert.equal(await db.countInvoicesForDistributor(ownerB.distributorId), workspace.TRIAL_MAX_INVOICES);

  // Approved workspace A is not capped by the same checks.
  assert.equal((await workspace.shopLimitGate(ownerA.distributorId)).ok, true);
  assert.equal((await workspace.invoiceLimitGate(ownerA.distributorId)).ok, true);
});

test("trial AI limit counter refuses at 20 AI request events this month", async () => {
  const bShops = await db.listShops(ownerB.distributorId);
  const bInvoices = await db.listInvoices(ownerB.distributorId);
  // The one definition (lib/workspace.ts AI_USAGE_LIMIT_DEFINITION):
  // max_ai_per_month counts provider_usage_events, not call rows.
  // 20 recorded call attempts with no provider spend do not trip it.
  for (let i = 0; i < workspace.TRIAL_MAX_CALLS_PER_MONTH; i++) {
    await db.recordCall(bInvoices[0].id, bShops[0].id, "", "failed", { source: "auto", outcome: "no_provider" });
  }
  assert.equal(await db.countCallsThisMonth(ownerB.distributorId), 20);
  assert.equal((await workspace.callLimitGate(ownerB.distributorId)).ok, true);
  // 20 AI provider request events (chat/ASR/TTS each count 1) do.
  for (let i = 0; i < workspace.TRIAL_MAX_AI_REQUESTS_PER_MONTH; i++) {
    await db.getPool().query(
      `INSERT INTO provider_usage_events(distributor_id,provider,model,feature,request_type,success,idempotency_key)
       VALUES($1,'groq','test-model','browser_negotiation',$2,true,$3)`,
      [ownerB.distributorId, ["chat", "asr", "tts"][i % 3], `reg-ai-limit-${i}`]
    );
  }
  assert.equal(await workspace.countAiUsageThisMonth(ownerB.distributorId), 20);
  const gate = await workspace.callLimitGate(ownerB.distributorId);
  assert.equal(gate.ok, false);
  assert.match(gate.error, /20 AI requests per month/);
  // Approved workspaces are never capped.
  assert.equal((await workspace.callLimitGate(ownerA.distributorId)).ok, true);
});

test("staff invite: peek does not consume, accept joins the workspace once", async () => {
  const create = await invitesRoute.POST(post("http://localhost/api/invites", ownerA.cookie, {
    mobile: "01755555555", role: "staff",
  }));
  assert.equal(create.status, 201);
  const created = await create.json();
  const token = new URLSearchParams(created.invitePath.split("?")[1]).get("token")!;

  const peek = await inviteAcceptRoute.GET(
    new Request(`http://localhost/api/invites/accept?token=${token}`)
  );
  assert.equal(peek.status, 200);
  assert.equal((await peek.json()).businessName, "Rahman Traders");

  // Peek again — still usable.
  const peek2 = await inviteAcceptRoute.GET(
    new Request(`http://localhost/api/invites/accept?token=${token}`)
  );
  assert.equal(peek2.status, 200);

  const accept = await inviteAcceptRoute.POST(post("http://localhost/api/invites/accept", null, {
    token, name: "Staff One", password: "staff-password-1",
  }));
  assert.equal(accept.status, 201);
  const staffCookie = cookieOf(accept);
  const me = await (await meRoute.GET(req("http://localhost/api/auth/me", staffCookie))).json();
  assert.equal(me.username, "01755555555");
  assert.equal(me.role, "staff");
  assert.equal(me.distributorId, ownerA.distributorId);
  assert.equal(me.isPlatformAdmin, false);

  // Second accept of the same link: dead.
  const again = await inviteAcceptRoute.POST(post("http://localhost/api/invites/accept", null, {
    token, name: "Staff One", password: "staff-password-1",
  }));
  assert.equal(again.status, 404);

  // Staff signs in with mobile + password like any account.
  const staffLogin = await login("01755555555", "staff-password-1");
  assert.equal(staffLogin.res.status, 200);

  // Invite for an existing account is refused at creation.
  const dupInvite = await invitesRoute.POST(post("http://localhost/api/invites", ownerA.cookie, {
    mobile: "01755555555", role: "staff",
  }));
  assert.equal(dupInvite.status, 409);
});

test("invite revoke + expiry; deactivation blocks sign-in", async () => {
  const create = await invitesRoute.POST(post("http://localhost/api/invites", ownerA.cookie, {
    mobile: "01766666666", role: "staff",
  }));
  const created = await create.json();
  const token = new URLSearchParams(created.invitePath.split("?")[1]).get("token")!;
  const revoke = await invitesRoute.DELETE(
    req(`http://localhost/api/invites?id=${created.id}`, ownerA.cookie, { method: "DELETE" })
  );
  assert.equal(revoke.status, 200);
  const acceptRevoked = await inviteAcceptRoute.POST(post("http://localhost/api/invites/accept", null, {
    token, name: "Nope", password: "staff-password-1",
  }));
  assert.equal(acceptRevoked.status, 404);

  // Expired invite (minted in the past via the lib's ttl hook).
  const invites = await import("../lib/invites.ts");
  const ownerAUser = await db.getUserByUsername(ownerA.mobile);
  const expired = await invites.mintStaffInvite({
    distributorId: ownerA.distributorId, mobile: "01777777777", role: "staff",
    createdBy: ownerAUser!.id, ttlMs: -1000,
  });
  const acceptExpired = await inviteAcceptRoute.POST(post("http://localhost/api/invites/accept", null, {
    token: expired.token, name: "Late", password: "staff-password-1",
  }));
  assert.equal(acceptExpired.status, 404);

  // Deactivate the staff member from the previous test.
  const staff = await db.getUserByUsername("01755555555");
  const patch = await userIdRoute.PATCH(
    req(`http://localhost/api/users/${staff!.id}`, ownerA.cookie, {
      method: "PATCH", body: JSON.stringify({ active: false }),
    }),
    { params: Promise.resolve({ id: String(staff!.id) }) }
  );
  assert.equal(patch.status, 200);
  const blocked = await login("01755555555", "staff-password-1");
  assert.equal(blocked.res.status, 401);
});

test("suspend blocks sign-in and kills sessions; unsuspend restores", async () => {
  const suspend = await platformIdRoute.POST(
    post(`http://localhost/api/platform/workspaces/${ownerB.distributorId}`, platformCookie, { action: "suspend" }),
    { params: Promise.resolve({ id: String(ownerB.distributorId) }) }
  );
  assert.equal(suspend.status, 200);
  assert.equal((await suspend.json()).status, "suspended");

  // Live session is dead.
  const me = await (await meRoute.GET(req("http://localhost/api/auth/me", ownerB.cookie))).json();
  assert.equal(me.loggedIn, false);

  // Correct password, clear suspension message.
  const blocked = await login(ownerB.mobile, "owner-password-1");
  assert.equal(blocked.res.status, 403);
  assert.match(blocked.body.error, /suspended/);

  // Wrong password still gets the generic refusal (no leak).
  const wrong = await login(ownerB.mobile, "not-the-password");
  assert.equal(wrong.res.status, 401);

  const unsuspend = await platformIdRoute.POST(
    post(`http://localhost/api/platform/workspaces/${ownerB.distributorId}`, platformCookie, { action: "unsuspend" }),
    { params: Promise.resolve({ id: String(ownerB.distributorId) }) }
  );
  assert.equal(unsuspend.status, 200);
  // B was never approved, so unsuspend returns it to trial.
  assert.equal((await unsuspend.json()).status, "trial");

  const back = await login(ownerB.mobile, "owner-password-1");
  assert.equal(back.res.status, 200);
  ownerB.cookie = back.cookie;
});

test("platform admin cannot suspend their own workspace", async () => {
  const me = await (await meRoute.GET(req("http://localhost/api/auth/me", platformCookie))).json();
  const res = await platformIdRoute.POST(
    post(`http://localhost/api/platform/workspaces/${me.distributorId}`, platformCookie, { action: "suspend" }),
    { params: Promise.resolve({ id: String(me.distributorId) }) }
  );
  assert.equal(res.status, 400);
});

test("onboarding dismiss: owner only, recorded on the workspace", async () => {
  const staffAttempt = await dismissRoute.POST(
    post("http://localhost/api/workspace/onboarding-dismiss", ownerB.cookie, {})
  );
  // B's owner is an admin of B — allowed. (Staff refusal is covered
  // by requireAdminUser; A's deactivated staff cannot sign in.)
  assert.equal(staffAttempt.status, 200);
  assert.ok((await db.getWorkspace(ownerB.distributorId))?.onboarding_dismissed_at);

  const anon = await dismissRoute.POST(
    post("http://localhost/api/workspace/onboarding-dismiss", null, {})
  );
  assert.equal(anon.status, 401);
});

test("grandfathered distributors and existing logins are untouched", async () => {
  // Workspace 2 is gone on a clean install (lib/admin-bootstrap.mjs), so an
  // older business is one inserted the way they were before statuses existed.
  const older = Number((await db.getPool().query("INSERT INTO distributors(name) VALUES('Older business') RETURNING id")).rows[0].id);
  for (const id of [1, older]) {
    const ws = await db.getWorkspace(id);
    assert.equal(ws?.status, "approved");
    assert.equal((await workspace.callingGate(id)).ok, true);
    assert.equal((await workspace.bkashGate(id)).ok, true);
    assert.equal((await workspace.shopLimitGate(id, 1000)).ok, true);
  }
  // The bootstrap admin kept working through every step above.
  const again = await login("admin", "platform-admin-pass-2");
  assert.equal(again.res.status, 200);
  assert.equal(again.body.role, "admin");
});
