// Postgres concurrency (v0.18.0): the four atomic helpers must admit
// exactly one winner when two callers race the same row. Each test
// fires the two calls in parallel against the live Neon schema — no
// mocks, no sleeps — and asserts the loser sees the loser's outcome
// instead of a second write.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { setupTestSchema, teardownTestSchema } from "./pg-test-setup.mjs";

// Fixture dates are relative to the upcoming Saturday (Dhaka), not
// hardcoded: these tests were written against Sat 2026-12-12 and the
// promise fixtures expired the next day. Offsets preserve the exact
// weekday/week relationships (D(0)=Saturday, D(2)=next Monday).
import { addDaysISO } from "../lib/rules.ts";
import { dhakaTodayISO } from "../lib/dates.ts";
const _today = dhakaTodayISO();
const BASE = addDaysISO(_today, (6 - new Date(_today + "T00:00:00Z").getUTCDay() + 7) % 7);
const D = (offset: number) => addDaysISO(BASE, offset);

const { schema, db } = await setupTestSchema("postgres_concurrency_0180", {disposable:true});

after(() => teardownTestSchema(schema, db));

let shopCounter = 0;
async function mkInvoice(amount = 10000, dueDate = D(0)): Promise<{ shop: number; inv: number }> {
  shopCounter += 1;
  const shop = await db.createShop("Concurrency Shop", `01710000${100 + shopCounter}`, 50000);
  const inv = await db.createInvoice(shop, `INV-C${Date.now()}${shopCounter}`, amount, dueDate);
  return { shop, inv };
}

test("concurrent lockPromiseAtomic on the same invoice admits exactly one lock", async () => {
  const { inv } = await mkInvoice(10000, D(0));
  const [first, second] = await Promise.all([
    db.lockPromiseAtomic(inv, 10000, D(0)),
    db.lockPromiseAtomic(inv, 10000, D(0)),
  ]);
  const winners = [first, second].filter((r) => r.ok);
  assert.equal(winners.length, 1, `exactly one lock wins, got ${JSON.stringify([first, second])}`);
  assert.equal([first, second].filter((r) => !r.ok).length, 1, "the loser is refused");
  const rows = (
    await db.getPool().query("SELECT COUNT(*) AS n FROM promises WHERE invoice_id = $1 AND status = 'LOCKED'", [inv])
  ).rows[0] as { n: number };
  assert.equal(rows.n, 1, "exactly one LOCKED promise row exists");
});

test("parallel retailer-link consume: exactly one call consumes the link", async () => {
  const { shop } = await mkInvoice();
  const linkId = await db.createRetailerLink(shop, "hash-concurrency-0180", "2099-01-01T00:00:00.000Z");
  const results = await Promise.all([db.consumeRetailerLink(linkId), db.consumeRetailerLink(linkId)]);
  assert.deepEqual(results.sort(), [false, true], "exactly one consume returns true");
  const row = (await db.getPool().query("SELECT used_at FROM retailer_links WHERE id = $1", [linkId])).rows[0] as {
    used_at: string | null;
  };
  assert.ok(row.used_at, "the link is marked used");
});

test("concurrent same-key cash payment: exactly one payment row", async () => {
  const { inv } = await mkInvoice(10000, D(0));
  const key = `idem-conc-${Date.now()}`;
  const [first, second] = await Promise.all([
    db.recordCashPaymentAtomic(inv, 5000, "CASH", "ref-conc-1", key),
    db.recordCashPaymentAtomic(inv, 5000, "CASH", "ref-conc-1", key),
  ]);
  assert.ok(first.ok && second.ok, `both calls answer ok, got ${JSON.stringify([first, second])}`);
  const fresh = [first, second].filter((r) => r.ok && !r.duplicate);
  const dupes = [first, second].filter((r) => r.ok && r.duplicate);
  assert.equal(fresh.length, 1, "exactly one call inserts the payment");
  assert.equal(dupes.length, 1, "the other call reports the duplicate");
  assert.equal(fresh[0].paymentId, dupes[0].paymentId, "both calls point at the same payment row");
  const rows = (
    await db.getPool().query("SELECT COUNT(*) AS n FROM payments WHERE idempotency_key = $1", [key])
  ).rows[0] as { n: number };
  assert.equal(rows.n, 1, "exactly one payment row carries the key");
});

test("duplicate bKash callback: the second settle is a no-op, the payment is recorded once", async () => {
  const { inv } = await mkInvoice(10000, D(0));
  const attempt = await db.createPaymentAttempt(inv, 10000);
  const first = await db.settleBkashPaymentAtomic(attempt.id, inv, 10000, "TRX-DUP-0180");
  assert.equal(first.settled, true, `first callback settles, got ${JSON.stringify(first)}`);
  const second = await db.settleBkashPaymentAtomic(attempt.id, inv, 10000, "TRX-DUP-0180");
  assert.equal(second.settled, false, "second callback does not settle again");
  assert.equal(second.alreadyVerified, true, "second callback reports already-verified");
  const rows = (
    await db.getPool().query("SELECT COUNT(*) AS n FROM payments WHERE invoice_id = $1 AND source = 'BKASH'", [inv])
  ).rows[0] as { n: number };
  assert.equal(rows.n, 1, "the payment is recorded exactly once");
});
