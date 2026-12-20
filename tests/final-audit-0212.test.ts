// v0.21.2 — regression tests for the final-audit findings B1–B16
// (CONGRESS/final-audit/ISSUES.md). Each test names the finding it pins.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { register } from "node:module";
import { readFileSync } from "node:fs";
import path from "node:path";
import { withCsrf } from "./test-helpers.ts";
import { setupTestSchema, teardownTestSchema } from "./pg-test-setup.mjs";

register("./auth-hooks.mjs", import.meta.url);
const { schema, db } = await setupTestSchema("final_audit");
after(() => teardownTestSchema(schema, db));

const { interpretTurn } = await import("../lib/browser-turns.ts");
const { commitmentReadBack, commitmentRecorded } = await import("../lib/readback.ts");
const { physicalDispatchEnabled } = await import("../lib/dispatch.ts");
const registerRoute = await import("../app/api/auth/register/route.ts");
const loginRoute = await import("../app/api/auth/login/route.ts");
const changePw = await import("../app/api/auth/change-password/route.ts");
const invitesRoute = await import("../app/api/invites/route.ts");
const inviteAccept = await import("../app/api/invites/accept/route.ts");
const userIdRoute = await import("../app/api/users/[id]/route.ts");
const shopsRoute = await import("../app/api/shops/route.ts");
const importRoute = await import("../app/api/import/confirm/route.ts");
const src = (p: string) => readFileSync(path.join(process.cwd(), p), "utf8");

function cookieOf(res: Response): string {
  const g = (res.headers as Headers & { getSetCookie?: () => string[] }).getSetCookie;
  return (g?.call(res.headers)?.[0] ?? res.headers.get("set-cookie") ?? "").split(";")[0] ?? "";
}
const post = (url: string, cookie: string | null, body: unknown, method = "POST", headers: Record<string, string> = {}) => {
  const h = new Headers(headers);
  if (cookie) h.set("cookie", cookie);
  h.set("Content-Type", "application/json");
  return new Request(url, withCsrf({ method, headers: h, body: JSON.stringify(body) }));
};
const get = (url: string, cookie: string) => new Request(url, withCsrf({ headers: { cookie } }));
async function signup(mobile: string, ip: string, business: string) {
  const res = await registerRoute.POST(post("http://localhost/api/auth/register", null, {
    businessName: business, ownerName: "Owner " + mobile.slice(-3), mobile, password: "owner-password-1", consent: true,
  }, "POST", { "x-forwarded-for": ip }));
  return { status: res.status, body: await res.json(), cookie: cookieOf(res) };
}
async function login(username: string, password: string) {
  const res = await loginRoute.POST(post("http://localhost/api/auth/login", null, { username, password }));
  return { status: res.status, cookie: cookieOf(res) };
}

// ---------------------------------------------------------------- fixtures
const a = await signup("01911000001", "10.9.0.1", "Alpha Foods");
const b = await signup("01911000002", "10.9.0.2", "Beta Foods");
assert.equal(a.status, 201);
assert.equal(b.status, 201);

