import { test } from "node:test";
import assert from "node:assert/strict";
import QRCode from "qrcode";
import { resolveAppBaseUrl, receiptVerifyUrl } from "../lib/urls.ts";

const verifyUrl = (code: string) => `https://example.com/receipts/verify?code=${code}`;

// --- receipt base-URL resolution (v0.10.0, item E) ------------------------
// The QR must encode an absolute URL on any deployed host, with no env
// var set. NEXT_PUBLIC_APP_URL still wins when it is set.

test("base URL: NEXT_PUBLIC_APP_URL wins when set, trailing slash stripped", () => {
  assert.equal(
    resolveAppBaseUrl({ envUrl: "https://duemate.example.com/", host: "other.example.com", forwardedProto: "http" }),
    "https://duemate.example.com"
  );
  assert.equal(
    resolveAppBaseUrl({ envUrl: "https://duemate.example.com", host: null, forwardedProto: null }),
    "https://duemate.example.com"
  );
});

test("base URL: host + x-forwarded-proto, no env var set", () => {
  assert.equal(
    resolveAppBaseUrl({ host: "duemate.onrender.com", forwardedProto: "https" }),
    "https://duemate.onrender.com"
  );
  // A proxy chain: the first proto is the client-facing one.
  assert.equal(
    resolveAppBaseUrl({ host: "duemate.onrender.com", forwardedProto: "https, http" }),
    "https://duemate.onrender.com"
  );
});

test("base URL: deployed host defaults to https when no protocol is given", () => {
  assert.equal(
    resolveAppBaseUrl({ host: "duemate.onrender.com" }),
    "https://duemate.onrender.com"
  );
  assert.equal(
    resolveAppBaseUrl({ host: "duemate.onrender.com", requestUrl: "https://duemate.onrender.com/" }),
    "https://duemate.onrender.com"
  );
});

test("base URL: localhost defaults to http when no protocol is given", () => {
  assert.equal(resolveAppBaseUrl({ host: "localhost:3000" }), "http://localhost:3000");
  assert.equal(resolveAppBaseUrl({ host: "127.0.0.1:3101" }), "http://127.0.0.1:3101");
  assert.equal(
    resolveAppBaseUrl({ host: "localhost:3000", requestUrl: "http://localhost:3000/" }),
    "http://localhost:3000"
  );
});

test("base URL: the request URL's protocol is used when no forwarded proto is present", () => {
  assert.equal(
    resolveAppBaseUrl({ host: "example.com", requestUrl: "http://example.com/" }),
    "http://example.com"
  );
  assert.equal(
    resolveAppBaseUrl({ host: "example.com", requestUrl: "not a url" }),
    "https://example.com",
    "an unparseable request URL falls back to the https default"
  );
});

test("base URL: no host means no base — the caller falls back to a relative URL", () => {
  assert.equal(resolveAppBaseUrl({}), "");
  assert.equal(resolveAppBaseUrl({ host: "  " }), "");
});

test("receipt verify URL is absolute when the base is resolved", () => {
  const base = resolveAppBaseUrl({ host: "duemate.onrender.com", forwardedProto: "https" });
  const url = receiptVerifyUrl(base, "DM-1042");
  assert.equal(url, "https://duemate.onrender.com/receipts/verify?code=DM-1042");
  assert.ok(url.startsWith("http"), "the QR encodes an absolute URL");
  assert.equal(receiptVerifyUrl("https://example.com/", "DM-1042"), "https://example.com/receipts/verify?code=DM-1042");
});

test("QR code for a receipt verify URL is a deterministic inline SVG", async () => {
  const a = await QRCode.toString(verifyUrl("DM-1042"), { type: "svg", margin: 1 });
  const b = await QRCode.toString(verifyUrl("DM-1042"), { type: "svg", margin: 1 });
  assert.equal(typeof a, "string");
  assert.ok(a.startsWith("<svg"), "SVG output starts with <svg");
  assert.ok(a.includes("<path"), "SVG output contains path data");
  assert.equal(a, b, "same receipt code always renders the same QR");
});

test("Different receipt codes render different QR codes", async () => {
  const a = await QRCode.toString(verifyUrl("DM-1042"), { type: "svg", margin: 1 });
  const b = await QRCode.toString(verifyUrl("DM-1043"), { type: "svg", margin: 1 });
  assert.notEqual(a, b);
});
