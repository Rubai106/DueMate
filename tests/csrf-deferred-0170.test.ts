// F-11 CSRF — IMPLEMENTED (v0.19.0, item E10). This file used to pin
// the v0.17.0 DEFERRAL ("tokens deferred, SameSite=Lax is the layer").
// The deferral is over: double-submit CSRF tokens are now implemented
// (lib/csrf.ts + middleware.ts + lib/csrf-client.ts), required on every
// browser-initiated state-changing API route, and this file now pins
// the IMPLEMENTED state instead — the token round-trip, the refusal
// cases, and the mitigation that stays underneath (both session cookies
// are still HttpOnly + SameSite=Lax; the tokens close the remaining
// gap, they do not replace that mitigation).
//
// The file keeps its v0.17.0 name on purpose: it is the same pin, with
// its verdict flipped from "deferred" to "implemented". The handler-
// level proof (a forged cross-site request is refused, a valid token
// succeeds, the Twilio/bKash webhooks still work without a token)
// lives in tests/csrf-0190.test.ts.
import { test } from "node:test";
import assert from "node:assert/strict";

const csrf = await import("../lib/csrf.ts");
const auth = await import("../lib/auth.ts");
const links = await import("../lib/retailer-links.ts");

function pairReq(overrides: { cookie?: string | null; header?: string | null; origin?: string | null } = {}) {
  const token = csrf.newCsrfToken();
  const headers: Record<string, string> = {};
  if (overrides.cookie !== null) headers.cookie = `${csrf.CSRF_COOKIE}=${overrides.cookie ?? token}`;
  if (overrides.header !== null) headers[csrf.CSRF_HEADER] = overrides.header ?? token;
  if (overrides.origin) headers.origin = overrides.origin;
  return { req: new Request("http://localhost/api/promises", { method: "POST", headers }), token };
}

test("F-11 implemented: a matching cookie+header pair validates, anything else does not", () => {
  // Valid pair.
  assert.equal(csrf.csrfValid(pairReq().req), true);
  // Missing cookie.
  assert.equal(csrf.csrfValid(pairReq({ cookie: null }).req), false);
  // Missing header.
  assert.equal(csrf.csrfValid(pairReq({ header: null }).req), false);
  // Mismatched pair (the forged cross-site case: the attacker cannot
  // read the cookie, so they cannot guess the header).
  const { req: mismatched } = pairReq();
  const other = csrf.newCsrfToken();
  assert.equal(
    csrf.csrfValid(
      new Request("http://localhost/api/promises", {
        method: "POST",
        headers: { cookie: `${csrf.CSRF_COOKIE}=${other}`, [csrf.CSRF_HEADER]: mismatched.headers.get(csrf.CSRF_HEADER)! },
      })
    ),
    false
  );
  // Malformed tokens never validate, even when cookie and header agree.
  for (const bad of ["", "short", "zzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzz", "UPPERCASE-TOKEN-THAT-IS-64-CHARS-LONG-AAAAAAAAAAAAAAAAAAAAAAAAAAAA"]) {
    assert.equal(
      csrf.csrfValid(pairReq({ cookie: bad, header: bad }).req),
      false,
      `malformed token ${JSON.stringify(bad)} must not validate`
    );
  }
  // Forged Origin is refused even with a valid pair.
  assert.equal(csrf.csrfValid(pairReq({ origin: "https://evil.example" }).req), false);
  // Same-origin Origin passes.
  assert.equal(csrf.csrfValid(pairReq({ origin: "http://localhost" }).req), true);
});

test("F-11 implemented: requireCsrf answers null on a valid pair and 403 otherwise", () => {
  assert.equal(csrf.requireCsrf(pairReq().req), null);
  const refused = csrf.requireCsrf(pairReq({ header: null }).req);
  assert.ok(refused instanceof Response);
  assert.equal(refused.status, 403);
});

test("F-11 implemented: the token cookie is readable by JavaScript (not HttpOnly) but SameSite=Lax", () => {
  const header = csrf.csrfCookie("a".repeat(64));
  assert.match(header, /duemate_csrf=/);
  assert.doesNotMatch(header, /HttpOnly/, "the browser's JS must read the token to send it back");
  assert.match(header, /SameSite=Lax/);
  assert.match(header, /Max-Age=28800/);
  assert.equal(csrf.newCsrfToken().length, 64);
  assert.match(csrf.newCsrfToken(), /^[a-f0-9]{64}$/);
});

test("F-11 basis (unchanged): staff and retailer session cookies are HttpOnly + SameSite=Lax", async () => {
  const header = auth.sessionCookie("test-token-value");
  assert.match(header, /HttpOnly/, "staff session cookie is HttpOnly");
  assert.match(header, /SameSite=Lax/, "staff session cookie is SameSite=Lax");
  const cleared = auth.clearSessionCookie();
  assert.match(cleared, /SameSite=Lax/, "clearing the staff cookie keeps SameSite=Lax");
  const rHeader = links.retailerSessionCookie("test-token-value");
  assert.match(rHeader, /HttpOnly/, "retailer session cookie is HttpOnly");
  assert.match(rHeader, /SameSite=Lax/, "retailer session cookie is SameSite=Lax");
});
