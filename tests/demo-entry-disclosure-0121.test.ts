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
import { removeTestDir } from "./test-helpers.ts";

register("./auth-hooks.mjs", import.meta.url);

// The DB path is read when lib/db.ts is first imported, so the temp DB
// must be chosen BEFORE any app module is loaded. All dynamic imports
// are at the TOP of this file (see v0.11.12, test 216).
const dir = mkdtempSync(path.join(tmpdir(), "duemate-0121-test-"));
process.env.DATABASE_FILE = path.join(dir, "test.db");
delete process.env.DUEMATE_SEED_DEMO_STAFF;

const db = await import("../lib/db.ts");
const auth = await import("../lib/auth.ts");
const call = await import("../lib/call.ts");
const demoRoute = await import("../app/api/auth/demo/route.ts");

after(() => removeTestDir(dir, db));

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
function readSrc(rel: string): string {
  return readFileSync(path.join(repoRoot, rel), "utf8").replace(/\r\n/g, "\n");
}

function seedDemoData(): { shopId: number; invoiceId: number; demoId: number } {
  db.getDb().prepare("INSERT OR IGNORE INTO distributors (id, name) VALUES (1, 'D1')").run();
  const shopId = db.createShop("Karim Traders", "01710000002", 50000, 1);
  const invoiceId = db.createInvoice(shopId, "INV-221", 30000, "2026-12-12");
  const demoId = db.createUser("demo-staff-d1", auth.hashPassword("demo-d1-staff"), "staff", 1);
  db.setUserPassword(demoId, auth.hashPassword("demo-d1-staff"), new Date().toISOString());
  return { shopId, invoiceId, demoId };
}

function cleanup(fx: { shopId: number; invoiceId: number; demoId: number }, extraShopId?: number): void {
  db.getDb().prepare("DELETE FROM sessions WHERE user_id = ?").run(fx.demoId);
  db.getDb().prepare("DELETE FROM receipts WHERE promise_id IN (SELECT id FROM promises WHERE invoice_id = ?)").run(fx.invoiceId);
  db.getDb().prepare("DELETE FROM promises WHERE invoice_id = ?").run(fx.invoiceId);
  db.getDb().prepare("DELETE FROM invoices WHERE id = ?").run(fx.invoiceId);
  db.getDb().prepare("DELETE FROM shops WHERE id = ?").run(fx.shopId);
  if (extraShopId !== undefined) {
    db.getDb().prepare("DELETE FROM shops WHERE id = ?").run(extraShopId);
  }
  db.getDb().prepare("DELETE FROM users WHERE id = ?").run(fx.demoId);
}

function sessionsFor(userId: number): number {
  const row = db.getDb().prepare("SELECT COUNT(*) AS n FROM sessions WHERE user_id = ?").get(userId) as unknown as { n: number };
  return row.n;
}

// --- Item 3: AI disclosure ----------------------------------------------

test("greetingFallback states the caller is an automated assistant, in Bangla", () => {
  const fx = seedDemoData();
  try {
    const invoice = db.listInvoices().find((i) => i.id === fx.invoiceId)!;
    const shop = db.listShops().find((s) => s.id === fx.shopId)!;
    const greeting = call.greetingFallback(invoice, shop);
    assert.match(greeting, /স্বয়ংক্রিয় সহকারী/, "the greeting says automated assistant");
    assert.match(greeting, /আসসালামু আলাইকুম/);
    assert.match(greeting, /INV-221/);
    assert.match(greeting, /30,000/);
    assert.match(greeting, /বাকি আছে/);
    assert.doesNotMatch(greeting, /আমি DueMate থেকে বলছি/, "the old greeting never said it was automated");
  } finally {
    cleanup(fx);
  }
});

test("buildCallSystem instructs the model to disclose it is an automated assistant", () => {
  const fx = seedDemoData();
  try {
    const invoice = db.listInvoices().find((i) => i.id === fx.invoiceId)!;
    const shop = db.listShops().find((s) => s.id === fx.shopId)!;
    const prompt = call.buildCallSystem(invoice, shop, new Date("2026-12-01T10:00:00+06:00"));
    assert.match(prompt, /automated assistant/, "the model is told to say it is automated");
    assert.match(prompt, /স্বয়ংক্রিয় সহকারী/, "the exact Bangla phrase is in the instruction");
    assert.doesNotMatch(prompt, /say you are DueMate calling with permission/, "the old undisclosed greeting instruction is gone");
  } finally {
    cleanup(fx);
  }
});

// --- Item 1: demo entry ---------------------------------------------------

test("demo entry is hidden when the seed flag is off, and POST refuses without a session", async () => {
  const fx = seedDemoData();
  try {
    delete process.env.DUEMATE_SEED_DEMO_STAFF;
    const get = await demoRoute.GET();
    const getBody = (await get.json()) as { available: boolean };
    assert.equal(getBody.available, false, "flag off: no demo entry");
    const post = await demoRoute.POST();
    assert.equal(post.status, 404);
    assert.equal(sessionsFor(fx.demoId), 0, "refused POST creates no session");
  } finally {
    cleanup(fx);
  }
});

