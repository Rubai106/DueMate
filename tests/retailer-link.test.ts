// v0.11.2, review item 2c: retailer-link prefetch.
// GET /retailer/link must NOT consume the token — link previews and
// scanners fetch every URL they see. GET only peeks and renders a
// confirmation page ("Open your bills — this link works once"); the
// POST from that page's button is what consumes the link and opens
// the retailer session. 24h expiry and single-use are unchanged.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { register } from "node:module";
import { mkdtempSync, readFileSync } from "node:fs";
import { removeTestDir, withCsrf } from "./test-helpers.ts";
import { tmpdir } from "node:os";
import path from "node:path";
// Static import (not a mid-file top-level await): phones.ts is a pure
// module with no imports. A `const phones = await import(...)` after
// test() definitions used to sit below the 2c tests, and Node 22's
// test runner can run already-registered tests AND the after() hook
// (which deletes this file's throwaway DB) while module evaluation
// pauses at that await — test 216 then minted against a fresh, empty
// DB and failed with a foreign-key error. Static imports resolve
// before any test is registered, so no such pause exists.
import * as phones from "../lib/phones.ts";
import { setupTestSchema, teardownTestSchema } from "./pg-test-setup.mjs";

register("./auth-hooks.mjs", import.meta.url);
const { schema, db } = await setupTestSchema("retailer_link",{disposable:true});


const retailerLinks = await import("../lib/retailer-links.ts");
const linkRoute = await import("../app/retailer/link/route.ts");

after(async () => {
  await teardownTestSchema(schema, db);
});

const shop = await db.createShop("Link Shop", "01710000023", 50000);

function linkUrl(token: string): string {
  return `http://localhost/retailer/link?token=${encodeURIComponent(token)}`;
}

async function getLink(token: string): Promise<{ res: Response; text: string }> {
  const res = await linkRoute.GET(new Request(linkUrl(token)));
  return { res, text: await res.text() };
}

async function postLink(token: string): Promise<Response> {
  return linkRoute.POST(new Request(linkUrl(token), withCsrf( { method: "POST" })));
}

function setCookieOf(res: Response): string {
  const getSetCookie = (res.headers as Headers & { getSetCookie?: () => string[] }).getSetCookie;
  const raw = getSetCookie?.call(res.headers)?.[0] ?? res.headers.get("set-cookie") ?? "";
  return raw.split(";")[0];
}

test("2c: GET does not consume — GET twice, then POST works and opens a session", async () => {
  const { token } = await retailerLinks.mintRetailerLink(shop);
  // A preview/scanner fetching the link twice must not burn it.
  const first = await getLink(token);
  assert.equal(first.res.status, 200);
  assert.match(first.text, /Open your bills — this link works once/);
  assert.match(first.text, /<form method="post"/, "confirmation page carries a POST button");
  const second = await getLink(token);
  assert.equal(second.res.status, 200);
  assert.match(second.text, /Open your bills — this link works once/);
  // The token is still unused after both GETs.
  assert.equal(await retailerLinks.peekRetailerLinkToken(token), shop);
  assert.equal(await retailerLinks.consumeRetailerLinkToken(token), shop, "still consumable after the GETs");
  // ...but that consume was the test's own check — mint a fresh link
  // for the real POST flow below.
  const fresh = await retailerLinks.mintRetailerLink(shop);
  await getLink(fresh.token);
  const posted = await postLink(fresh.token);
  assert.equal(posted.status, 303, "POST consumes and redirects to /retailer");
  assert.equal(posted.headers.get("Location"), "/retailer"); // v0.22.5 relative: proxy-safe
  const sessionCookie = setCookieOf(posted);
  assert.match(sessionCookie, /^duemate_retailer=/, "POST sets the retailer session cookie");
  // The session the POST opened is bound to this shop.
  const sessionReq = new Request("http://localhost/retailer", withCsrf( { headers: { cookie: sessionCookie } }));
  assert.equal(await retailerLinks.getRetailerShopId(sessionReq), shop);
  // And the link is now used up: GET and POST both refuse it.
  const afterGet = await getLink(fresh.token);
  assert.match(afterGet.text, /doesn&apos;t work/);
  const afterPost = await postLink(fresh.token);
  assert.equal(afterPost.status, 404, "used link is a 404 (v0.25.7 D10)");
  assert.match(await afterPost.text(), /doesn&apos;t work/);
});

