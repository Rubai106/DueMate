// v0.28.0 — complete the owner's forced first-run password change through the
// real sign-in API, so browser checks can run against a fresh demo database.
// It also proves the gate: before the change, staff APIs must answer 403.
//
//   BASE=http://127.0.0.1:3230 FIRST_PW=<DUEMATE_ADMIN_PASSWORD> OWNER_PW=<new> node scripts/first-run-password.mjs
const base = process.env.BASE ?? "", first = process.env.FIRST_PW ?? "", next = process.env.OWNER_PW ?? "";
if (!/^http:\/\/(127\.0\.0\.1|localhost):\d+$/.test(base) || !first || !next) { console.error("refusing: needs a local BASE, FIRST_PW and OWNER_PW"); process.exit(2); }
const jar = new Map();
const call = async (path, body) => {
  const r = await fetch(base + path, {
    method: body ? "POST" : "GET", redirect: "manual", body: body ? JSON.stringify(body) : undefined,
    headers: { "Content-Type": "application/json", Origin: base, cookie: [...jar].map(([k, v]) => `${k}=${v}`).join("; "), "x-csrf-token": decodeURIComponent(jar.get("duemate_csrf") ?? "") },
  });
  for (const c of r.headers.getSetCookie()) { const [k, ...v] = c.split(";")[0].split("="); jar.set(k, v.join("=")); }
  return { status: r.status, body: await r.json().catch(() => null) };
};
const must = (ok, what, got) => { console.log(`${ok ? "PASS" : "FAIL"} ${what}${ok ? "" : " " + JSON.stringify(got)}`); if (!ok) process.exit(1); };
await call("/login");
const login = await call("/api/auth/login", { username: "admin", password: first });
must(login.status === 200, "owner signs in with the first-run password", login);
const gated = await call("/api/shops");
must(gated.status === 403 || gated.status === 401, "staff APIs stay closed until the password is changed", gated);
const wrong = await call("/api/auth/change-password", { currentPassword: first + "x", newPassword: next });
must(wrong.status >= 400, "a wrong current password is refused", wrong);
const same = await call("/api/auth/change-password", { currentPassword: first, newPassword: first });
must(same.status >= 400, "reusing the temporary password is refused", same);
const done = await call("/api/auth/change-password", { currentPassword: first, newPassword: next });
must(done.status === 200, "the password is changed", done);
await call("/login");
const again = await call("/api/auth/login", { username: "admin", password: next });
must(again.status === 200, "the new password signs in", again);
