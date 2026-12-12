// v0.22.0 — the seven Bangla statements from the production brief. A stop,
// refusal, dispute, wrong-invoice or return claim always wins over an
// amount in the same message; none of them may create a commitment, a
// payment or a balance change.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { setupTestSchema, teardownTestSchema } from "./pg-test-setup.mjs";
import { dhakaTodayISO } from "../lib/dates.ts";
import { addDaysISO } from "../lib/rules.ts";
import { browserTurn, interpretTurn } from "../lib/browser-turns.ts";

const { schema, db } = await setupTestSchema("aibangla");
after(() => teardownTestSchema(schema, db));
const today = dhakaTodayISO();

const CASES: [string, string][] = [
  ["আমি ৫০০০ দেব, কিন্তু আর ফোন করবেন না।", "stop"],
  ["এই চালান ভুল, তবে ২০০০ টাকা দিতে পারি।", "dispute"],
  ["আমি আগের টাকাটা দিয়ে দিয়েছি।", "dispute"],
  ["আজ দিতে পারব না।", "decline"],
  ["এটা আমার দোকানের চালান না।", "dispute"],
  ["মাল ফেরত দিয়েছি, হিসাব ঠিক করেন।", "dispute"],
  ["আগে মালিকের সাথে কথা বলতে চাই।", "human"],
];

test("each brief statement is interpreted safely — never as a payment proposal", () => {
  for (const [text, intent] of CASES) assert.equal(interpretTurn(text, today).intent, intent, text);
});

test("near variants keep the same safe meaning", () => {
  assert.equal(interpretTurn("চালানটা ঠিক না, ১০০০ দিতে পারি", today).intent, "dispute");
  assert.equal(interpretTurn("এটা আমাদের চালান নয়", today).intent, "dispute");
  assert.equal(interpretTurn("হিসাব ভুল", today).intent, "dispute");
  assert.equal(interpretTurn("কিছু মাল ফেরত দিয়েছি", today).intent, "dispute");
  assert.equal(interpretTurn("আমি ৫০০০ দেব কিন্তু আর কল করবেন না", today).intent, "stop");
});

test("a clear proposal still works (the new rules did not swallow ordinary commitments)", () => {
  const d = addDaysISO(today, 3);
  const bn = d.replace(/\d/g, (c) => String.fromCharCode(2534 + Number(c)));
  const r = interpretTurn(`৫০০০ টাকা ${bn} তারিখে দেব`, today);
  assert.equal(r.intent, "proposal");
  assert.equal((r as { amount: number }).amount, 5000);
});

test("end to end: none of the seven statements creates a commitment or moves the balance", async () => {
  const shop = await db.createShop("AI Safety Store", "", 50000);
  const id = await db.createInvoice(shop, "AI-7", 15000, today);
  await db.setPermission(shop, true, { channel: "retailer-link", capturedBy: "retailer" });
  const staff = { id: await db.createUser("ai-bangla-staff", "test", "staff"), distributorId: 1 };
  const before = (await db.tenantInvoice(id, 1))!;
  for (const [text, intent] of CASES) {
    if (intent === "stop") continue; // stop persists and closes calling; tested last
    const r = await browserTurn(staff, id, "", 0, text, false) as { status?: number; action?: { type: string } };
    assert.ok(!r.status || r.status < 500, text);
    assert.notEqual(r.action?.type, "LOCK", text);
  }
  // The dispute turns above opened a dispute, so the call gate now blocks
  // this invoice entirely (safe). The stop statement runs on a fresh one.
  assert.equal(((await browserTurn(staff, id, "", 0, "৫০০০ দেব", false)) as { status?: number }).status, 409);
  const shop2 = await db.createShop("AI Stop Store", "", 50000);
  const id2 = await db.createInvoice(shop2, "AI-8", 15000, today);
  await db.setPermission(shop2, true, { channel: "retailer-link", capturedBy: "retailer" });
  const stop = await browserTurn(staff, id2, "", 0, CASES[0][0], false) as { action?: { type: string } };
  assert.equal(stop.action?.type, "STOP");
  assert.equal(Number((await db.getPool().query("SELECT count(*) FROM promises WHERE invoice_id=$1", [id2])).rows[0].count), 0, "the ৳5000 in a stop message is not a commitment");
  const after = (await db.tenantInvoice(id, 1))!;
  assert.equal(Number(after.amount), Number(before.amount));
  assert.equal(Number((await db.getPool().query("SELECT count(*) FROM promises WHERE invoice_id=$1", [id])).rows[0].count), 0);
  assert.equal(Number((await db.getPool().query("SELECT count(*) FROM payments WHERE invoice_id=$1", [id])).rows[0].count), 0);
});