test("2c: GET of an invalid, tampered or expired link explains itself and consumes nothing", async () => {
  const { token } = await retailerLinks.mintRetailerLink(shop);
  const tampered = token.slice(0, -2) + "xx";
  const bad = await getLink(tampered);
  assert.equal(bad.res.status, 404, "invalid link is a 404 (v0.25.7 D10)");
  assert.match(bad.text, /doesn&apos;t work/);
  assert.match(bad.text, /already been used/);
  const expired = await retailerLinks.mintRetailerLink(shop, -1000);
  const exp = await getLink(expired.token);
  assert.match(exp.text, /doesn&apos;t work/);
  // The untouched token is still fine afterwards.
  assert.equal(await retailerLinks.peekRetailerLinkToken(token), shop);
});

test("2c: POST of an already-used link does not open a session", async () => {
  const { token } = await retailerLinks.mintRetailerLink(shop);
  const first = await postLink(token);
  assert.equal(first.status, 303);
  const second = await postLink(token);
  assert.equal(second.status, 404, "second POST is a 404, not a redirect");
  assert.match(await second.text(), /doesn&apos;t work/);
  assert.equal(setCookieOf(second), "", "second POST sets no session cookie");
});

// --- WhatsApp send option (v0.11.5) --------------------------------------
// The wa.me number is the international form WITHOUT '+': 01XXXXXXXXX
// -> 8801XXXXXXXXX. Any stored spelling (+880/880/01) folds to the
// same chat. No usable phone -> null, and the panel disables the
// button instead of linking a wrong number.
// (phones is a static import at the top of this file — see the note
// there. It must not be a mid-file top-level await.)

test("wa.me: 01, +880 and 880 spellings all fold to the same 880 number", () => {
  assert.equal(phones.toWaMeNumber("01710000001"), "8801710000001");
  assert.equal(phones.toWaMeNumber("+8801710000001"), "8801710000001");
  assert.equal(phones.toWaMeNumber("8801710000001"), "8801710000001");
  assert.equal(phones.toWaMeNumber(" 0171-000-0001 "), "8801710000001");
  assert.equal(phones.toWaMeNumber("+880 1710 000001"), "8801710000001");
});

test("wa.me: no usable phone gives null — empty, landline, short, foreign, garbage", () => {
  assert.equal(phones.toWaMeNumber(""), null);
  assert.equal(phones.toWaMeNumber(null), null);
  assert.equal(phones.toWaMeNumber(undefined), null);
  assert.equal(phones.toWaMeNumber("022345678"), null, "landline is not a mobile");
  assert.equal(phones.toWaMeNumber("0171000001"), null, "10 digits is short");
  assert.equal(phones.toWaMeNumber("017100000011"), null, "12 digits is not a BD mobile");
  assert.equal(phones.toWaMeNumber("+1 415 555 0132"), null, "foreign number");
  assert.equal(phones.toWaMeNumber("not a number"), null);
});

test("wa.me: whatsappUrl carries the number and the message, link verbatim inside", () => {
  const link = "http://localhost:3101/retailer/link?token=abc123&x=1";
  const text = `আসসালামু আলাইকুম Rahela Store, আপনার DueMate বিলের লিংক: ${link} — একবার ব্যবহার করা যাবে, ২৪ ঘণ্টা বৈধ।`;
  const url = phones.whatsappUrl("01710000001", text);
  assert.ok(url?.startsWith("https://wa.me/8801710000001?text="), "number has no '+' and no spaces");
  assert.ok(!url!.includes(" "), "URL has no raw spaces");
  // Decoding the text parameter gives the message back exactly —
  // the link inside is verbatim, not rewritten or truncated.
  const decoded = decodeURIComponent(url!.split("?text=")[1]);
  assert.equal(decoded, text);
  assert.ok(decoded.includes(link), "link appears verbatim in the message");
  assert.match(decoded, /২৪ ঘণ্টা/, "message says 24 hours");
});

test("wa.me: whatsappUrl is null without a usable phone, whatever the message", () => {
  assert.equal(phones.whatsappUrl("", "hello"), null);
  assert.equal(phones.whatsappUrl("022345678", "hello"), null);
});

