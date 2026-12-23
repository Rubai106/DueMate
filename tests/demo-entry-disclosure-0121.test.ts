// v0.12.1, post-§16 owner-approved batch — three small fixes (audit J):
// (1) demo entry on /login, flag-gated on seeded/demo state (J-P0-02);
// (2) landing proposition + real hero artefact (J-P2-01);
// (3) AI disclosure in every call greeting + privacy note (J-P0-08,
//     J-P1-06 disclosure copy only — no retention/deletion job).
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { register } from "node:module";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { removeTestDir, withCsrf } from "./test-helpers.ts";
import { setupTestSchema, teardownTestSchema } from "./pg-test-setup.mjs";

register("./auth-hooks.mjs", import.meta.url);
const { schema, db } = await setupTestSchema("demo_entry_disclosure_0121", {disposable:true});

// The DB path is read when lib/db.ts is first imported, so the temp DB
// must be chosen BEFORE any app module is loaded. All dynamic imports
// are at the TOP of this file (see v0.11.12, test 216).
delete process.env.DUEMATE_SEED_DEMO_STAFF;

const auth = await import("../lib/auth.ts");
const call = await import("../lib/call.ts");
const demoRoute = await import("../app/api/auth/demo/route.ts");

after(() => teardownTestSchema(schema, db));

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
function readSrc(rel: string): string {
  return readFileSync(path.join(repoRoot, rel), "utf8").replace(/\r\n/g, "\n");
}

async function seedDemoData(): Promise<{ shopId: number; invoiceId: number; demoId: number }> {
  await db.getPool().query("INSERT INTO distributors (id, name) OVERRIDING SYSTEM VALUE VALUES (1, 'D1') ON CONFLICT DO NOTHING");
  const shopId = await db.createShop("Karim Traders", "01710000002", 50000, 1);
  const invoiceId = await db.createInvoice(shopId, "INV-221", 30000, "2026-12-12");
  const demoId = await db.createUser("demo-staff-d1", auth.hashPassword("demo-d1-staff"), "staff", 1);
  await db.setUserPassword(demoId, auth.hashPassword("demo-d1-staff"), new Date().toISOString());
  return { shopId, invoiceId, demoId };
}

async function cleanup(fx: { shopId: number; invoiceId: number; demoId: number }, extraShopId?: number): Promise<void> {
  await db.getPool().query("DELETE FROM sessions WHERE user_id = $1", [fx.demoId]);
  await db.getPool().query("DELETE FROM receipts WHERE promise_id IN (SELECT id FROM promises WHERE invoice_id = $1)", [fx.invoiceId]);
  await db.getPool().query("DELETE FROM promises WHERE invoice_id = $1", [fx.invoiceId]);
  await db.getPool().query("DELETE FROM invoices WHERE id = $1", [fx.invoiceId]);
  await db.getPool().query("DELETE FROM shops WHERE id = $1", [fx.shopId]);
  if (extraShopId !== undefined) {
    await db.getPool().query("DELETE FROM shops WHERE id = $1", [extraShopId]);
  }
  await db.getPool().query("DELETE FROM users WHERE id = $1", [fx.demoId]);
}

async function sessionsFor(userId: number): Promise<number> {
  const row = (await db.getPool().query("SELECT COUNT(*) AS n FROM sessions WHERE user_id = $1", [userId])).rows[0] as unknown as { n: number };
  return row.n;
}

// --- Item 3: AI disclosure ----------------------------------------------

test("greetingFallback states the caller is an automated assistant, in Bangla", async () => {
  const fx = await seedDemoData();
  try {
    const invoice = (await db.listInvoices()).find((i) => i.id === fx.invoiceId)!;
    const shop = (await db.listShops()).find((s) => s.id === fx.shopId)!;
    const greeting = await call.greetingFallback(invoice, shop);
    assert.match(greeting, /স্বয়ংক্রিয় সহকারী/, "the greeting says automated assistant");
    assert.match(greeting, /আসসালামু আলাইকুম/);
    assert.doesNotMatch(greeting, /INV-221/, "no invoice identifier leaves for speech synthesis");
    assert.match(greeting, /30,000/);
    assert.match(greeting, /বাকি আছে/);
    assert.doesNotMatch(greeting, /আমি DueMate থেকে বলছি/, "the old greeting never said it was automated");
  } finally {
    await cleanup(fx);
  }
});

