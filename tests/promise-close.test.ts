// v0.11.2, review item 2a: concurrent promise closes.
// The LOCKED check moved inside closePromise's transaction (conditional
// UPDATE ... WHERE status = 'LOCKED'): two simultaneous closes of one
// promise must admit exactly one closer — one 200, one 409, exactly
// one receipt — and a second close with a different outcome must never
// overwrite the first close's outcome.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { register } from "node:module";
import { mkdtempSync } from "node:fs";
import { removeTestDir } from "./test-helpers.ts";
import { tmpdir } from "node:os";
import path from "node:path";

register("./auth-hooks.mjs", import.meta.url);

const dir = mkdtempSync(path.join(tmpdir(), "duemate-close-test-"));
process.env.DATABASE_FILE = path.join(dir, "test.db");

const db = await import("../lib/db.ts");
const auth = await import("../lib/auth.ts");
const closeRoute = await import("../app/api/promises/close/route.ts");
const loginRoute = await import("../app/api/auth/login/route.ts");

after(() => {
  removeTestDir(dir, db);
});

const bossId = db.createUser("boss", auth.hashPassword("bosspass1"), "admin");
db.setUserPassword(bossId, auth.hashPassword("bosspass1"), new Date().toISOString());

const shop = db.createShop("Close Shop", "01710000021", 50000);
const invoice = db.createInvoice(shop, "INV-C1", 10000, "2026-12-20");

function cookieOf(res: Response): string | null {
  const getSetCookie = (res.headers as Headers & { getSetCookie?: () => string[] }).getSetCookie;
  const raw = getSetCookie?.call(res.headers)?.[0] ?? res.headers.get("set-cookie") ?? "";
  return raw.split(";")[0] || null;
}

async function bossSession(): Promise<string> {
  const res = await loginRoute.POST(
    new Request("http://localhost/api/auth/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ username: "boss", password: "bosspass1" }),
    })
  );
  assert.equal(res.status, 200, "fixture login as boss must succeed");
  const cookie = cookieOf(res);
  assert.ok(cookie, "fixture login must set a session cookie");
  return cookie;
}

async function closePromise(
  cookie: string,
  promiseId: number,
  outcome: "KEPT" | "BROKEN"
): Promise<{ res: Response; body: Record<string, unknown> }> {
  const res = await closeRoute.POST(
    new Request("http://localhost/api/promises/close", {
      method: "POST",
      headers: { "Content-Type": "application/json", cookie },
      body: JSON.stringify({ promiseId, outcome }),
    })
  );
  return { res, body: (await res.json()) as Record<string, unknown> };
}

test("2a: two simultaneous closes of one promise — one succeeds, one 409, exactly one receipt", async () => {
  const cookie = await bossSession();
  const promiseId = db.createPromise(invoice, 10000, "2026-12-20");
  const [first, second] = await Promise.all([
    closePromise(cookie, promiseId, "KEPT"),
    closePromise(cookie, promiseId, "KEPT"),
  ]);
  const statuses = [first.res.status, second.res.status].sort();
  assert.deepEqual(statuses, [200, 409], "exactly one close succeeds and one conflicts");
  const winner = first.res.status === 200 ? first : second;
  const loser = first.res.status === 409 ? first : second;
  assert.equal(winner.body.outcome, "KEPT");
  assert.match(String(winner.body.receiptCode), /^DM-[A-Z2-9]{16}$/);
  assert.match(String(loser.body.error), /already kept/i, "loser is told the promise is already closed");
  assert.equal(db.listReceipts().filter((r) => r.promise_id === promiseId).length, 1, "exactly one receipt minted");
  assert.equal(db.listPromises().find((p) => p.id === promiseId)?.status, "KEPT");
});

test("2a: a BROKEN close after a KEPT close is 409 and never overwrites the outcome", async () => {
  const cookie = await bossSession();
  const promiseId = db.createPromise(invoice, 5000, "2026-12-20");
  const kept = await closePromise(cookie, promiseId, "KEPT");
  assert.equal(kept.res.status, 200);
  const broken = await closePromise(cookie, promiseId, "BROKEN");
  assert.equal(broken.res.status, 409);
  assert.match(String(broken.body.error), /already kept/i);
  assert.equal(db.listPromises().find((p) => p.id === promiseId)?.status, "KEPT", "outcome stays KEPT");
  assert.equal(db.listReceipts().filter((r) => r.promise_id === promiseId).length, 1);
});

test("2a: db-level closePromise reports the loser instead of overwriting", () => {
  const promiseId = db.createPromise(invoice, 5000, "2026-12-20");
  const first = db.closePromise(promiseId, "KEPT");
  assert.equal(first.ok, true);
  assert.ok(first.receiptCode);
  const second = db.closePromise(promiseId, "BROKEN");
  assert.equal(second.ok, false);
  if (!second.ok) {
    assert.equal(second.alreadyClosed, true);
    assert.equal(second.status, "KEPT");
    assert.equal(second.receiptCode, first.receiptCode, "second close returns the same receipt, no duplicate row");
  }
  assert.equal(db.listPromises().find((p) => p.id === promiseId)?.status, "KEPT");
  assert.equal(db.listReceipts().filter((r) => r.promise_id === promiseId).length, 1);
});