// ---------------------------------------------------------------- AI (B2–B5)
const T = "2026-12-11";
test("B2: a dispute in the same message as an offer is a dispute, never a commitment", () => {
  for (const t of ["the bill is wrong but I can pay 2000 on 2026-12-15", "amount is incorrect, 3000 on 2026-12-16", "wrong amount, ৫০০০ টাকা ২০২৬-১২-১৫", "hisab vul, 2000 on 2026-12-15"]) {
    assert.equal(interpretTurn(t, T).intent, "dispute", t);
  }
});
test("B3: a stop request anywhere in the message overrides a payment offer; a quoted or denied one does not", () => {
  for (const t of ["ami 5000 dibo kintu ar call korben na", "I can pay 2000 on 2026-12-15 but don't call me again", "please stop calling, 2000 on 2026-12-15", "r phone diben na"]) {
    assert.equal(interpretTurn(t, T).intent, "stop", t);
  }
  for (const t of ["I didn't say don't call me again", "I never said stop calling"]) {
    assert.notEqual(interpretTurn(t, T).intent, "stop", t);
    assert.notEqual(interpretTurn(t, T).intent, "proposal", t);
  }
});
test("B4: a plain refusal to pay is recorded as a decline; a denied refusal is not", () => {
  for (const t of ["আমি টাকা দেব না", "I won't pay", "I will not pay this", "taka dibo na"]) assert.equal(interpretTurn(t, T).intent, "decline", t);
  assert.equal(interpretTurn("আমি টাকা দেবো না বলিনি", T).intent, "clarify");
});
test("B5: the read-back writes the date out with its weekday, uses one currency mark, and says a promise is not a payment", () => {
  const bn = commitmentReadBack(5000, "2026-12-15", "bn");
  assert.match(bn, /মঙ্গলবার/);
  assert.match(bn, /১৫ ডিসেম্বর ২০২৬/);
  assert.match(bn, /৳৫,০০০/);
  assert.match(bn, /\(২০২৬-১২-১৫\)/);
  assert.match(bn, /পরিশোধ নয়/);
  assert.doesNotMatch(bn, /টাকা \(BDT\)/);
  const en = commitmentReadBack(25000, "2026-12-19", "en");
  assert.match(en, /৳25,000 on Saturday, 19 December 2026 \(2026-12-19\)/);
  assert.match(en, /promise, not a payment/);
  assert.match(commitmentRecorded(5000, "2026-12-15", "en"), /not been counted as a payment/);
  assert.match(src("lib/browser-turns.ts"), /commitmentReadBack\(proposal\.amount,proposal\.date,"bn"\)/);
  assert.match(src("app/retailer/AgreementActions.tsx"), /commitmentReadBack\(/);
});

// ---------------------------------------------------------------- OCR (B6)
test("B6: a batch that still carries an uncertain OCR row is refused whole and nothing is saved", async () => {
  const before = (await db.listInvoices(a.body.distributorId)).length;
  const res = await importRoute.POST(post("http://localhost/api/import/confirm", a.cookie, {
    rows: [
      { shopName: "Checked Shop", number: "K-1", amount: 1000, dueDate: "2026-12-20", uncertain: false },
      { shopName: "Unsure Shop", number: "K-2", amount: 7000, dueDate: "2026-12-20", uncertain: true, confidence: 41 },
    ],
  }));
  assert.equal(res.status, 400);
  assert.match((await res.json()).error, /1 row\(s\) are still marked "not sure"/);
  assert.equal((await db.listInvoices(a.body.distributorId)).length, before);
  const ok = await importRoute.POST(post("http://localhost/api/import/confirm", a.cookie, {
    rows: [{ shopName: "Unsure Shop", number: "K-2", amount: 7000, dueDate: "2026-12-20", uncertain: false }],
  }));
  assert.equal(ok.status, 200);
  const panel = src("app/ImportPanel.tsx");
  assert.match(panel, /disabled=\{busy !== "" \|\| uncertainCount > 0\}/, "the save button stays disabled while a row is unchecked");
  assert.match(panel, /I checked it — looks right/);
  assert.match(panel, /Remove row/);
});

// ---------------------------------------------------------------- auth (B9, B11, B12)
test("B9: unknown and known usernames behave identically — both lock after 5 failures", async () => {
  const seq = async (u: string) => {
    const out: number[] = [];
    for (let i = 0; i < 6; i++) out.push((await login(u, "wrong-password-x")).status);
    return out;
  };
  const known = await seq("01911000002");
  const unknown = await seq("01999999999");
  assert.deepEqual(known, unknown);
  assert.equal(known.at(-1), 429);
  // The real owner is unlocked by resetting, so later tests can sign in.
  await db.resetLoginFailures("01911000002");
});

test("B11: changing the password ends the user's other sessions and keeps the current one", async () => {
  const s1 = (await login("01911000002", "owner-password-1")).cookie;
  const s2 = (await login("01911000002", "owner-password-1")).cookie;
  assert.equal((await shopsRoute.GET(get("http://localhost/api/shops", s2))).status, 200);
  const r = await changePw.POST(post("http://localhost/api/auth/change-password", s1, { currentPassword: "owner-password-1", newPassword: "owner-password-2" }));
  assert.equal(r.status, 200);
  assert.equal((await shopsRoute.GET(get("http://localhost/api/shops", s2))).status, 401, "the other session ended");
  assert.equal((await shopsRoute.GET(get("http://localhost/api/shops", s1))).status, 200, "the session that changed it stays");
  b.cookie = s1;
});

// ---------------------------------------------------------------- invites (B10) + owner (B12)
test("B10: an invite does not reveal whether a number has an account in another workspace", async () => {
  const other = await invitesRoute.POST(post("http://localhost/api/invites", a.cookie, { mobile: "01911000002" }));
  assert.equal(other.status, 201, "B's owner number is not revealed to A");
  // Accepting it still cannot create a second account for that number.
  const token = new URL((await other.json()).invitePath, "http://localhost").searchParams.get("token");
  const acc = await inviteAccept.POST(post("http://localhost/api/invites/accept", null, { token, name: "Someone", password: "invitee-pass-1" }));
  assert.equal(acc.status, 409);
  // A number already in the SAME workspace is reported to its owner.
  const own = await invitesRoute.POST(post("http://localhost/api/invites", a.cookie, { mobile: "01911000001" }));
  assert.equal(own.status, 409);
  assert.match((await own.json()).error, /already a member of your workspace/);
});

test("B12: an invited admin cannot disable the workspace owner; the owner can disable the admin", async () => {
  const inv = await invitesRoute.POST(post("http://localhost/api/invites", a.cookie, { mobile: "01911000077", role: "admin" }));
  const token = new URL((await inv.json()).invitePath, "http://localhost").searchParams.get("token");
  const acc = await inviteAccept.POST(post("http://localhost/api/invites/accept", null, { token, name: "Second Admin", password: "second-admin-1" }));
  assert.equal(acc.status, 201);
  const adminCookie = cookieOf(acc);
  const owner = await db.getUserByUsername("01911000001");
  const admin = await db.getUserByUsername("01911000077");
  const attack = await userIdRoute.PATCH(post(`http://localhost/api/users/${owner!.id}`, adminCookie, { active: false }, "PATCH"), { params: Promise.resolve({ id: String(owner!.id) }) });
  assert.equal(attack.status, 403);
  assert.equal((await db.getUserById(owner!.id))?.active, 1, "the owner is still active");
  const ok = await userIdRoute.PATCH(post(`http://localhost/api/users/${admin!.id}`, a.cookie, { active: false }, "PATCH"), { params: Promise.resolve({ id: String(admin!.id) }) });
  assert.equal(ok.status, 200);
});

// ---------------------------------------------------------------- dispatch (B7, B8)
test("B7/B8: phone controls render only when physical dispatch is enabled; ledger copy promises no calls", () => {
  assert.equal(physicalDispatchEnabled({}), false);
  assert.equal(physicalDispatchEnabled({ DUEMATE_ALLOW_REAL_DISPATCH: "true" }), true);
  assert.equal(physicalDispatchEnabled({ DUEMATE_ALLOW_REAL_DISPATCH: "true", DUEMATE_DEMO_DATASET: "true" }), false);
  // v0.25.0: no automated-call controls exist in the dashboard at all; the
  // follow-up page says DueMate places no calls and hands off to tel:.
  const queue = src("app/dashboard/queue/page.tsx");
  assert.doesNotMatch(queue, /PhoneCallButton|AutoCallLive|dispatchEnabled/);
  assert.match(src("app/FollowUpWorkflow.tsx"), /DueMate cannot see whether the call connects/);
  const mw = src("middleware.ts");
  assert.match(mw, /DUEMATE_ALLOW_REAL_DISPATCH!=="true" \|\| process\.env\.DUEMATE_DEMO_DATASET==="true"/, "UI flag mirrors the middleware rule");
  assert.doesNotMatch(src("app/dashboard/retailers/page.tsx"), /next consent-based Bangla call|One reminder, the day before/);
});

// ---------------------------------------------------------------- terms/privacy (B1), headers (B13)
test("B1: terms and privacy pages exist, are linked from signup, and match the implementation", async () => {
  const { SIGNUP_CONSENT_VERSION } = await import("../lib/workspace.ts");
  assert.notEqual(SIGNUP_CONSENT_VERSION, "1", "a new consent version for the published text");
  const reg = src("app/register/page.tsx");
  assert.match(reg, /href="\/terms"/);
  assert.match(reg, /href="\/privacy"/);
  const privacy = src("app/privacy/page.tsx");
  for (const needle of ["Groq (United States)", "90 days", "not verified", "deleted straight after reading", "No credit score"]) {
    assert.ok(privacy.includes(needle), needle);
  }
  const consent = await db.getWorkspaceConsent(a.body.distributorId);
  assert.equal(consent?.consent_version, SIGNUP_CONSENT_VERSION);
});

test("B13: security headers are configured for every route; retailer pages send no referrer", async () => {
  const cfg = (await import("../next.config.mjs")).default as { headers: () => Promise<{ source: string; headers: { key: string; value: string }[] }[]> };
  const rules = await cfg.headers();
  const all = rules.find((r) => r.source === "/:path*")!.headers;
  const v = (k: string) => all.find((h) => h.key === k)?.value ?? "";
  // v0.21.3 (R4): the CSP moved from this static config to the
  // middleware, which mints a per-request nonce for strict script-src.
  // The frame-ancestors baseline lives in lib/csp.ts now.
  const { contentSecurityPolicy } = await import("../lib/csp.ts");
  assert.match(contentSecurityPolicy("testnonce"), /frame-ancestors 'none'/);
  assert.equal(v("Content-Security-Policy"), "", "no duplicate nonce-less CSP from config");
  assert.equal(v("X-Frame-Options"), "DENY");
  assert.equal(v("X-Content-Type-Options"), "nosniff");
  assert.match(v("Permissions-Policy"), /microphone=\(self\)/);
  assert.ok(rules.some((r) => r.source === "/retailer/:path*" && r.headers.some((h) => h.value === "no-referrer")));
});

// ---------------------------------------------------------------- ledger (B14)
test("B14: resolution notes for the ledger come from one tenant-scoped query", async () => {
  const pool = db.getPool();
  const shopA = (await pool.query("INSERT INTO shops(name,distributor_id) VALUES('Note A',$1) RETURNING id", [a.body.distributorId])).rows[0].id;
  const shopB = (await pool.query("INSERT INTO shops(name,distributor_id) VALUES('Note B',$1) RETURNING id", [b.body.distributorId])).rows[0].id;
  const invA = (await pool.query("INSERT INTO invoices(shop_id,number,amount,due_date) VALUES($1,'N-1',100,current_date) RETURNING id", [shopA])).rows[0].id;
  const invB = (await pool.query("INSERT INTO invoices(shop_id,number,amount,due_date) VALUES($1,'N-1',100,current_date) RETURNING id", [shopB])).rows[0].id;
  await pool.query("INSERT INTO disputes(invoice_id,reason,status,resolution_note) VALUES($1,'r','RESOLVED','A agreed'),($2,'r','RESOLVED','B secret')", [invA, invB]);
  const notes = await db.resolutionNotesForDistributor(a.body.distributorId);
  assert.equal(notes.get(invA), "A agreed");
  assert.equal(notes.has(invB), false, "another workspace's note never appears");
  assert.doesNotMatch(src("app/dashboard/ledger/page.tsx"), /getResolutionNote\(/, "no per-shop query remains");
});

test("B6: an uncertain OCR row states why it needs checking", async () => {
  const { rowProblems } = await import("../lib/importRows.ts");
  assert.deepEqual(rowProblems({ shopName: "Rahela Store", number: "", amount: 2026, dueDate: "2026-12-20", confidence: 96 }),
    ["no invoice number", "the amount looks like a year — check it"]);
  assert.deepEqual(rowProblems({ shopName: "Tk", number: "", amount: 5000, dueDate: "", confidence: 41 }),
    ["no invoice number", "no due date", "low reading confidence (41%)"]);
  assert.deepEqual(rowProblems({ shopName: "A", number: "B-1", amount: 5000, dueDate: "2026-12-20", confidence: 90 }), []);
});

test("B19: the queue's batched lookups are tenant-scoped and match the per-row helpers", async () => {
  const pool = db.getPool();
  const shopA = (await pool.query("INSERT INTO shops(name,distributor_id) VALUES('Batch A',$1) RETURNING id", [a.body.distributorId])).rows[0].id;
  const shopB = (await pool.query("INSERT INTO shops(name,distributor_id) VALUES('Batch B',$1) RETURNING id", [b.body.distributorId])).rows[0].id;
  const invA = (await pool.query("INSERT INTO invoices(shop_id,number,amount,due_date) VALUES($1,'BQ-1',500,current_date) RETURNING id", [shopA])).rows[0].id;
  const invB = (await pool.query("INSERT INTO invoices(shop_id,number,amount,due_date) VALUES($1,'BQ-1',500,current_date) RETURNING id", [shopB])).rows[0].id;
  await pool.query("INSERT INTO disputes(invoice_id,reason,status) VALUES($1,'A reason','OPEN'),($2,'B private reason','OPEN')", [invA, invB]);
  const reasons = await db.openDisputeReasons(a.body.distributorId);
  assert.equal(reasons.get(invA), "A reason");
  assert.equal(reasons.has(invB), false);
  const hist = await db.paymentHistoryByShop(a.body.distributorId);
  assert.equal(hist.has(shopB), false);
  assert.deepEqual(hist.get(shopA) ?? { paidOnTime: 0, totalPaid: 0 }, await db.paymentHistoryForShop(shopA));
  const calls = await db.latestCallByInvoice(a.body.distributorId);
  assert.equal(calls.has(invB), false);
  const queue = src("app/dashboard/queue/page.tsx");
  assert.doesNotMatch(queue, /await paymentHistoryForShop\(|await listCallsForInvoice\(|await paidTotalForInvoice\(/, "no per-row query remains");
  // v0.21.3 (R3): ordering runs over the full candidate set, then the
  // display limit slices — never the reverse. (v0.25.0: one order.)
  assert.match(queue, /prioritise\(input, todayISO\)/); // v0.26.0: reasons map; order from orderWorklist
  assert.match(queue, /ordered\.slice\(\(page - 1\) \* PAGE_SIZE, page \* PAGE_SIZE\)/);
});

test("B20: application connections disable PostgreSQL JIT and bound statement time", () => {
  const dbSrc = src("lib/db.ts");
  assert.match(dbSrc, /-c jit=off/);
  assert.match(dbSrc, /-c statement_timeout=30000/);
});