test("buildCallSystem instructs the model to disclose it is an automated assistant", async () => {
  const fx = await seedDemoData();
  try {
    const invoice = (await db.listInvoices()).find((i) => i.id === fx.invoiceId)!;
    const shop = (await db.listShops()).find((s) => s.id === fx.shopId)!;
    const prompt = await call.buildCallSystem(invoice, shop, new Date("2026-12-01T10:00:00+06:00"));
    assert.match(prompt, /automated assistant/, "the model is told to say it is automated");
    assert.match(prompt, /স্বয়ংক্রিয় সহকারী/, "the exact Bangla phrase is in the instruction");
    assert.doesNotMatch(prompt, /say you are DueMate calling with permission/, "the old undisclosed greeting instruction is gone");
  } finally {
    await cleanup(fx);
  }
});

// --- Item 1: demo entry ---------------------------------------------------

test("demo entry is hidden when the seed flag is off, and POST refuses without a session", async () => {
  const fx = await seedDemoData();
  try {
    delete process.env.DUEMATE_SEED_DEMO_STAFF;
    const get = await demoRoute.GET();
    const getBody = (await get.json()) as { available: boolean };
    assert.equal(getBody.available, false, "flag off: no demo entry");
    const post = await demoRoute.POST(new Request("http://localhost/api/auth/demo", withCsrf({ method: "POST" })));
    assert.equal(post.status, 404);
    assert.equal(await sessionsFor(fx.demoId), 0, "refused POST creates no session");
  } finally {
    await cleanup(fx);
  }
});

test("demo entry is offered on seed data with the flag on, and POST signs in demo-staff-d1", async () => {
  const fx = await seedDemoData();
  process.env.DUEMATE_SEED_DEMO_STAFF = "true";
  try {
    const get = await demoRoute.GET();
    const getBody = (await get.json()) as { available: boolean; username?: string };
    assert.equal(getBody.available, true);
    assert.equal(getBody.username, "demo-staff-d1", "the demo username is named, never a hidden account");
    const post = await demoRoute.POST(new Request("http://localhost/api/auth/demo", withCsrf({ method: "POST" })));
    assert.equal(post.status, 200);
    const postBody = (await post.json()) as { username: string; role: string; mustChangePassword: boolean };
    assert.equal(postBody.username, "demo-staff-d1");
    assert.equal(postBody.role, "staff");
    assert.equal(postBody.mustChangePassword, false, "demo staff sign straight in — no forced-change loop on stage");
    assert.ok(post.headers.get("Set-Cookie"), "a session cookie is set");
    assert.equal(await sessionsFor(fx.demoId), 1, "exactly one session is created");
  } finally {
    delete process.env.DUEMATE_SEED_DEMO_STAFF;
    await cleanup(fx);
  }
});

test("demo entry is refused when a real shop exists in the database", async () => {
  const fx = await seedDemoData();
  const realShopId = await db.createShop("Real Shop", "01719999999", 10000, 1);
  process.env.DUEMATE_SEED_DEMO_STAFF = "true";
  try {
    const get = await demoRoute.GET();
    const getBody = (await get.json()) as { available: boolean };
    assert.equal(getBody.available, false, "a real shop means the data is no longer only demo data");
    const post = await demoRoute.POST(new Request("http://localhost/api/auth/demo", withCsrf({ method: "POST" })));
    assert.equal(post.status, 404);
    assert.equal(await sessionsFor(fx.demoId), 0, "refused POST creates no session");
  } finally {
    delete process.env.DUEMATE_SEED_DEMO_STAFF;
    await cleanup(fx, realShopId);
  }
});

test("demo entry is refused when the demo account is disabled", async () => {
  const fx = await seedDemoData();
  await db.getPool().query("UPDATE users SET active = false WHERE username = 'demo-staff-d1'");
  process.env.DUEMATE_SEED_DEMO_STAFF = "true";
  try {
    const get = await demoRoute.GET();
    const getBody = (await get.json()) as { available: boolean };
    assert.equal(getBody.available, false);
    const post = await demoRoute.POST(new Request("http://localhost/api/auth/demo", withCsrf({ method: "POST" })));
    assert.equal(post.status, 404);
    assert.equal(await sessionsFor(fx.demoId), 0);
  } finally {
    delete process.env.DUEMATE_SEED_DEMO_STAFF;
    await cleanup(fx);
  }
});

