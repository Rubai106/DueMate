// A real distributor's install: the first business is theirs, a forgotten
// password can be replaced safely, and an imported shop keeps its number.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { register } from "node:module";
import { withCsrf } from "./test-helpers.ts";
import { setupTestSchema, teardownTestSchema } from "./pg-test-setup.mjs";

register("./auth-hooks.mjs", import.meta.url);
const { schema, db } = await setupTestSchema("ready_distributors");
after(() => teardownTestSchema(schema, db));
const pool = db.getPool(), one = async (s: string, a: unknown[] = []) => (await pool.query(s, a as never[])).rows[0];
const { bootstrapAdmin } = await import("../lib/admin-bootstrap.mjs");
const quiet = async <T,>(f: () => Promise<T>) => { const log = console.log; console.log = () => {}; try { return await f(); } finally { console.log = log; } };
delete process.env.DUEMATE_DEMO_DATASET;
await quiet(() => bootstrapAdmin(pool, { DUEMATE_ADMIN_PASSWORD: "operator-pass-1", DUEMATE_BUSINESS_NAME: "Our office" }));

const { hashPassword, verifyPassword, hashToken, newSessionToken } = await import("../lib/auth.ts");
const pr = await import("../lib/password-reset.ts");
const staffLink = await import("../app/api/users/[id]/reset-link/route.ts");
const ownerReset = await import("../app/api/platform/workspaces/[id]/owner-reset/route.ts");
const resetRoute = await import("../app/api/auth/reset/route.ts");

const business = async (mobile: string) => {
  const d = Number((await one("INSERT INTO distributors(name,status,owner_mobile,approved_at) VALUES('T','approved',$1,now()) RETURNING id", [mobile])).id);
  return { d, owner: await person(mobile, "admin", d) };
};
async function person(name: string, role: string, d: number) {
  const id = Number((await one("INSERT INTO users(username,password_hash,role,distributor_id,password_changed_at) VALUES($1,$2,$3,$4,now()-interval '1 day') RETURNING id", [name, hashPassword("old-password"), role, d])).id);
  const token = newSessionToken();
  await db.createSession(id, hashToken(token), new Date(Date.now() + 36e5).toISOString());
  return { id, name, cookie: `duemate_session=${token}` };
}
const post = (cookie: string | null, body: unknown = {}) => new Request("http://localhost/x", withCsrf({ method: "POST", headers: new Headers({ "Content-Type": "application/json", ...(cookie ? { cookie } : {}) }), body: JSON.stringify(body) }));
const at = (id: number) => ({ params: Promise.resolve({ id: String(id) }) });
const askStaff = (who: string | null, id: number) => staffLink.POST(post(who), at(id));
const tokenOf = async (r: Response) => String((await r.json()).path).split("token=")[1];
const use = (token: string, password: string) => resetRoute.POST(post(null, { token, password }));
const passwordIs = async (id: number, pw: string) => verifyPassword(pw, (await one("SELECT password_hash FROM users WHERE id=$1", [id])).password_hash);

test("a clean install has one real business, and a used database is left alone", async () => {
  assert.deepEqual((await pool.query("SELECT id, name, is_demo FROM distributors ORDER BY id")).rows, [{ id: 1, name: "Our office", is_demo: false }]);
  await quiet(() => bootstrapAdmin(pool, { DUEMATE_ADMIN_PASSWORD: "another-pass-1", DUEMATE_BUSINESS_NAME: "Changed" }));
  assert.equal((await one("SELECT name FROM distributors WHERE id=1")).name, "Our office");
});

test("a reset link works once, ends old sessions, and only its hash is stored", async () => {
  const { d, owner } = await business("01711000001"), sr = await person("01811000001", "sr", d);
  const made = await askStaff(owner.cookie, sr.id);
  assert.equal(made.status, 201);
  const token = await tokenOf(made);
  assert.equal((await one("SELECT count(*)::int AS n FROM password_reset_links WHERE token_hash=$1", [token])).n, 0, "the raw token is not stored");
  assert.ok(await pr.peekPasswordReset(token)); assert.ok(await pr.peekPasswordReset(token), "looking does not use it");
  assert.ok(await passwordIs(sr.id, "old-password"), "nothing changes before a new password is chosen");
  assert.equal((await use(token, "short")).status, 400);
  const both = await Promise.all([use(token, "new-password-a"), use(token, "new-password-b")]);
  assert.deepEqual(both.map((r) => r.status).sort(), [200, 404], "two at once: one wins");
  assert.equal(await passwordIs(sr.id, "old-password"), false);
  assert.equal((await one("SELECT count(*)::int AS n FROM sessions WHERE user_id=$1", [sr.id])).n, 0);
  assert.equal((await one("SELECT created_by FROM password_reset_links WHERE user_id=$1", [sr.id])).created_by, owner.id, "who made it is kept");
  await assert.rejects(pool.query("DELETE FROM password_reset_links"), /permanent/);
  await assert.rejects(pool.query("UPDATE password_reset_links SET used_at=NULL WHERE user_id=$1", [sr.id]), /once/);
});

