// Outstanding balance (v0.11.16, review P1 item 4): promise
// validation, call prompts, suggestions and offers use what is still
// owed — the invoice amount minus matched payments — never the
// original invoice total. A promise can never exceed what is still owed.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { register } from "node:module";
import { mkdtempSync } from "node:fs";
import { removeTestDir, withCsrf } from "./test-helpers.ts";
import { tmpdir } from "node:os";
import path from "node:path";
import { setupTestSchema, teardownTestSchema } from "./pg-test-setup.mjs";
// Fixture dates relative to Dhaka today + 7 days, not hardcoded:
// promise fixtures written against 2026-12-20 expired the next day.
import { addDaysISO } from "../lib/rules.ts";
import { dhakaTodayISO } from "../lib/dates.ts";
const BASE = addDaysISO(dhakaTodayISO(), 7);
const D = (offset: number) => addDaysISO(BASE, offset);


register("./auth-hooks.mjs", import.meta.url);
const { schema, db } = await setupTestSchema("outstanding_balance_01116");


const auth = await import("../lib/auth.ts");
const { validatePromiseAmount } = await import("../lib/rules.ts");
const call = await import("../lib/call.ts");
const promisesRoute = await import("../app/api/promises/route.ts");
const loginRoute = await import("../app/api/auth/login/route.ts");

after(() => teardownTestSchema(schema, db));

const bossId = await db.createUser("boss", auth.hashPassword("bosspass1"), "admin");
await db.setUserPassword(bossId, auth.hashPassword("bosspass1"), new Date().toISOString());

// Invoice 20000 with 12000 already paid (matched): outstanding is 8000.
const shop = await db.createShop("Outstanding Shop", "01710000061", 50000);
const inv = await db.createInvoice(shop, "INV-O1", 20000, D(0));
await db.recordPayment(inv, 12000, "CASH", "INV-O1", true);
const inv2 = await db.createInvoice(shop, "INV-O2", 20000, D(0));
await db.recordPayment(inv2, 12000, "CASH", "INV-O2", true);
const inv3 = await db.createInvoice(shop, "INV-O3", 20000, D(0));
await db.recordPayment(inv3, 12000, "CASH", "INV-O3", true);
const inv4 = await db.createInvoice(shop, "INV-O4", 20000, D(0));
await db.recordPayment(inv4, 12000, "CASH", "INV-O4", true);
await db.setPermission(shop, true, { capturedBy: "retailer", channel: "retailer-phone" }); // callable, for the phone-lock tests (retailer channel: v0.19.0 strict consent)

function cookieOf(res: Response): string | null {
  const getSetCookie = (res.headers as Headers & { getSetCookie?: () => string[] }).getSetCookie;
  const raw = getSetCookie?.call(res.headers)?.[0] ?? res.headers.get("set-cookie") ?? "";
  return raw.split(";")[0] || null;
}

async function bossSession(): Promise<string> {
  const res = await loginRoute.POST(
    new Request("http://localhost/api/auth/login", withCsrf( {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ username: "boss", password: "bosspass1" }),
    }))
  );
  assert.equal(res.status, 200);
  return cookieOf(res)!;
}

test("validatePromiseAmount measures against the outstanding balance", () => {
  assert.equal(validatePromiseAmount(8000, 8000), null, "exactly the outstanding balance is fine");
  assert.match(validatePromiseAmount(8001, 8000) ?? "", /exceeds the outstanding balance of ৳8,000/);
  assert.match(validatePromiseAmount(15000, 8000) ?? "", /exceeds the outstanding balance/);
});

test("lockPromiseAtomic refuses a promise above the outstanding balance, inside the transaction", async () => {
  const over = await db.lockPromiseAtomic(inv, 9000, D(0));
  assert.equal(over.ok, false);
  if (over.ok) return;
  assert.match(over.error, /exceeds the outstanding balance of ৳8,000/);
  assert.equal((await db.listPromises()).filter((p) => p.invoice_id === inv).length, 0, "the refused promise locked nothing");
  const exact = await db.lockPromiseAtomic(inv, 8000, D(0));
  assert.equal(exact.ok, true, "exactly the outstanding balance locks");
});

test("promises POST refuses above the outstanding balance; GET offers fit it", async () => {
  const cookie = await bossSession();
  const over = await promisesRoute.POST(
    new Request("http://localhost/api/promises", withCsrf( {
      method: "POST",
      headers: { "Content-Type": "application/json", cookie },
      body: JSON.stringify({ invoiceId: inv2, amount: 15000, promisedDate: D(0) }),
    }))
  );
  assert.equal(over.status, 400);
  assert.match(String((await over.json()).error), /exceeds the outstanding balance of ৳8,000/);

  const get = await promisesRoute.GET(
    new Request(`http://localhost/api/promises?invoiceId=${inv2}`, withCsrf( { headers: { cookie } }))
  );
  assert.equal(get.status, 200);
  const body = (await get.json()) as { options: { amount: number; label: string }[] };
  assert.deepEqual(body.options, []);
  assert.ok(body.options.every((o) => o.amount <= 8000), "no offer exceeds the outstanding balance");
  assert.equal((body as { nextAction?: string }).nextAction, "retailer_review");
  assert.doesNotMatch(JSON.stringify(body), /20,000/, "the original total never appears as an offer");
});

test("call prompts state the outstanding balance, never the original total", async () => {
  const invoice = (await db.listInvoices()).find((i) => i.id === inv3)!;
  const shopRow = (await db.listShops()).find((s) => s.id === shop)!;
  const prompt = await call.buildCallSystem(invoice, shopRow, new Date("2026-12-01T10:00:00+06:00"));
  assert.match(prompt, /Amount due: ৳8,000/, "the prompt asks for what is still owed");
  assert.doesNotMatch(prompt, /20,000/, "the original total must not appear");
  assert.match(prompt, /2,667/, "the minimum installment is a third of the outstanding balance");
  const greeting = await call.greetingFallback(invoice, shopRow);
  assert.match(greeting, /৳8,000 বাকি আছে/);
  assert.doesNotMatch(greeting, /20,000/);
});

test("lockAgreedPromise never locks more than the outstanding balance", async () => {
  // The retailer agreed 15000 on the phone, but only 8000 is still
  // owed. Batch 2, v0.13.0 (audit J-P0-07 E3): the old clamp is gone
  // — an amount above the outstanding is now REJECTED, never silently
  // locked at a different figure. Nothing is locked, and the correct
  // amount still locks afterwards.
  const locked = await call.lockAgreedPromise(inv4, D(0), 15000);
  assert.equal(locked.ok, false);
  if (locked.ok) return;
  assert.match(locked.error, /more than the outstanding balance/);
  const ok = await call.lockAgreedPromise(inv4, D(0), 8000);
  assert.equal(ok.ok, true, "exactly the outstanding balance still locks after the rejected attempt");
});
