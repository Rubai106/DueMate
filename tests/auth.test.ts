// Staff accounts + roles (v0.10.0, item C): scrypt passwords, sessions,
// role gates, forced password change, and the old PIN cookie authorising
// nothing. Route handlers are imported directly (the auth-hooks module
// maps "next/server" to a local stub and "@/..." to the repo root), with
// a throwaway DB chosen before any app module is loaded — same pattern
// as tests/calls.test.ts. Nothing here touches the shipped database.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { register } from "node:module";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { createHash } from "node:crypto";

register("./auth-hooks.mjs", import.meta.url);

const dir = mkdtempSync(path.join(tmpdir(), "duemate-auth-test-"));
process.env.DATABASE_FILE = path.join(dir, "test.db");

const db = await import("../lib/db.ts");
const auth = await import("../lib/auth.ts");
const loginRoute = await import("../app/api/auth/login/route.ts");
const logoutRoute = await import("../app/api/auth/logout/route.ts");
const meRoute = await import("../app/api/auth/me/route.ts");
const changePwRoute = await import("../app/api/auth/change-password/route.ts");
const usersRoute = await import("../app/api/users/route.ts");
const userIdRoute = await import("../app/api/users/[id]/route.ts");

after(() => rmSync(dir, { recursive: true, force: true }));

function cookieOf(res: Response): string | null {
  const getSetCookie = (res.headers as Headers & { getSetCookie?: () => string[] }).getSetCookie;
  const raw = getSetCookie?.call(res.headers)?.[0] ?? res.headers.get("set-cookie") ?? "";
  return raw.split(";")[0] || null;
}

function reqWithCookie(url: string, cookie: string | null, init: RequestInit = {}): Request {
  const headers = new Headers(init.headers ?? {});
  if (cookie) headers.set("cookie", cookie);
  return new Request(url, { ...init, headers });
}

async function loginAs(username: string, password: string) {
  const res = await loginRoute.POST(
    new Request("http://localhost/api/auth/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ username, password }),
    })
  );
  const body = (await res.json()) as Record<string, unknown>;
  return { res, body, cookie: cookieOf(res) };
}

async function meAs(cookie: string | null) {
  const res = await meRoute.GET(reqWithCookie("http://localhost/api/auth/me", cookie));
  return (await res.json()) as Record<string, unknown>;
}

// Seed accounts on the throwaway DB. The admin starts with
// password_changed_at NULL (must change); staff "rahim" has already
// changed theirs; "off" is disabled.
const adminId = db.createUser("admin", auth.hashPassword("changeme"), "admin");
const staffId = db.createUser("rahim", auth.hashPassword("staffpass1"), "staff");
db.setUserPassword(staffId, auth.hashPassword("staffpass1"), new Date().toISOString());
const offId = db.createUser("off", auth.hashPassword("offpass12"), "staff");
db.setUserPassword(offId, auth.hashPassword("offpass12"), new Date().toISOString());
db.setUserActive(offId, false);

test("scrypt passwords verify, reject wrong ones, and salt differently", () => {
  const a = auth.hashPassword("correct horse");
  const b = auth.hashPassword("correct horse");
  assert.match(a, /^[a-f0-9]{32}:[a-f0-9]{128}$/);
  assert.notEqual(a, b, "same password, different salt");
  assert.equal(auth.verifyPassword("correct horse", a), true);
  assert.equal(auth.verifyPassword("wrong horse", a), false);
  assert.equal(auth.verifyPassword("correct horse", "not-a-hash"), false);
  assert.equal(auth.verifyPassword("correct horse", ""), false);
});

test("login success: admin changeme reports mustChangePassword", async () => {
  const { res, body, cookie } = await loginAs("admin", "changeme");
  assert.equal(res.status, 200);
  assert.equal(body.username, "admin");
  assert.equal(body.role, "admin");
  assert.equal(body.mustChangePassword, true);
  assert.ok(cookie?.startsWith("duemate_session="), "session cookie is set");
  assert.match(res.headers.get("set-cookie") ?? "", /HttpOnly/);
  assert.match(res.headers.get("set-cookie") ?? "", /Max-Age=28800/);
  assert.equal(body.password_hash, undefined, "no hash in the login response");
});

test("login failure is a generic 401 for wrong password, unknown user and inactive user", async () => {
  for (const [username, password] of [
    ["admin", "not-the-password"],
    ["nobody-here", "whatever123"],
    ["off", "offpass12"],
  ] as const) {
    const { res, body, cookie } = await loginAs(username, password);
    assert.equal(res.status, 401, `${username} should be 401`);
    assert.equal(body.error, "invalid username or password");
    assert.equal(cookie, null, "no session cookie on failure");
  }
});