test("replaced, expired, overtaken and disabled links do nothing", async () => {
  const { d, owner } = await business("01711000002"), a = await person("01811000002", "staff", d);
  const first = await tokenOf(await askStaff(owner.cookie, a.id)), second = await tokenOf(await askStaff(owner.cookie, a.id));
  assert.equal(await pr.peekPasswordReset(first), null, "a newer link replaces it");
  await pool.query("UPDATE users SET active=false WHERE id=$1", [a.id]);
  assert.equal((await use(second, "new-password-1")).status, 404, "disabled account");
  assert.equal((await askStaff(owner.cookie, a.id)).status, 403);
  await pool.query("UPDATE users SET active=true WHERE id=$1", [a.id]);
  await db.setUserPassword(a.id, hashPassword("chosen-meanwhile"), new Date(Date.now() + 1000).toISOString());
  assert.equal((await use(second, "new-password-1")).status, 404, "they already chose a password");
  const old = await pr.mintPasswordReset({ userId: owner.id, createdBy: null, ttlMs: -1 });
  assert.equal((await use(old.token, "new-password-1")).status, 404, "expired");
  assert.equal((await use("0".repeat(64), "new-password-1")).status, 404);
});

test("who may make a link: never across businesses, never upwards", async () => {
  const a = await business("01711000003"), b = await business("01711000004");
  const staff = await person("01811000003", "staff", a.d), coOwner = await person("01811000004", "admin", a.d);
  assert.equal((await askStaff(b.owner.cookie, staff.id)).status, 404, "another business");
  assert.equal((await askStaff(staff.cookie, coOwner.id)).status, 403, "staff");
  assert.equal((await askStaff(null, staff.id)).status, 401);
  assert.equal((await askStaff(coOwner.cookie, a.owner.id)).status, 403, "an invited owner cannot take over the business owner");
  assert.equal((await askStaff(a.owner.cookie, a.owner.id)).status, 403, "yourself");
  const operator = await person("operator-2", "admin", 1);
  await pool.query("UPDATE users SET is_platform_admin=true WHERE id=$1", [operator.id]);
  const local = await person("local-admin", "admin", 1);
  assert.equal((await askStaff(local.cookie, operator.id)).status, 403, "DueMate support's account");
  assert.equal((await ownerReset.POST(post(a.owner.cookie, { note: "called back" }), at(a.d))).status, 403, "only support resets an owner");
  assert.equal((await ownerReset.POST(post(operator.cookie, { note: "" }), at(a.d))).status, 400, "support says how it checked");
  const ok = await ownerReset.POST(post(operator.cookie, { note: "called back" }), at(a.d));
  assert.equal(ok.status, 201);
  assert.equal((await use(await tokenOf(ok), "owner-new-pass")).status, 200);
  assert.ok(await passwordIs(a.owner.id, "owner-new-pass"));
});

test("an imported shop keeps its mobile number, however the sheet wrote it", async () => {
  const { parseCsvText, sheetRowsToDraftRows, detectColumnMap, parsePhoneCell } = await import("../lib/importRows.ts");
  for (const v of ["01711111111", 1711111111, "+880 1711-111111", "8801711111111", "০১৭১১১১১১১১"]) assert.equal(parsePhoneCell(v), "01711111111", String(v));
  for (const v of ["", "12345", "01111111111", null]) assert.equal(parsePhoneCell(v), "", String(v));
  const csv = parseCsvText("Mobile,Customer,Bill No,Total,Due Date\n1711111111,Asha,P-1,100,2026-12-30\n01722222222,Bina,P-2,100,2026-12-30\n01733333333,bina,P-3,100,2026-12-30\nnone,Chan,P-4,100,2026-12-30\n");
  assert.equal(detectColumnMap(csv).phone, 0);
  const { d, owner } = await business("01711000005");
  await db.createShop("Existing", "01799999999", 50000, d);
  const rows = sheetRowsToDraftRows(csv).map(({ shopName, number, amount, dueDate, phone }) => ({ shopName, number, amount, dueDate, ...(phone ? { phone } : {}) }));
  const res = await db.confirmImportAtomic([...rows, { shopName: "Existing", number: "P-5", amount: 5, dueDate: "2026-12-30", phone: "01744444444" }], d, undefined, { createdBy: owner.id, sourceKind: "csv", sourceName: "x.csv" });
  assert.equal(res.created, 5);
  const phones = Object.fromEntries((await pool.query("SELECT name, phone FROM shops WHERE distributor_id=$1", [d])).rows.map((r) => [r.name, r.phone]));
  assert.deepEqual(phones, { Existing: "01799999999", Asha: "01711111111", Bina: "", Chan: "" }, "an existing number is never replaced, two numbers are never guessed between");
  assert.equal(res.warnings.length, 2);
});

test("the support contact is shown only when it is a real phone or email", async () => {
  const { supportContact } = await import("../lib/support.ts"), c = (v?: string) => supportContact({ DUEMATE_SUPPORT_CONTACT: v } as unknown as NodeJS.ProcessEnv);
  assert.equal(c(), null); assert.equal(c("javascript:alert(1)"), null); assert.equal(c("call us"), null);
  assert.equal(c("+880 1711-111111")?.href, "tel:+8801711111111"); assert.equal(c("help@example.com")?.href, "mailto:help@example.com");
});

test("the two languages of the home page and help have the same parts", async () => {
  const shape = (v: unknown): unknown => Array.isArray(v) ? v.map(shape) : v && typeof v === "object" ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, shape(x)])) : typeof v;
  const { LANDING } = await import("../lib/landing-copy.ts"), { HELP } = await import("../lib/help-copy.ts");
  assert.deepEqual(shape(LANDING.bn), shape(LANDING.en)); assert.deepEqual(shape(HELP.bn), shape(HELP.en));
  for (const text of [JSON.stringify(LANDING), JSON.stringify(HELP)]) assert.doesNotMatch(text, /\bdemo\b|synthetic|sandbox/i);
});
