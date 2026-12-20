// v0.11.16 independent-review fix batch — Items 2 + 3: retailer
// balance-confirm on disputed invoices, and the retailer link page.
// Same tmpdir-DB + direct-Request pattern as tests/security.test.ts.
// All dynamic imports at the TOP (see tests/auto-call.test.ts).
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { register } from "node:module";
import { mkdtempSync } from "node:fs";
import { removeTestDir, withCsrf } from "./test-helpers.ts";
import { tmpdir } from "node:os";
import path from "node:path";
import { setupTestSchema, teardownTestSchema } from "./pg-test-setup.mjs";

register("./auth-hooks.mjs", import.meta.url);
const { schema, db } = await setupTestSchema("review_01116_retailer");

process.env.CALL_HOURS_START = "00:00";
process.env.CALL_HOURS_END = "23:59";
process.env.RETAILER_LINK_SECRET = "test-retailer-link-secret-01116";

const retailerLinks = await import("../lib/retailer-links.ts");
const retailerConfirmRoute = await import("../app/api/retailer/confirm/route.ts");
const linkRoute = await import("../app/retailer/link/route.ts");

after(async () => {
  delete process.env.CALL_HOURS_START;
  delete process.env.CALL_HOURS_END;
  delete process.env.RETAILER_LINK_SECRET;
  await teardownTestSchema(schema, db);
});

const shopA = await db.createShop("Review Shop A", "01710000001", 50000);
const invOpen = await db.createInvoice(shopA, "INV-R20", 10000, "2026-12-20");
const invDisputed = await db.createInvoice(shopA, "INV-R21", 8000, "2026-12-20");
await db.openDispute(invDisputed, "wrong amount", "WRONG_CHARGE");
const invSettled = await db.createInvoice(shopA, "INV-R22", 6000, "2026-12-20");
await db.settleInvoice(invSettled);

async function retailerSessionCookie(shopId: number): Promise<string> {
  const { token } = await retailerLinks.mintRetailerLink(shopId);
  assert.equal(await retailerLinks.consumeRetailerLinkToken(token), shopId);
  const sessionToken = await retailerLinks.createRetailerSessionToken(shopId);
  return `${retailerLinks.RETAILER_COOKIE}=${sessionToken}`;
}

async function postJson(
  handler: (req: Request, ...args: never[]) => Promise<Response>,
  url: string,
  cookie: string | null,
  body: Record<string, unknown>
): Promise<{ res: Response; body: Record<string, unknown> }> {
  const headers = new Headers({ "Content-Type": "application/json" });
  if (cookie) headers.set("cookie", cookie);
  const res = await handler(new Request(url, withCsrf( { method: "POST", headers, body: JSON.stringify(body) })));
  return { res, body: (await res.json()) as Record<string, unknown> };
}

test("item 2: balance-confirm on a disputed invoice is rejected, nothing recorded", async () => {
  const cookie = await retailerSessionCookie(shopA);
  const before = (await db.listConfirmationsForInvoice(invDisputed)).length;
  const disputed = await postJson(
    retailerConfirmRoute.POST as (req: Request) => Promise<Response>,
    "http://localhost/api/retailer/confirm",
    cookie,
    { invoiceId: invDisputed,balanceVersion:2, amount: 8000, note: "agreed" }
  );
  assert.equal(disputed.res.status, 409);
  assert.match(String(disputed.body.error), /disput/i, "the error says the invoice is disputed");
  assert.equal(
    (await db.listConfirmationsForInvoice(invDisputed)).length,
    before,
    "no confirmation was recorded for the disputed invoice"
  );
  assert.equal(
    (await db.listInvoices()).find((i) => i.id === invDisputed)?.status,
    "DISPUTED",
    "the dispute is untouched"
  );
});

test("item 2: open invoices still confirm; settled still rejected", async () => {
  const cookie = await retailerSessionCookie(shopA);
  const open = await postJson(
    retailerConfirmRoute.POST as (req: Request) => Promise<Response>,
    "http://localhost/api/retailer/confirm",
    cookie,
    { invoiceId: invOpen,balanceVersion:1, amount: 10000, note: "ok" }
  );
  assert.equal(open.res.status, 201);
  const settled = await postJson(
    retailerConfirmRoute.POST as (req: Request) => Promise<Response>,
    "http://localhost/api/retailer/confirm",
    cookie,
    { invoiceId: invSettled,balanceVersion:2, amount: 6000, note: "ok" }
  );
  assert.equal(settled.res.status, 409);
  assert.match(String(settled.body.error), /settled/);
});

test("item 3: retailer link page carries Referrer-Policy: no-referrer on every response", async () => {
  const { token } = await retailerLinks.mintRetailerLink(shopA);
  const good = await linkRoute.GET(new Request(`http://localhost/retailer/link?token=${token}`));
  assert.equal(good.status, 200);
  assert.equal(good.headers.get("Referrer-Policy"), "no-referrer", "valid-link page");
  const bad = await linkRoute.GET(new Request("http://localhost/retailer/link?token=not-a-token"));
  assert.equal(bad.status, 404, "invalid link is a 404 (v0.25.6 D10)");
  assert.equal(bad.headers.get("Referrer-Policy"), "no-referrer", "invalid-link page");
  const posted = await linkRoute.POST(new Request(`http://localhost/retailer/link?token=${token}`, withCsrf( { method: "POST" })));
  assert.equal(posted.status, 303, "POST consumes and redirects");
  assert.equal(posted.headers.get("Referrer-Policy"), "no-referrer", "POST redirect");
});

test("item 3: retailer link page loads no third-party resources", async () => {
  const { token } = await retailerLinks.mintRetailerLink(shopA);
  const good = await linkRoute.GET(new Request(`http://localhost/retailer/link?token=${token}`));
  const html = await good.text();
  assert.doesNotMatch(html, /<script/i, "no scripts at all, let alone external ones");
  assert.doesNotMatch(html, /<link/i, "no stylesheets or fonts");
  assert.doesNotMatch(html, /<img/i, "no images");
  assert.doesNotMatch(html, /src\s*=/i, "no src attributes");
  assert.doesNotMatch(html, /href\s*=\s*"https?:/i, "no absolute external links");
  assert.doesNotMatch(html, /url\(/i, "no CSS url() fetches");
  assert.doesNotMatch(html, /@import/i, "no CSS imports");
  // The invalid page carries no link at all (v0.25.6 D10: a
  // "Retailer view" link opened whatever session the browser held);
  // the valid page's only action is its own same-origin form.
  const bad = await linkRoute.GET(new Request("http://localhost/retailer/link?token=not-a-token"));
  const badHtml = await bad.text();
  assert.doesNotMatch(badHtml, /href\s*=\s*"https?:/i, "invalid page: no external links either");
  assert.doesNotMatch(badHtml, /href=/, "invalid page: no link into a retailer session");
});