test("the old PIN login body no longer works", async () => {
  const res = await loginRoute.POST(
    new Request("http://localhost/api/auth/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ pin: "1234" }),
    })
  );
  assert.equal(res.status, 401);
  assert.equal(((await res.json()) as Record<string, unknown>).error, "invalid username or password");
});

test("forced password change: mustChangePassword user gets 403 on staff routes", async () => {
  const { cookie } = await loginAs("admin", "changeme");
  assert.ok(cookie);
  const me = await meAs(cookie);
  assert.equal(me.loggedIn, true);
  assert.equal(me.mustChangePassword, true);
  const list = await usersRoute.GET(reqWithCookie("http://localhost/api/users", cookie));
  assert.equal(list.status, 403);
  assert.match(
    ((await list.json()) as Record<string, unknown>).error as string,
    /password change required/
  );
  const staff = auth.requireStaff(reqWithCookie("http://localhost/api/permissions", cookie));
  assert.ok(staff, "requireStaff blocks the must-change user");
  assert.equal(staff.status, 403);
});

test("change password: wrong current 401, short new 400, then the route works", async () => {
  const { cookie } = await loginAs("admin", "changeme");
  assert.ok(cookie);
  const wrong = await changePwRoute.POST(
    reqWithCookie("http://localhost/api/auth/change-password", cookie, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ currentPassword: "nope-nope", newPassword: "newadminpass" }),
    })
  );
  assert.equal(wrong.status, 401);
  const short = await changePwRoute.POST(
    reqWithCookie("http://localhost/api/auth/change-password", cookie, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ currentPassword: "changeme", newPassword: "short" }),
    })
  );
  assert.equal(short.status, 400);
  const ok = await changePwRoute.POST(
    reqWithCookie("http://localhost/api/auth/change-password", cookie, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ currentPassword: "changeme", newPassword: "newadminpass" }),
    })
  );
  assert.equal(ok.status, 200);
  // The old default password is dead, and the staff routes now answer.
  assert.equal((await loginAs("admin", "changeme")).res.status, 401);
  const relogin = await loginAs("admin", "newadminpass");
  assert.equal(relogin.res.status, 200);
  assert.equal(relogin.body.mustChangePassword, false);
  const list = await usersRoute.GET(reqWithCookie("http://localhost/api/users", relogin.cookie));
  assert.equal(list.status, 200);
  const me = await meAs(relogin.cookie);
  assert.equal(me.mustChangePassword, false);
});

test("role gate: staff cannot manage users (403), admin can", async () => {
  const staff = await loginAs("rahim", "staffpass1");
  assert.equal(staff.res.status, 200);
  assert.equal(staff.body.mustChangePassword, false);
  const denied = await usersRoute.POST(
    reqWithCookie("http://localhost/api/users", staff.cookie, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ username: "nope", password: "nopepass1", role: "staff" }),
    })
  );
  assert.equal(denied.status, 403);
  assert.equal(((await denied.json()) as Record<string, unknown>).error, "admin role required");
  const deniedList = await usersRoute.GET(reqWithCookie("http://localhost/api/users", staff.cookie));
  assert.equal(deniedList.status, 403);
  const anon = await usersRoute.GET(new Request("http://localhost/api/users"));
  assert.equal(anon.status, 401);
  const admin = await loginAs("admin", "newadminpass");
  const allowed = await usersRoute.GET(reqWithCookie("http://localhost/api/users", admin.cookie));
  assert.equal(allowed.status, 200);
  const users = ((await allowed.json()) as { users: Record<string, unknown>[] }).users;
  assert.ok(users.some((u) => u.username === "admin" && u.role === "admin"));
  assert.ok(users.every((u) => u.password_hash === undefined), "no hashes in the list");
});

