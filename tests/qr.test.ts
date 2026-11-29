import { test } from "node:test";
import assert from "node:assert/strict";
import QRCode from "qrcode";

const verifyUrl = (code: string) => `https://example.com/receipts/verify?code=${code}`;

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
