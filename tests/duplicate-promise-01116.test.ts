// Duplicate promises (v0.11.16, review P1 item 3): one active promise
// per invoice. The check runs inside lockPromiseAtomic's transaction,
// so a second lock — even a racing one — is a conflict (409), never a
// second LOCKED row. Only LOCKED blocks: a KEPT/BROKEN promise frees
// the invoice for a new lock.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { register } from "node:module";
import { mkdtempSync } from "node:fs";
import { removeTestDir, withCsrf } from "./test-helpers.ts";
import { tmpdir } from "node:os";
import path from "node:path";
import { setupTestSchema, teardownTestSchema } from "./pg-test-setup.mjs";
// Fixture dates relative to Dhaka today + 7 days, not hardcoded:
// promise fixtures written against 2026-12-20 expired the next day
// (past promised dates are refused). Offsets preserve relationships.
import { addDaysISO } from "../lib/rules.ts";
import { dhakaTodayISO } from "../lib/dates.ts";
const BASE = addDaysISO(dhakaTodayISO(), 7);
const D = (offset: number) => addDaysISO(BASE, offset);


register("./auth-hooks.mjs", import.meta.url);
const { schema, db } = await setupTestSchema("duplicate_promise_01116");


const auth = await import("../lib/auth.ts");
const promisesRoute = await import("../app/api/promises/route.ts");
const loginRoute = await import("../app/api/auth/login/route.ts");

after(() => teardownTestSchema(schema, db));

const bossId = await db.createUser("boss", auth.hashPassword("bosspass1"), "admin");
await db.setUserPassword(bossId, auth.hashPassword("bosspass1"), new Date().toISOString());

const shop = await db.createShop("Dup Shop", "01710000051", 50000);
const inv = await db.createInvoice(shop, "INV-D1", 20000, D(0));
const inv2 = await db.createInvoice(shop, "INV-D2", 20000, D(0));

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

test("lockPromiseAtomic: a second lock on the same invoice is a duplicate conflict", async () => {
  const first = await db.lockPromiseAtomic(inv, 10000, D(0));
  assert.equal(first.ok, true);
  const second = await db.lockPromiseAtomic(inv, 5000, D(0));
  assert.equal(second.ok, false);
  if (second.ok) return;
  assert.equal(second.duplicate, true);
  assert.match(second.error, /already locked/);
  assert.equal(
    (await db.listPromises()).filter((p) => p.invoice_id === inv && p.status === "LOCKED").length,
    1,
    "exactly one LOCKED row survives"
  );
});

test("lockPromiseAtomic: closing the promise frees the invoice for a new lock", async () => {
  const promise = (await db.listPromises()).find((p) => p.invoice_id === inv && p.status === "LOCKED")!;
  await db.recordPayment(inv, 10000, "CASH", "verified fixture cash", true); // v0.28.0: kept needs verified money, so the fixture has it.
  assert.equal((await db.closePromise(promise.id, "KEPT")).ok, true);
  const again = await db.lockPromiseAtomic(inv, 8000, D(0));
  assert.equal(again.ok, true, "a KEPT promise does not block a new lock");
});

test("promises POST: staff record a proposal; once the retailer confirms, a second proposal is 409 with a plain message", async () => {
  // v0.24.0 (Promise Lock): a staff POST is a proposal awaiting the
  // retailer — it never locks a commitment by itself.
  const cookie = await bossSession();
  const first = await promisesRoute.POST(
    new Request("http://localhost/api/promises", withCsrf( {
      method: "POST",
      headers: { "Content-Type": "application/json", cookie },
      body: JSON.stringify({ invoiceId: inv2, amount: 10000, promisedDate: D(0) }),
    }))
  );
  assert.equal(first.status, 201);
  const firstBody = (await first.json()) as Record<string, unknown>;
  assert.equal(firstBody.state, "awaiting_retailer");
  assert.equal((await db.listPromises()).filter((p) => p.invoice_id === inv2 && p.status === "LOCKED").length, 0, "no commitment from a staff click");
  const { decideProposalAsRetailer } = await import("../lib/commitments.ts");
  const shopId = (await db.getPool().query("SELECT shop_id FROM invoices WHERE id=$1", [inv2])).rows[0].shop_id;
  assert.equal((await decideProposalAsRetailer(shopId, Number(firstBody.proposalId), "confirm", "retailer-link")).status, 201);
  const second = await promisesRoute.POST(
    new Request("http://localhost/api/promises", withCsrf( {
      method: "POST",
      headers: { "Content-Type": "application/json", cookie },
      body: JSON.stringify({ invoiceId: inv2, amount: 5000, promisedDate: D(0) }),
    }))
  );
  assert.equal(second.status, 409);
  const body = (await second.json()) as Record<string, unknown>;
  assert.match(String(body.error), /already locked/);
  assert.doesNotMatch(String(body.error), /\d{4,}/, "the conflict message carries no amounts");
  assert.equal(
    (await db.listPromises()).filter((p) => p.invoice_id === inv2 && p.status === "LOCKED").length,
    1
  );
});