test("admin creates a staff user; duplicates, short passwords and bad roles are rejected", async () => {
  const admin = await loginAs("admin", "newadminpass");
  const created = await usersRoute.POST(
    reqWithCookie("http://localhost/api/users", admin.cookie, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ username: "karim", password: "karimpass1", role: "staff" }),
    })
  );
  assert.equal(created.status, 201);
  const user = ((await created.json()) as { user: Record<string, unknown> }).user;
  assert.equal(user.username, "karim");
  assert.equal(user.role, "staff");
  assert.equal(user.passwordChanged, false, "new users must change their password");
  assert.equal(user.password_hash, undefined);
  const dup = await usersRoute.POST(
    reqWithCookie("http://localhost/api/users", admin.cookie, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ username: "karim", password: "karimpass1", role: "staff" }),
    })
  );
  assert.equal(dup.status, 409);
  const short = await usersRoute.POST(
    reqWithCookie("http://localhost/api/users", admin.cookie, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ username: "shorty", password: "short", role: "staff" }),
    })
  );
  assert.equal(short.status, 400);
  const badRole = await usersRoute.POST(
    reqWithCookie("http://localhost/api/users", admin.cookie, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ username: "badrole", password: "badrolepass", role: "superuser" }),
    })
  );
  assert.equal(badRole.status, 400);
  // The new user must change their password before any staff route works.
  const karim = await loginAs("karim", "karimpass1");
  assert.equal(karim.body.mustChangePassword, true);
  assert.equal(
    auth.requireStaff(reqWithCookie("http://localhost/api/calls", karim.cookie))?.status,
    403
  );
});

test("session expiry: an expired session is a 401 and is deleted", async () => {
  const token = auth.newSessionToken();
  db.createSession(
    staffId,
    auth.hashToken(token),
    new Date(Date.now() - 1000).toISOString()
  );
  const cookie = `duemate_session=${token}`;
  const me = await meAs(cookie);
  assert.equal(me.loggedIn, false);
  const guard = auth.requireStaff(reqWithCookie("http://localhost/api/calls", cookie));
  assert.ok(guard);
  assert.equal(guard.status, 401);
  assert.equal(db.getSessionByTokenHash(auth.hashToken(token)), null, "expired session is deleted");
});

test("the old PIN cookie authorises nothing", async () => {
  const pinCookie = `duemate_staff=${createHash("sha256").update("1234").digest("hex")}`;
  const guard = auth.requireStaff(
    reqWithCookie("http://localhost/api/permissions", pinCookie)
  );
  assert.ok(guard);
  assert.equal(guard.status, 401);
  const list = await usersRoute.GET(reqWithCookie("http://localhost/api/users", pinCookie));
  assert.equal(list.status, 401);
  const me = await meAs(pinCookie);
  assert.equal(me.loggedIn, false);
});

test("logout deletes the session; the cookie stops working", async () => {
  const { cookie } = await loginAs("rahim", "staffpass1");
  assert.ok(cookie);
  assert.equal((await meAs(cookie)).loggedIn, true);
  const out = await logoutRoute.POST(
    reqWithCookie("http://localhost/api/auth/logout", cookie, { method: "POST" })
  );
  assert.equal(out.status, 200);
  assert.match(out.headers.get("set-cookie") ?? "", /Max-Age=0/);
  assert.equal((await meAs(cookie)).loggedIn, false);
  const guard = auth.requireStaff(reqWithCookie("http://localhost/api/calls", cookie));
  assert.ok(guard);
  assert.equal(guard.status, 401);
});

test("disabling a user signs them out everywhere; an admin cannot disable themself", async () => {
  const admin = await loginAs("admin", "newadminpass");
  const staff = await loginAs("rahim", "staffpass1");
  assert.equal((await meAs(staff.cookie)).loggedIn, true);
  const disabled = await userIdRoute.PATCH(
    reqWithCookie(`http://localhost/api/users/${staffId}`, admin.cookie, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ active: false }),
    }),
    { params: Promise.resolve({ id: String(staffId) }) }
  );
  assert.equal(disabled.status, 200);
  assert.equal(
    ((await disabled.json()) as { user: Record<string, unknown> }).user.active,
    false
  );
  assert.equal((await meAs(staff.cookie)).loggedIn, false, "disabled user loses the session");
  assert.equal((await loginAs("rahim", "staffpass1")).res.status, 401);
  const self = await userIdRoute.PATCH(
    reqWithCookie(`http://localhost/api/users/${adminId}`, admin.cookie, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ active: false }),
    }),
    { params: Promise.resolve({ id: String(adminId) }) }
  );
  assert.equal(self.status, 400);
  const missing = await userIdRoute.PATCH(
    reqWithCookie("http://localhost/api/users/99999", admin.cookie, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ active: false }),
    }),
    { params: Promise.resolve({ id: "99999" }) }
  );
  assert.equal(missing.status, 404);
  // Re-enable so the account is usable again.
  const enabled = await userIdRoute.PATCH(
    reqWithCookie(`http://localhost/api/users/${staffId}`, admin.cookie, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ active: true }),
    }),
    { params: Promise.resolve({ id: String(staffId) }) }
  );
  assert.equal(enabled.status, 200);
  assert.equal((await loginAs("rahim", "staffpass1")).res.status, 200);
});
