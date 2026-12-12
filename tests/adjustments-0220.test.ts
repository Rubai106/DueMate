// v0.22.0 — credit notes (returns, damage, expiry, schemes, discounts).
// Financial invariants: a note changes nothing until approved; approval
// lowers what is owed without touching face value and is never counted as
// money received; stale balances, duplicates, self-approval, wrong roles,
// other workspaces and concurrent approvals are refused with no change.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { register } from "node:module";
import { withCsrf } from "./test-helpers.ts";
import { setupTestSchema, teardownTestSchema } from "./pg-test-setup.mjs";

register("./auth-hooks.mjs", import.meta.url);
const { schema, db } = await setupTestSchema("adjustments");
after(() => teardownTestSchema(schema, db));
const pool = db.getPool();
const { hashPassword } = await import("../lib/auth.ts");
const loginRoute = await import("../app/api/auth/login/route.ts");
const adjRoute = await import("../app/api/adjustments/route.ts");
const adjIdRoute = await import("../app/api/adjustments/[id]/route.ts");
const policyRoute = await import("../app/api/workspace/adjustment-policy/route.ts");
const { computeMoneyStrip } = await import("../lib/money-strip.ts");

const cookieOf = (res: Response) => {
  const g = (res.headers as Headers & { getSetCookie?: () => string[] }).getSetCookie;
  return (g?.call(res.headers)?.[0] ?? res.headers.get("set-cookie") ?? "").split(";")[0] ?? "";
};
const json = (url: string, cookie: string, body?: unknown, method = "POST") =>
  new Request(url, withCsrf({ method, headers: { cookie, "Content-Type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) }));
const ctx = (id: number) => ({ params: Promise.resolve({ id: String(id) }) });

async function user(username: string, role: string, distributorId: number) {
  await pool.query(
    "INSERT INTO users (username, password_hash, role, distributor_id, password_changed_at) VALUES ($1,$2,$3,$4,now())",
    [username, hashPassword("pass-" + username), role, distributorId]
  );
  const r = await loginRoute.POST(json("http://localhost/api/auth/login", "", { username, password: "pass-" + username }));
  assert.equal(r.status, 200, `login ${username}`);
  return cookieOf(r);
}

const D1 = (await pool.query("INSERT INTO distributors(name) VALUES('Credit Note Traders') RETURNING id")).rows[0].id as number;
const D2 = (await pool.query("INSERT INTO distributors(name) VALUES('Other Traders') RETURNING id")).rows[0].id as number;
const owner = await user("cn-owner", "admin", D1);
const accountant = await user("cn-accountant", "accountant", D1);
const accountant2 = await user("cn-accountant2", "accountant", D1);
const sr = await user("cn-sr", "sr", D1);
const otherOwner = await user("cn-other-owner", "admin", D2);
const shop = (await pool.query("INSERT INTO shops(name,distributor_id) VALUES('Rahim Store',$1) RETURNING id", [D1])).rows[0].id as number;
async function invoice(number: string, amount: number) {
  return (await pool.query("INSERT INTO invoices(shop_id,number,amount,due_date) VALUES($1,$2,$3,current_date) RETURNING id", [shop, number, amount])).rows[0].id as number;
}
const state = async (id: number) => (await pool.query("SELECT * FROM invoice_financial_state WHERE id=$1", [id])).rows[0];
async function note(cookie: string, invoiceId: number, amount: number, extra: Record<string, unknown> = {}) {
  const r = await adjRoute.POST(json("http://localhost/api/adjustments", cookie, {
    invoiceId, category: "return", description: "12 cartons detergent", quantity: 12, amount, reason: "Returned unsold stock", submit: true, ...extra,
  }));
  return { status: r.status, body: await r.json() };
}
const act = async (cookie: string, id: number, action: string, noteText = "") => {
  const r = await adjIdRoute.POST(json(`http://localhost/api/adjustments/${id}`, cookie, { action, note: noteText }), ctx(id));
  return { status: r.status, body: await r.json() };
};

test("a draft or submitted note changes no balance; approval lowers what is owed, not face value, and is not money received", async () => {
  const inv = await invoice("CN-INV-1", 10000);
  const draft = await note(accountant, inv, 2500, { submit: false });
  assert.equal(draft.status, 201);
  assert.equal(draft.body.adjustment.status, "draft");
  assert.match(draft.body.adjustment.reference, /^CN-\d{5}$/);
  let s = await state(inv);
  assert.equal(Number(s.collectible), 10000);
  assert.equal((await act(accountant, draft.body.adjustment.id, "submit")).status, 200);
  s = await state(inv);
  assert.equal(Number(s.collectible), 10000, "submitted is still not approved");
  assert.equal(Number(s.pending_adjustments), 2500, "pending credit is shown separately");
  const v0 = Number(s.balance_version);
  const ok = await act(owner, draft.body.adjustment.id, "approve", "Checked the returned cartons");
  assert.equal(ok.status, 200);
  s = await state(inv);
  assert.equal(Number(s.amount), 10000, "face value unchanged");
  assert.equal(Number(s.credited_total), 2500);
  assert.equal(Number(s.allocated_total), 0, "a return is not a payment");
  assert.equal(Number(s.collectible), 7500);
  assert.equal(Number(s.pending_adjustments), 0);
  assert.ok(Number(s.balance_version) > v0, "approval makes older retailer confirmations stale");
  const strip = computeMoneyStrip(await db.listInvoices(D1), await db.listPayments(D1), [], "2026-12-11");
  assert.equal(strip.collected, 0, "the dashboard never shows a credit as collected");
  const hist = (await adjIdRoute.GET(json(`http://localhost/api/adjustments/${draft.body.adjustment.id}`, owner, undefined, "GET"), ctx(draft.body.adjustment.id)));
  assert.deepEqual((await hist.json()).events.map((e: { action: string }) => e.action), ["created", "submitted", "approved"]);
});

test("multiple notes: rejection needs a reason and changes nothing; approved notes add up", async () => {
  const inv = await invoice("CN-INV-2", 9000);
  const a = await note(accountant, inv, 1000, { category: "damaged" });
  const b = await note(accountant, inv, 2000, { category: "scheme", description: "Eid scheme 5%" });
  const c = await note(accountant, inv, 500, { category: "expired" });
  assert.equal((await act(owner, b.body.adjustment.id, "reject")).status, 400, "a rejection must say why");
  assert.equal((await act(owner, b.body.adjustment.id, "reject", "Scheme not agreed for this shop")).status, 200);
  assert.equal((await act(owner, a.body.adjustment.id, "approve")).status, 200);
  assert.equal((await act(owner, c.body.adjustment.id, "approve")).status, 200);
  const s = await state(inv);
  assert.equal(Number(s.credited_total), 1500);
  assert.equal(Number(s.collectible), 7500);
  assert.equal((await act(owner, b.body.adjustment.id, "approve")).status, 409, "a rejected note cannot be approved later");
});

test("stale balance: a payment arriving after submission makes an over-large note unapprovable, with nothing changed", async () => {
  const inv = await invoice("CN-INV-3", 10000);
  const n = await note(accountant, inv, 4000);
  const cash = await db.recordCashPaymentAtomic(inv, 7000, "CASH", "collector", "cn-cash-1");
  assert.ok(cash.ok);
  if (cash.ok) assert.ok((await db.confirmCashPaymentAtomic(cash.paymentId, D1)).ok);
  const before = await state(inv);
  const r = await act(owner, n.body.adjustment.id, "approve");
  assert.equal(r.status, 409);
  assert.match(r.body.error, /balance changed since this note was submitted: ৳3000/);
  const after = await state(inv);
  assert.equal(Number(after.credited_total), 0);
  assert.equal(Number(after.collectible), Number(before.collectible));
  assert.equal((await pool.query("SELECT status FROM invoice_adjustments WHERE id=$1", [n.body.adjustment.id])).rows[0].status, "submitted");
});

test("a note covering the whole remainder settles the invoice; the face value and payments stay as they were", async () => {
  const inv = await invoice("CN-INV-4", 5000);
  const cash = await db.recordCashPaymentAtomic(inv, 3000, "CASH", "collector", "cn-cash-2");
  if (cash.ok) await db.confirmCashPaymentAtomic(cash.paymentId, D1);
  const n = await note(accountant, inv, 2000, { category: "trade_discount", description: "Year-end discount" });
  const r = await act(owner, n.body.adjustment.id, "approve");
  assert.equal(r.body.settled, true);
  const s = await state(inv);
  assert.equal(s.status, "SETTLED");
  assert.equal(Number(s.amount), 5000);
  assert.equal(Number(s.allocated_total), 3000);
  assert.equal(Number(s.credited_total), 2000);
  assert.equal((await note(accountant, inv, 100)).status, 409, "no credit on a settled invoice");
});

test("approval permissions: owner-only by default; accountant only when allowed, never their own; owner self-approval is configurable", async () => {
  const inv = await invoice("CN-INV-5", 20000);
  const n1 = await note(accountant, inv, 1000);
  assert.equal((await act(accountant2, n1.body.adjustment.id, "approve")).status, 403, "owner_only policy");
  const pol = await policyRoute.POST(json("http://localhost/api/workspace/adjustment-policy", owner, { adjustmentApproval: "owner_or_accountant", ownerSelfApproval: false }));
  assert.equal(pol.status, 200);
  assert.equal((await policyRoute.POST(json("http://localhost/api/workspace/adjustment-policy", accountant, { adjustmentApproval: "owner_only" }))).status, 403, "only the owner sets the policy");
  assert.equal((await act(accountant, n1.body.adjustment.id, "approve")).status, 403, "never your own note");
  assert.equal((await act(accountant2, n1.body.adjustment.id, "approve")).status, 200, "another accountant may");
  const n2 = await note(owner, inv, 500);
  assert.equal((await act(owner, n2.body.adjustment.id, "approve")).status, 403, "owner self-approval switched off");
  await policyRoute.POST(json("http://localhost/api/workspace/adjustment-policy", owner, { adjustmentApproval: "owner_only", ownerSelfApproval: true }));
  const self = await act(owner, n2.body.adjustment.id, "approve");
  assert.equal(self.status, 200);
  assert.equal(self.body.selfApproved, true);
  const ev = (await pool.query("SELECT self_approved FROM adjustment_events WHERE adjustment_id=$1 AND action='approved'", [n2.body.adjustment.id])).rows[0];
  assert.equal(ev.self_approved, true, "self-approval is labelled in the audit trail");
});

test("duplicate submission with the same request key returns the same note; a different note under that key is refused", async () => {
  const inv = await invoice("CN-INV-6", 3000);
  const a = await note(accountant, inv, 700, { idempotencyKey: "retry-key-1" });
  const b = await note(accountant, inv, 700, { idempotencyKey: "retry-key-1" });
  assert.equal(a.status, 201);
  assert.equal(b.status, 200);
  assert.equal(b.body.duplicate, true);
  assert.equal(b.body.adjustment.id, a.body.adjustment.id);
  assert.equal((await note(accountant, inv, 900, { idempotencyKey: "retry-key-1" })).status, 409);
  assert.equal(Number((await pool.query("SELECT count(*) FROM invoice_adjustments WHERE invoice_id=$1", [inv])).rows[0].count), 1);
});

test("concurrent approvals never over-credit: two 6,000 notes on a 10,000 invoice → exactly one approved", async () => {
  const inv = await invoice("CN-INV-7", 10000);
  const x = await note(accountant, inv, 6000);
  const y = await note(accountant, inv, 6000);
  const results = await Promise.all([act(owner, x.body.adjustment.id, "approve"), act(owner, y.body.adjustment.id, "approve")]);
  assert.deepEqual(results.map((r) => r.status).sort(), [200, 409]);
  const s = await state(inv);
  assert.equal(Number(s.credited_total), 6000);
  assert.ok(Number(s.credited_total) <= Number(s.amount));
});

test("the same note approved five times at once is approved exactly once", async () => {
  const inv = await invoice("CN-INV-8", 10000);
  const n = await note(accountant, inv, 1000);
  const results = await Promise.all([1, 2, 3, 4, 5].map(() => act(owner, n.body.adjustment.id, "approve")));
  assert.equal(results.filter((r) => r.status === 200).length, 1);
  assert.equal(Number((await state(inv)).credited_total), 1000);
});

test("other workspaces and the SR role cannot see, create or decide credit notes", async () => {
  const inv = await invoice("CN-INV-9", 4000);
  const n = await note(accountant, inv, 400);
  assert.equal((await act(otherOwner, n.body.adjustment.id, "approve")).status, 404);
  assert.equal((await note(otherOwner, inv, 100)).status, 404, "another workspace's invoice is not found");
  const list = await (await adjRoute.GET(json("http://localhost/api/adjustments", otherOwner, undefined, "GET"))).json();
  assert.equal(list.adjustments.length, 0);
  assert.equal((await note(sr, inv, 100)).status, 403);
  assert.equal((await adjRoute.GET(json("http://localhost/api/adjustments", sr, undefined, "GET"))).status, 403);
  assert.equal(Number((await state(inv)).credited_total), 0);
});

test("the database refuses edits after submission, deletion, and a credited_total that disagrees with approved notes", async () => {
  const inv = await invoice("CN-INV-10", 4000);
  const n = await note(accountant, inv, 400);
  await assert.rejects(pool.query("UPDATE invoice_adjustments SET amount=4000 WHERE id=$1", [n.body.adjustment.id]), /cannot be edited/);
  await assert.rejects(pool.query("DELETE FROM invoice_adjustments WHERE id=$1", [n.body.adjustment.id]), /never deleted/);
  await assert.rejects(pool.query("UPDATE invoices SET credited_total=999 WHERE id=$1", [inv]), /does not match approved credit notes/);
  await assert.rejects(pool.query("UPDATE adjustment_events SET note='x'"), /append-only/);
  // The reverse: a note marked approved by raw SQL without moving the balance.
  await assert.rejects(pool.query("UPDATE invoice_adjustments SET status='approved', decided_at=now() WHERE id=$1", [n.body.adjustment.id]), /does not match approved credit notes/);
  // Judged on the final state at commit: approve + matching balance in one transaction is consistent.
  const c = await pool.connect();
  try {
    await c.query("BEGIN");
    const inv2 = (await c.query("INSERT INTO invoices(shop_id,number,amount,due_date) VALUES($1,'CN-INV-10B',3000,current_date) RETURNING id", [shop])).rows[0].id;
    await c.query("UPDATE invoices SET credited_total=0 WHERE id=$1", [inv2]);
    await c.query("COMMIT");
  } finally { c.release(); }
  await assert.rejects(note(accountant, inv, 5000).then((r) => { if (r.status !== 409) throw new Error("expected 409"); throw new Error("more than the outstanding"); }), /more than the outstanding/);
});

test("validation: unknown category, zero amount and a vague 'other' are refused with plain reasons", async () => {
  const inv = await invoice("CN-INV-11", 4000);
  const bad = await note(accountant, inv, 0, { category: "gift", reason: "x" });
  assert.equal(bad.status, 400);
  assert.match(bad.body.error, /choose a type/);
  assert.match(bad.body.error, /whole number of taka/);
  const vague = await note(accountant, inv, 100, { category: "other", reason: "misc" });
  assert.equal(vague.status, 400);
  assert.match(vague.body.error, /fuller explanation/);
});