// --- Smooth dispute flow (2026-12-01) --------------------------------------
// The CallPanel dispute card's WhatsApp text (see app/CallPanel.tsx
// `disputeWhatsAppText`): it names the shop and the invoice, says the
// chat is about the dispute, and never asks for payment — the
// Dispute-First Gate stays shut while a dispute is open, so this is a
// person-to-person chat only. The component is .tsx, which node --test
// cannot import, so this test pins the message contract (same text the
// component builds) and the live-page check verifies the rendered
// wa.me link carries it. whatsappUrl-null for a missing phone is
// already covered above; the resolve-with-note route/db cases live in
// tests/calls.test.ts (Agent A).

function disputeWhatsAppText(shopName: string, invoiceNumber: string): string {
  return `Hello ${shopName} — this is DueMate, about the dispute on invoice ${invoiceNumber}. Can we talk it through?`;
}

test("dispute WhatsApp: message names the shop + invoice, says dispute, never asks for payment", () => {
  const text = disputeWhatsAppText("Rahela Store", "INV-219");
  const url = phones.whatsappUrl("01710000001", text);
  assert.ok(url?.startsWith("https://wa.me/8801710000001?text="), "wa.me link to the shop's phone");
  assert.ok(!url!.includes(" "), "URL has no raw spaces");
  const decoded = decodeURIComponent(url!.split("?text=")[1]);
  assert.equal(decoded, text, "the message arrives verbatim");
  assert.match(decoded, /Rahela Store/, "names the shop");
  assert.match(decoded, /INV-219/, "names the invoice");
  assert.match(decoded, /dispute/i, "says it is about the dispute");
  assert.doesNotMatch(decoded, /pay/i, "no payment ask — not even the word 'pay'");
  assert.doesNotMatch(decoded, /owe/i, "no 'owe'");
});

test("dispute WhatsApp: same message shape for another shop + invoice", () => {
  const decoded = decodeURIComponent(
    phones.whatsappUrl("+8801710000002", disputeWhatsAppText("Karim Traders", "INV-221"))!
      .split("?text=")[1]
  );
  assert.match(decoded, /Karim Traders/);
  assert.match(decoded, /INV-221/);
  assert.match(decoded, /dispute/i);
  assert.doesNotMatch(decoded, /pay/i);
  assert.doesNotMatch(decoded, /owe/i);
});

// --- One-tap WhatsApp direct-send (v0.11.5) -------------------------------
// The panel is a .tsx client component, which node --test cannot
// import, so these tests pin its source contract plus the real
// link -> wa.me chain underneath it. The live-page check verifies
// the rendered panel: button visible, confirmation line + Copy + QR
// after a tap, with the link URL displayed and the QR clickable.
const panelSrc = readFileSync(path.join(process.cwd(), "app", "RetailerLinkPanel.tsx"), "utf8");

