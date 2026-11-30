// v0.11.2, review item 2c: retailer-link prefetch.
// GET /retailer/link must NOT consume the token — link previews and
// scanners fetch every URL they see. GET only peeks and renders a
// confirmation page ("Open your bills — this link works once"); the
// POST from that page's button is what consumes the link and opens
// the retailer session. 24h expiry and single-use are unchanged.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { register } from "node:module";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

register("./auth-hooks.mjs", import.meta.url);

const dir = mkdtempSync(path.join(tmpdir(), "duemate-link-test-"));
process.env.DATABASE_FILE = path.join(dir, "test.db");

const db = await import("../lib/db.ts");
const retailerLinks = await import("../lib/retailer-links.ts");
const linkRoute = await import("../app/retailer/link/route.ts");

after(() => {
  rmSync(dir, { recursive: true, force: true });
});

const shop = db.createShop("Link Shop", "01710000023", 50000);

function linkUrl(token: string): string {
  return `http://localhost/retailer/link?token=${encodeURIComponent(token)}`;
}

async function getLink(token: string): Promise<{ res: Response; text: string }> {
  const res = await linkRoute.GET(new Request(linkUrl(token)));
  return { res, text: await res.text() };
}

async function postLink(token: string): Promise<Response> {
  return linkRoute.POST(new Request(linkUrl(token), { method: "POST" }));
}

function setCookieOf(res: Response): string {
  const getSetCookie = (res.headers as Headers & { getSetCookie?: () => string[] }).getSetCookie;
  const raw = getSetCookie?.call(res.headers)?.[0] ?? res.headers.get("set-cookie") ?? "";
  return raw.split(";")[0];
}

test("2c: GET does not consume — GET twice, then POST works and opens a session", async () => {
  const { token } = retailerLinks.mintRetailerLink(shop);
  // A preview/scanner fetching the link twice must not burn it.
  const first = await getLink(token);
  assert.equal(first.res.status, 200);
  assert.match(first.text, /Open your bills — this link works once/);
  assert.match(first.text, /<form method="post"/, "confirmation page carries a POST button");
  const second = await getLink(token);
  assert.equal(second.res.status, 200);
  assert.match(second.text, /Open your bills — this link works once/);
  // The token is still unused after both GETs.
  assert.equal(retailerLinks.peekRetailerLinkToken(token), shop);
  assert.equal(retailerLinks.consumeRetailerLinkToken(token), shop, "still consumable after the GETs");
  // ...but that consume was the test's own check — mint a fresh link
  // for the real POST flow below.
  const fresh = retailerLinks.mintRetailerLink(shop);
  await getLink(fresh.token);
  const posted = await postLink(fresh.token);
  assert.equal(posted.status, 302, "POST consumes and redirects to /retailer");
  assert.equal(posted.headers.get("Location"), "http://localhost/retailer");
  const sessionCookie = setCookieOf(posted);
  assert.match(sessionCookie, /^duemate_retailer=/, "POST sets the retailer session cookie");
  // The session the POST opened is bound to this shop.
  const sessionReq = new Request("http://localhost/retailer", { headers: { cookie: sessionCookie } });
  assert.equal(retailerLinks.getRetailerShopId(sessionReq), shop);
  // And the link is now used up: GET and POST both refuse it.
  const afterGet = await getLink(fresh.token);
  assert.match(afterGet.text, /doesn&apos;t work/);
  const afterPost = await postLink(fresh.token);
  assert.equal(afterPost.status, 200);
  assert.match(await afterPost.text(), /doesn&apos;t work/);
});

test("2c: GET of an invalid, tampered or expired link explains itself and consumes nothing", async () => {
  const { token } = retailerLinks.mintRetailerLink(shop);
  const tampered = token.slice(0, -2) + "xx";
  const bad = await getLink(tampered);
  assert.equal(bad.res.status, 200);
  assert.match(bad.text, /doesn&apos;t work/);
  assert.match(bad.text, /already been used/);
  const expired = retailerLinks.mintRetailerLink(shop, -1000);
  const exp = await getLink(expired.token);
  assert.match(exp.text, /doesn&apos;t work/);
  // The untouched token is still fine afterwards.
  assert.equal(retailerLinks.peekRetailerLinkToken(token), shop);
});

test("2c: POST of an already-used link does not open a session", async () => {
  const { token } = retailerLinks.mintRetailerLink(shop);
  const first = await postLink(token);
  assert.equal(first.status, 302);
  const second = await postLink(token);
  assert.equal(second.status, 200, "second POST is not a redirect");
  assert.match(await second.text(), /doesn&apos;t work/);
  assert.equal(setCookieOf(second), "", "second POST sets no session cookie");
});