// --- Item 2: landing proposition + real hero artefact ---------------------

test("hero receipt is the real seed receipt on demo data, and null on real data", async () => {
  const fx = await seedDemoData();
  try {
    const promiseId = Number(
      (await db.getPool().query("INSERT INTO promises (invoice_id, amount, promised_date, status) VALUES ($1, $2, $3, 'KEPT') RETURNING id", [fx.invoiceId, 15000, "2026-11-25"])).rows[0].id
    );
    await db.getPool().query("INSERT INTO receipts (promise_id, code, hash) VALUES ($1, $2, $3)", [promiseId, "DM-1042", "test-hash-not-verified"]);
    const hero = await db.getDemoHeroReceipt();
    assert.ok(hero, "demo seed data shows the artefact");
    assert.equal(hero.code, "DM-1042", "the receipt code is the real seed receipt, not a made-up number");
    assert.equal(hero.shop_name, "Karim Traders");
    assert.equal(hero.invoice_number, "INV-221");
    assert.equal(hero.amount, 15000);
    // A real shop anywhere in distributor 1 hides the artefact — no
    // real retailer's record ever appears on the public landing.
    const realShopId = await db.createShop("Real Shop", "01719999999", 10000, 1);
    try {
      assert.equal(await db.getDemoHeroReceipt(), null);
    } finally {
      await db.getPool().query("DELETE FROM shops WHERE id = $1", [realShopId]);
    }
  } finally {
    await cleanup(fx);
  }
});

test("landing carries the proposition, the who-pays line, and no payout wording", () => {
  const src = readSrc("app/page.tsx") + readSrc("app/Landing.tsx") + readSrc("lib/landing-copy.ts");
  assert.ok(
    src.includes("Check the bill, agree a date, and track each payment."),
    "the hero states the proposition in one sentence"
  );
  assert.ok(src.includes("Retailers use their controls free"), "the who-pays line sits under the call-to-action");
  assert.ok(src.includes("Verified receipts"), "the features card no longer says payouts");
  assert.ok(src.includes("getDemoHeroReceipt"), "the hero artefact is read from the database, not hardcoded");
  assert.ok(src.includes("/receipts/verify?code="), "the receipt code links to the public verifier");
  assert.ok(src.includes("Check this receipt — anyone can verify it"), "the verifier link is a button, not underlined text");
  assert.doesNotMatch(src, /underline/, "no underlined text action (v0.11.17 pin)");
  assert.doesNotMatch(src, /Working capital, without the wait/, "the old hero headline is gone");
  assert.doesNotMatch(src, /Verified payouts/, "the old features card is gone");
  assert.doesNotMatch(src, /Credit, invoicing and payouts/, "the old hero sub-line is gone");
});

// --- Item 3 (surfaces): privacy note + login demo entry -------------------

test("privacy note is on the retailer page, the demo screen, and the README; login offers the demo entry", () => {
  // v0.15.1, Batch 4, audit J-P1-13: the retailer disclosure lives
  // in the retailer dictionary now (it renders in Bangla by default),
  // not as a literal in page.tsx — the note itself is unchanged.
  // v0.25.0: DueMate places no calls, so the retailer page must not tell
  // retailers they will hear an automated assistant; it says a person may
  // call from their own phone, only with permission. Where AI is used (the
  // practice screen, the README) the Groq disclosure stays.
  assert.ok(!readSrc("lib/retailer-i18n.ts").includes("automated assistant"), "retailer page does not claim automated calls");
  assert.ok(readSrc("lib/retailer-i18n.ts").includes("DueMate never calls you"), "retailer page says DueMate never calls");
  assert.ok(readSrc("app/LiveCall.tsx").includes("Groq (US)"), "demo call screen states where voice goes");
  assert.ok(readSrc("README.md").includes("Groq (US)"), "README states where voice goes");
  const login = readSrc("app/login/page.tsx");
  assert.ok(login.includes("Explore the sample workspace"), "login page offers the sample entry");
  assert.ok(!login.includes("demo-staff-d1"), "the seed username is never printed on the entry");
});