test("direct-send: one tap creates the link via POST, then builds the wa.me URL with the returned link", async () => {
  assert.match(panelSrc, /Make a one-time link and send on WhatsApp/, "single one-tap button label");
  assert.match(panelSrc, /onClick=\{makeAndSend\}/, "button wired to the one-tap handler");
  const fetchAt = panelSrc.indexOf('fetch("/api/retailer/links"');
  assert.ok(fetchAt > -1, "handler POSTs to the links API");
  assert.match(panelSrc, /method: "POST"/, "link creation is a POST");
  const waAt = panelSrc.indexOf("whatsappUrl(shop.phone");
  assert.ok(waAt > fetchAt, "wa.me URL is built after the POST, from the returned link");
  assert.match(panelSrc, /waText\(shop\.name, made\)/, "message built from the just-made link");
  // The tab opens synchronously in the tap gesture (before the async
  // fetch), then navigates to the built URL — so a slow fetch can never
  // get the open blocked as a popup. No features argument: in this
  // Chromium a features string makes window.open return null even on a
  // real tap (probed live 2026-12-01); the opener link is cut with
  // win.opener = null instead.
  assert.match(panelSrc, /window\.open\("about:blank", "_blank"\)/, "blank tab opened in the click gesture, before the async fetch");
  const openAt = panelSrc.indexOf("win.location.href = href");
  assert.ok(openAt > waAt, "tab navigates to the built wa.me URL once the link exists");
  assert.doesNotMatch(panelSrc, /window\.open\("[^"]*", "[^"]*", "[^"]*"\)/, "no features argument on any window.open — it makes the call return null here");
  assert.match(panelSrc, /win\.opener = null/, "opener link cut programmatically instead");
  assert.match(panelSrc, /WhatsApp didn't open \(popup blocked\)/, "a blocked open says so plainly instead of claiming success");
});

test("direct-send: link URL displayed and QR clickable, WhatsApp URL never rendered", () => {
  // Staff asked to see/check the exact link they send: the made link
  // shows as a tappable URL and the QR is a link to the same place.
  assert.match(panelSrc, /href=\{link\}[^>]*>[\s\S]{0,200}?\{link\}<\/a>/, "the made link is displayed as a tappable URL");
  assert.match(panelSrc, /aria-label="Open the retailer link \(same as scanning the QR code\)"/, "the QR code itself is clickable");
  assert.ok(!panelSrc.includes("wa.me"), "no wa.me URL as text anywhere — it only lives in the whatsappUrl() handler result");
  assert.ok(!panelSrc.includes("href={waHref}"), "no WhatsApp anchor carrying the URL");
  assert.match(panelSrc, /Link made — WhatsApp opened for \$\{shop\.name\}\./, "after-send confirmation names the shop");
});

test("direct-send: the real chain — minted link + whatsappUrl gives a wa.me URL carrying the link verbatim", async () => {
  const { token } = await retailerLinks.mintRetailerLink(shop);
  const link = `http://localhost:3101/retailer/link?token=${token}`;
  const text = `আসসালামু আলাইকুম ${"Link Shop"}, আপনার DueMate বিলের লিংক: ${link} — একবার ব্যবহার করা যাবে, ২৪ ঘণ্টা বৈধ।`;
  const url = phones.whatsappUrl("01710000023", text);
  assert.ok(url?.startsWith("https://wa.me/8801710000023?text="), "one tap opens the shop's WhatsApp chat");
  const decoded = decodeURIComponent(url!.split("?text=")[1]);
  assert.equal(decoded, text, "the message arrives verbatim");
  assert.ok(decoded.includes(link), "the returned link is inside the message, verbatim");
  assert.match(decoded, /২৪ ঘণ্টা/, "message says 24 hours");
});

test("direct-send: disabled without a usable phone, with the existing note", () => {
  assert.match(panelSrc, /const waUsable = toWaMeNumber\(shop\?\.phone\) !== null/, "usability is the phone helper's verdict");
  assert.match(panelSrc, /disabled=\{busy \|\| !selShopId \|\| !waUsable\}/, "one-tap button disabled without a usable phone");
  assert.match(panelSrc, /Add the shop&apos;s phone number to send on WhatsApp\./, "existing no-phone note stays");
  assert.equal(phones.whatsappUrl("", "hello"), null, "no phone -> no wa.me URL at all");
});

test("direct-send: copy option makes a link first when there is none, then copies it", async () => {
  assert.match(panelSrc, /Copy link/, "copy option stays");
  assert.match(panelSrc, /Copied the bill link for/, "copied confirmation"); // v0.26.0: names the shop and shows the link
  const copyAt = panelSrc.indexOf("async function copy()");
  assert.ok(copyAt > -1, "copy handler exists");
  const makeFirst = panelSrc.indexOf("value = await makeLink()", copyAt);
  const writeAt = panelSrc.indexOf("await copyText(value)", copyAt);
  assert.ok(makeFirst > -1 && makeFirst < writeAt, "copy with no link yet makes one first, then copies (via the lib/clipboard.ts helper, v0.11.16)");
  assert.doesNotMatch(panelSrc, /Copy the link from the box below/, "old fallback naming the removed link box is gone");
});

test("direct-send: busy state, old button gone, QR stays", () => {
  assert.match(panelSrc, /Making link…/, "button shows 'Making link…' while the link is being made");
  assert.ok(!panelSrc.includes('"Make a one-time link"'), "old separate 'Make a one-time link' button is gone");
  assert.ok(!panelSrc.includes('"Making a link…"'), "old busy label is gone");
  assert.ok(!panelSrc.includes(">Send on WhatsApp<"), "old separate WhatsApp anchor is gone");
  assert.match(panelSrc, /QRCode\.toDataURL\(link/, "QR still renders from the same link after it is made");
  assert.match(panelSrc, /Or scan this QR at the shop — it opens the same one-time link\./, "QR caption unchanged");
});