test("demo entry is offered on seed data with the flag on, and POST signs in demo-staff-d1", async () => {
  const fx = seedDemoData();
  process.env.DUEMATE_SEED_DEMO_STAFF = "true";
  try {
    const get = await demoRoute.GET();
    const getBody = (await get.json()) as { available: boolean; username?: string };
    assert.equal(getBody.available, true);
    assert.equal(getBody.username, "demo-staff-d1", "the demo username is named, never a hidden account");
    const post = await demoRoute.POST();
    assert.equal(post.status, 200);
    const postBody = (await post.json()) as { username: string; role: string; mustChangePassword: boolean };
    assert.equal(postBody.username, "demo-staff-d1");
    assert.equal(postBody.role, "staff");
    assert.equal(postBody.mustChangePassword, false, "demo staff sign straight in — no forced-change loop on stage");
    assert.ok(post.headers.get("Set-Cookie"), "a session cookie is set");
    assert.equal(sessionsFor(fx.demoId), 1, "exactly one session is created");
  } finally {
    delete process.env.DUEMATE_SEED_DEMO_STAFF;
    cleanup(fx);
  }
});

test("demo entry is refused when a real shop exists in the database", async () => {
  const fx = seedDemoData();
  const realShopId = db.createShop("Real Shop", "01719999999", 10000, 1);
  process.env.DUEMATE_SEED_DEMO_STAFF = "true";
  try {
    const get = await demoRoute.GET();
    const getBody = (await get.json()) as { available: boolean };
    assert.equal(getBody.available, false, "a real shop means the data is no longer only demo data");
    const post = await demoRoute.POST();
    assert.equal(post.status, 404);
    assert.equal(sessionsFor(fx.demoId), 0, "refused POST creates no session");
  } finally {
    delete process.env.DUEMATE_SEED_DEMO_STAFF;
    cleanup(fx, realShopId);
  }
});

test("demo entry is refused when the demo account is disabled", async () => {
  const fx = seedDemoData();
  db.getDb().prepare("UPDATE users SET active = 0 WHERE username = 'demo-staff-d1'").run();
  process.env.DUEMATE_SEED_DEMO_STAFF = "true";
  try {
    const get = await demoRoute.GET();
    const getBody = (await get.json()) as { available: boolean };
    assert.equal(getBody.available, false);
    const post = await demoRoute.POST();
    assert.equal(post.status, 404);
    assert.equal(sessionsFor(fx.demoId), 0);
  } finally {
    delete process.env.DUEMATE_SEED_DEMO_STAFF;
    cleanup(fx);
  }
});

// --- Item 2: landing proposition + real hero artefact ---------------------

test("hero receipt is the real seed receipt on demo data, and null on real data", () => {
  const fx = seedDemoData();
  try {
    const promiseId = Number(
      db.getDb().prepare("INSERT INTO promises (invoice_id, amount, promised_date, status) VALUES (?, ?, ?, 'KEPT')").run(fx.invoiceId, 15000, "2026-11-25").lastInsertRowid
    );
    db.getDb().prepare("INSERT INTO receipts (promise_id, code, hash) VALUES (?, ?, ?)").run(promiseId, "DM-1042", "test-hash-not-verified");
    const hero = db.getDemoHeroReceipt();
    assert.ok(hero, "demo seed data shows the artefact");
    assert.equal(hero.code, "DM-1042", "the receipt code is the real seed receipt, not a made-up number");
    assert.equal(hero.shop_name, "Karim Traders");
    assert.equal(hero.invoice_number, "INV-221");
    assert.equal(hero.amount, 15000);
    // A real shop anywhere in distributor 1 hides the artefact — no
    // real retailer's record ever appears on the public landing.
    const realShopId = db.createShop("Real Shop", "01719999999", 10000, 1);
    try {
      assert.equal(db.getDemoHeroReceipt(), null);
    } finally {
      db.getDb().prepare("DELETE FROM shops WHERE id = ?").run(realShopId);
    }
  } finally {
    cleanup(fx);
  }
});

test("landing carries the proposition, the who-pays line, and no payout wording", () => {
  const src = readSrc("app/page.tsx");
  assert.ok(
    src.includes("Unpaid wholesale invoices become dated promises your retailers set themselves — confirmed by a Bangla call, verified by receipt."),
    "the hero states the proposition in one sentence"
  );
  assert.ok(src.includes("Distributors pay the subscription. Retailers pay nothing."), "the who-pays line sits under the call-to-action");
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
  assert.ok(readSrc("lib/retailer-i18n.ts").includes("Groq (US)"), "retailer page states where voice goes");
  assert.ok(readSrc("app/LiveCall.tsx").includes("Groq (US)"), "demo call screen states where voice goes");
  assert.ok(readSrc("README.md").includes("Groq (US)"), "README states where voice goes");
  const login = readSrc("app/login/page.tsx");
  assert.ok(login.includes("Explore the demo"), "login page offers the demo entry");
  assert.ok(login.includes("demo-staff-d1"), "the demo username is printed on the entry");
});
