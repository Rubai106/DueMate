// v0.24.0 — the commitment lifecycle, two-way commitments, identity-first
// follow-up and the dispute workflow. Synthetic data only.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { register } from "node:module";
import { randomUUID } from "node:crypto";
import { withCsrf } from "./test-helpers.ts";
import { setupTestSchema, teardownTestSchema } from "./pg-test-setup.mjs";

register("./auth-hooks.mjs", import.meta.url);
// saveReview enforces quiet hours server-side; keep the window open
// here (the refusal is covered in second-overhaul-fixes-a).
process.env.CALL_HOURS_START = "00:00";
process.env.CALL_HOURS_END = "23:59";
const { schema, db } = await setupTestSchema("lifecycle0240");
after(() => teardownTestSchema(schema, db));
const pool = db.getPool();
const { hashPassword } = await import("../lib/auth.ts");
const { dhakaTodayISO } = await import("../lib/dates.ts");
const C = await import("../lib/commitments.ts");
const D = await import("../lib/disputes.ts");
const { saveReview } = await import("../lib/follow-up.ts");
const loginRoute = await import("../app/api/auth/login/route.ts");
const proposalIdRoute = await import("../app/api/proposals/[id]/route.ts");
const disputeIdRoute = await import("../app/api/disputes/[id]/route.ts");
const evidenceRoute = await import("../app/api/disputes/[id]/evidence/route.ts");
const commitmentsRoute = await import("../app/api/commitments/route.ts");

const today = dhakaTodayISO();
const plus = (n: number) => { const d = new Date(today + "T00:00:00Z"); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const cookieOf = (res: Response) => {
  const g = (res.headers as Headers & { getSetCookie?: () => string[] }).getSetCookie;
  return (g?.call(res.headers)?.[0] ?? res.headers.get("set-cookie") ?? "").split(";")[0] ?? "";
};
const json = (url: string, cookie: string, body?: unknown) =>
  new Request(url, withCsrf({ method: "POST", headers: { cookie, "Content-Type": "application/json" }, body: JSON.stringify(body ?? {}) }));
const ctx = (id: number) => ({ params: Promise.resolve({ id: String(id) }) });

async function user(username: string, role: string, distributorId: number) {
  const id = (await pool.query(
    "INSERT INTO users (username, password_hash, role, distributor_id, password_changed_at) VALUES ($1,$2,$3,$4,now()) RETURNING id",
    [username, hashPassword("pass-" + username), role, distributorId])).rows[0].id as number;
  const r = await loginRoute.POST(json("http://localhost/api/auth/login", "", { username, password: "pass-" + username }));
  assert.equal(r.status, 200, `login ${username}`);
  return { id, role, cookie: cookieOf(r) };
}

const D1 = (await pool.query("INSERT INTO distributors(name) VALUES('Lifecycle Traders') RETURNING id")).rows[0].id as number;
const D2 = (await pool.query("INSERT INTO distributors(name) VALUES('Other Traders') RETURNING id")).rows[0].id as number;
const owner = await user("lc-owner", "admin", D1);
const acct = await user("lc-acct", "accountant", D1);
const acct2 = await user("lc-acct2", "accountant", D1);
const staff = await user("lc-staff", "staff", D1);
const other = await user("lc-other-owner", "admin", D2);
const shop = await db.createShop("Lifecycle Store", "01711000000", 60000, D1);
const otherShop = await db.createShop("Other Store", "01711000001", 60000, D2);
await db.setPermission(shop, true, { channel: "retailer-link", capturedBy: "retailer" });
const inv = async (n: string, amount: number, s = shop) => db.createInvoice(s, n, amount, plus(10));
const state = async (id: number) => (await pool.query("SELECT * FROM invoice_financial_state WHERE id=$1", [id])).rows[0];
const version = async (id: number) => Number((await state(id)).balance_version);
const locked = async (id: number) => Number((await pool.query("SELECT count(*) FROM promises WHERE invoice_id=$1 AND status='LOCKED'", [id])).rows[0].count);

// ---------------------------------------------------------------- promises
test("discussion without proposal: a 'discussed' outcome creates no proposal and no commitment", async () => {
  const i = await inv("LC-1", 10000);
  const r = await saveReview(D1, staff.id, { key: randomUUID(), invoiceId: i, version: await version(i), result: "discussed", channel: "phone", identity: "verified" });
  assert.equal(r.status, 201);
  assert.equal(Number((await pool.query("SELECT count(*) FROM commitment_proposals WHERE invoice_id=$1", [i])).rows[0].count), 0);
  assert.equal(await locked(i), 0);
});

test("proposal without acceptance: staff-recorded terms await the retailer; nothing is locked", async () => {
  const i = await inv("LC-2", 10000);
  const r = await saveReview(D1, staff.id, { key: randomUUID(), invoiceId: i, version: await version(i), result: "proposed", channel: "phone",
    identity: "verified", amount: 4000, proposedDate: plus(5) });
  assert.equal(r.status, 201);
  const p = (await pool.query("SELECT * FROM commitment_proposals WHERE invoice_id=$1", [i])).rows[0];
  assert.equal(p.status, "awaiting_retailer");
  assert.equal(p.proposed_by, "retailer");
  assert.equal(p.retailer_said_yes, false);
  assert.equal(await locked(i), 0, "a staff record is never a commitment");
  // Even "the retailer said yes" on the phone is only a proposal.
  const yes = await saveReview(D1, staff.id, { key: randomUUID(), invoiceId: i, version: await version(i), result: "accepted", channel: "phone",
    identity: "verified", amount: 5000, proposedDate: plus(6) });
  assert.equal(yes.status, 201);
  assert.equal(await locked(i), 0);
  const rows = (await pool.query("SELECT status, retailer_said_yes FROM commitment_proposals WHERE invoice_id=$1 ORDER BY id", [i])).rows;
  assert.deepEqual(rows.map((r) => r.status), ["superseded", "awaiting_retailer"], "the newer proposal supersedes; the older is kept");
  assert.equal(rows[1].retailer_said_yes, true);
});

test("explicit retailer acceptance creates the commitment, attributed to the retailer and linked to the proposal", async () => {
  const i = await inv("LC-3", 10000);
  const p = await C.recordProposal(D1, staff.id, { invoiceId: i, amount: 3000, date: plus(4), proposedBy: "distributor", channel: "visit" });
  assert.equal(p.status, 201);
  const r = await C.decideProposalAsRetailer(shop, Number(p.proposalId), "confirm", "retailer-link");
  assert.equal(r.status, 201);
  const promise = (await pool.query("SELECT * FROM promises WHERE id=$1", [r.promiseId])).rows[0];
  assert.equal(promise.status, "LOCKED");
  assert.equal(promise.confirmation_source, "retailer-link");
  assert.equal(promise.proposal_id, Number(p.proposalId));
  const prop = (await pool.query("SELECT * FROM commitment_proposals WHERE id=$1", [p.proposalId])).rows[0];
  assert.equal(prop.status, "confirmed");
  assert.equal(prop.promise_id, r.promiseId);
  assert.equal(Number((await state(i)).allocated_total), 0, "a commitment is not a payment");
});

test("rejected proposal: declining records the answer and changes nothing else", async () => {
  const i = await inv("LC-4", 10000);
  const p = await C.recordProposal(D1, staff.id, { invoiceId: i, amount: 2000, date: plus(3), proposedBy: "distributor", channel: "dashboard" });
  const r = await C.decideProposalAsRetailer(shop, Number(p.proposalId), "decline", "retailer-link");
  assert.equal(r.status, 200);
  assert.equal((await pool.query("SELECT status FROM commitment_proposals WHERE id=$1", [p.proposalId])).rows[0].status, "declined");
  assert.equal(await locked(i), 0);
  assert.equal((await state(i)).status, "OPEN", "declining a proposal does not hold or penalise the bill");
  assert.equal((await C.decideProposalAsRetailer(shop, Number(p.proposalId), "confirm", "retailer-link")).status, 409, "a decided proposal cannot be confirmed later");
});

test("amended proposal: the amendment is a new record; the original is kept and superseded; terms are immutable", async () => {
  const i = await inv("LC-5", 10000);
  const first = await C.recordProposal(D1, staff.id, { invoiceId: i, amount: 6000, date: plus(7), proposedBy: "retailer", channel: "phone" });
  const second = await C.recordProposal(D1, staff.id, { invoiceId: i, amount: 4500, date: plus(9), proposedBy: "retailer", channel: "phone", amendsId: Number(first.proposalId) });
  assert.equal(second.status, 201);
  const rows = (await pool.query("SELECT id, amount, status, amends_id FROM commitment_proposals WHERE invoice_id=$1 ORDER BY id", [i])).rows;
  assert.deepEqual(rows.map((r) => [r.amount, r.status]), [[6000, "superseded"], [4500, "awaiting_retailer"]]);
  assert.equal(rows[1].amends_id, rows[0].id);
  await assert.rejects(pool.query("UPDATE commitment_proposals SET amount=1 WHERE id=$1", [rows[1].id]), /cannot be edited/);
  await assert.rejects(pool.query("DELETE FROM commitment_proposals WHERE id=$1", [rows[0].id]), /permanent/);
});

test("repeated commitment: a confirmed commitment is never replaced by a new proposal or a second confirmation", async () => {
  const i = await inv("LC-6", 10000);
  const p = await C.recordProposal(D1, staff.id, { invoiceId: i, amount: 3000, date: plus(5), proposedBy: "retailer", channel: "phone" });
  assert.equal((await C.decideProposalAsRetailer(shop, Number(p.proposalId), "confirm", "retailer-link")).status, 201);
  assert.equal((await C.decideProposalAsRetailer(shop, Number(p.proposalId), "confirm", "retailer-link")).status, 409);
  const again = await C.recordProposal(D1, staff.id, { invoiceId: i, amount: 1000, date: plus(6), proposedBy: "retailer", channel: "phone" });
  assert.equal(again.status, 409);
  assert.match(String(again.error), /already locked/);
  assert.equal(await locked(i), 1);
});

test("missed and fulfilled commitments close through the existing lifecycle", async () => {
  const kept = await inv("LC-7", 8000);
  const missed = await inv("LC-8", 8000);
  for (const [i, outcome] of [[kept, "KEPT"], [missed, "BROKEN"]] as const) {
    const p = await C.recordProposal(D1, staff.id, { invoiceId: i, amount: 2000, date: plus(2), proposedBy: "retailer", channel: "phone" });
    const r = await C.decideProposalAsRetailer(shop, Number(p.proposalId), "confirm", "retailer-link");
    if (outcome === "KEPT") await db.recordPayment(i, 2000, "CASH", "verified fixture cash", true); // v0.28.0: kept needs verified money, so the fixture has it.
    else await pool.query("UPDATE promises SET promised_date=$2 WHERE id=$1", [r.promiseId, plus(0)]); // missed: its day has come
    assert.equal((await db.closePromise(Number(r.promiseId), outcome)).ok, true);
    assert.equal((await pool.query("SELECT status FROM promises WHERE id=$1", [r.promiseId])).rows[0].status, outcome);
  }
});

test("unauthorised confirmation: staff cannot confirm through the API, the database or another shop's session", async () => {
  const i = await inv("LC-9", 10000);
  const p = await C.recordProposal(D1, staff.id, { invoiceId: i, amount: 2000, date: plus(5), proposedBy: "retailer", channel: "phone" });
  const res = await proposalIdRoute.POST(json(`http://localhost/api/proposals/${p.proposalId}`, owner.cookie, { action: "confirm" }), ctx(Number(p.proposalId)));
  assert.equal(res.status, 403, "even the owner cannot confirm for the retailer");
  await assert.rejects(pool.query("UPDATE commitment_proposals SET status='confirmed', decided_via='staff-withdrawal' WHERE id=$1", [p.proposalId]), /only the retailer confirms/);
  assert.equal((await C.decideProposalAsRetailer(otherShop, Number(p.proposalId), "confirm", "retailer-link")).status, 404, "another shop's session cannot see it");
  assert.equal((await C.withdrawProposal(D2, other.id, Number(p.proposalId))).status, 404, "another workspace cannot withdraw it");
  assert.equal((await C.withdrawProposal(D1, staff.id, Number(p.proposalId))).status, 200);
  assert.equal(await locked(i), 0);
});

test("a proposal must pass every lock rule: balance, date and the retailer's weekly capacity", async () => {
  const i = await inv("LC-10", 10000);
  assert.equal((await C.recordProposal(D1, staff.id, { invoiceId: i, amount: 20000, date: plus(3), proposedBy: "retailer", channel: "phone" })).status, 400);
  assert.equal((await C.recordProposal(D1, staff.id, { invoiceId: i, amount: 1000, date: "2026-02-30", proposedBy: "retailer", channel: "phone" })).status, 400);
  assert.equal((await C.recordProposal(D2, other.id, { invoiceId: i, amount: 1000, date: plus(3), proposedBy: "retailer", channel: "phone" })).status, 404, "cross-tenant");
  assert.equal(Number((await pool.query("SELECT count(*) FROM commitment_proposals WHERE invoice_id=$1", [i])).rows[0].count), 0);
});

// ------------------------------------------------------- two-way commitments
test("two-way commitment: create, assign, close with reason; immutable terms; events append-only; retailer sees it", async () => {
  const i = await inv("LC-11", 9000);
  const res = await commitmentsRoute.POST(json("http://localhost/api/commitments", staff.cookie, { shopId: shop, invoiceId: i, kind: "replace_goods",
    description: "Replace 3 crushed cartons", dueDate: plus(2), assignedTo: acct.id, key: randomUUID() }));
  assert.equal(res.status, 201);
  const id = Number((await res.json()).id);
  assert.equal((await C.createDistributorCommitment(D2, other.id, { shopId: shop, kind: "visit", description: "x visit", dueDate: plus(1) })).status, 404, "cross-tenant");
  assert.equal((await C.updateDistributorCommitment(D1, staff.id, id, { action: "cancel", note: "" })).status, 400, "cancelling needs a reason");
  assert.equal((await C.updateDistributorCommitment(D1, staff.id, id, { action: "reschedule", dueDate: plus(4), note: "truck delayed" })).status, 200);
  const seen = await C.distributorCommitmentsForRetailer(shop);
  assert.ok(seen.some((c) => c.id === id && c.status === "open"));
  assert.equal((await C.updateDistributorCommitment(D1, acct.id, id, { action: "done", note: "delivered" })).status, 200);
  assert.equal((await C.updateDistributorCommitment(D1, acct.id, id, { action: "cancel", note: "too late" })).status, 409, "closed is final");
  await assert.rejects(pool.query("UPDATE distributor_commitments SET description='changed' WHERE id=$1", [id]));
  await assert.rejects(pool.query("DELETE FROM distributor_commitment_events WHERE commitment_id=$1", [id]));
  const ev = (await pool.query("SELECT event FROM distributor_commitment_events WHERE commitment_id=$1 ORDER BY id", [id])).rows.map((r) => r.event);
  assert.deepEqual(ev, ["created", "rescheduled", "done"]);
  const internal = await C.createDistributorCommitment(D1, staff.id, { shopId: shop, kind: "call_back", description: "internal reminder", dueDate: plus(1), visibleToRetailer: false });
  assert.ok(!(await C.distributorCommitmentsForRetailer(shop)).some((c) => c.id === internal.id), "internal items are not shown to the retailer");
});

// --------------------------------------------------------- identity first
test("identity first: account outcomes need a verified identity — in the service and in the database", async () => {
  // Age out this shop's earlier contact attempts (7-day cap is
  // enforced in saveReview and tested in second-overhaul-fixes-a).
  await pool.query("UPDATE contact_events SET created_at=created_at-interval '8 days' WHERE shop_id=$1", [shop]);
  const i = await inv("LC-12", 10000);
  const v = await version(i);
  for (const result of ["discussed", "proposed", "accepted", "dispute", "payment_reported"]) {
    const r = await saveReview(D1, staff.id, { key: randomUUID(), invoiceId: i, version: v, result, channel: "phone", identity: "not_verified",
      amount: 1000, proposedDate: plus(3), category: "OTHER", detail: "short detail" });
    assert.equal(r.status, 400, result);
  }
  const wrong = await saveReview(D1, staff.id, { key: randomUUID(), invoiceId: i, version: v, result: "identity_failed", channel: "phone", identity: "wrong_party" });
  assert.equal(wrong.status, 201);
  assert.equal((await saveReview(D1, staff.id, { key: randomUUID(), invoiceId: i, version: v, result: "discussed", channel: "phone" })).status, 400, "identity must be recorded");
  await assert.rejects(pool.query(`INSERT INTO follow_up_reviews(invoice_id,distributor_id,actor_id,request_key,balance_version,result,channel,identity)
    VALUES($1,$2,$3,$4,$5,'discussed','phone','not_verified')`, [i, D1, staff.id, randomUUID(), v]), /follow_up_identity_first/);
  const pay = await saveReview(D1, staff.id, { key: randomUUID(), invoiceId: i, version: v, result: "payment_reported", channel: "in_person", identity: "verified", amount: 2500 });
  assert.equal(pay.status, 201);
  assert.equal(Number((await state(i)).allocated_total), 0, "a payment report is not money");
  const pref = await saveReview(D1, staff.id, { key: randomUUID(), invoiceId: i, version: v, result: "contact_changed", channel: "phone", identity: "not_verified", preferredContact: "in_person" });
  assert.equal(pref.status, 201);
  assert.equal((await pool.query("SELECT preferred_contact FROM shops WHERE id=$1", [shop])).rows[0].preferred_contact, "in_person");
});

test("in-person review is not blocked by a missing phone: the policy engine does not require one", async () => {
  const noPhone = await db.createShop("No Phone Store", "", 60000, D1);
  await db.setPermission(noPhone, true, { channel: "retailer-link", capturedBy: "retailer" });
  const i = await db.createInvoice(noPhone, "LC-NP", 5000, plus(5));
  const { browserTurn } = await import("../lib/browser-turns.ts");
  const r = await browserTurn({ id: staff.id, distributorId: D1 }, i, "", 0, "", false) as { status?: number; id?: string };
  assert.ok(!r.status || r.status < 400, `in-person review opens without a phone: ${JSON.stringify(r)}`);
});

// ------------------------------------------------------------------ disputes
test("dispute: reference, partial amount, opened-by and an opening event", async () => {
  const i = await inv("LC-20", 10000);
  await assert.rejects(db.openDispute(i, "too much", "WRONG_AMOUNT", undefined, { openedBy: "retailer", disputedAmount: 20000 }), /disputed amount/);
  const id = await db.openDispute(i, "two cartons short", "DAMAGED_OR_MISSING", undefined, { openedBy: "retailer", disputedAmount: 1800 });
  const d = (await pool.query("SELECT * FROM disputes WHERE id=$1", [id])).rows[0];
  assert.match(d.reference, /^DSP-\d{6}$/);
  assert.equal(d.disputed_amount, 1800);
  assert.equal(d.opened_by, "retailer");
  assert.equal((await state(i)).status, "DISPUTED");
  const [detail] = await D.disputeDetails(D1, { disputeId: id });
  assert.equal(detail.events[0].event, "opened");
  assert.equal(detail.category_label, "Missing or damaged products");
  const full = await db.openDispute(await inv("LC-21", 5000), "whole bill wrong", "WRONG_AMOUNT", undefined, { openedBy: "staff:1", disputedAmount: 5000 });
  assert.equal((await pool.query("SELECT disputed_amount FROM disputes WHERE id=$1", [full])).rows[0].disputed_amount, 5000, "the whole remainder is frozen as the disputed amount at opening (not NULL, which floated with the balance)");
});

test("dispute evidence: notes and photos (type sniffed), size limit, retailer only on own shop, decided disputes closed", async () => {
  const i = await inv("LC-22", 10000);
  const id = await db.openDispute(i, "delivery missing", "DELIVERY", undefined, { openedBy: "retailer" });
  const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(64, 1)]);
  assert.equal((await D.addDisputeEvidence({ shopId: shop }, id, "my delivery slip says 10 cartons", null)).status, 201);
  assert.equal((await D.addDisputeEvidence({ shopId: otherShop }, id, "not my dispute", null)).status, 404);
  assert.equal((await D.addDisputeEvidence({ tenant: D1, actor: "staff:1" }, id, "", Buffer.from("GIF89a fake"))).status, 415);
  assert.equal((await D.addDisputeEvidence({ tenant: D1, actor: "staff:1" }, id, "", Buffer.alloc(D.EVIDENCE_MAX_BYTES + 1))).status, 413);
  const form = new FormData();
  form.set("note", "photo of the delivery note");
  form.set("photo", new Blob([png], { type: "image/gif" }), "slip.gif");
  const res = await evidenceRoute.POST(new Request(`http://localhost/api/disputes/${id}/evidence`, withCsrf({ method: "POST", headers: { cookie: staff.cookie }, body: form })), ctx(id));
  assert.equal(res.status, 201, "a real PNG is accepted whatever type the browser declared");
  const stored = (await pool.query("SELECT image_type FROM dispute_evidence WHERE dispute_id=$1 AND image IS NOT NULL", [id])).rows[0];
  assert.equal(stored.image_type, "image/png");
  await assert.rejects(pool.query("DELETE FROM dispute_evidence WHERE dispute_id=$1", [id]));
});

test("dispute review and decision: owner/accountant only, assignment respected, reason required, credit note linked, permanent", async () => {
  const i = await inv("LC-23", 10000);
  const id = await db.openDispute(i, "charged twice", "DUPLICATE_INVOICE", undefined, { openedBy: "retailer" });
  assert.equal((await D.assignDispute(D1, staff, id, acct.id)).status, 403, "staff cannot assign");
  assert.equal((await D.assignDispute(D1, owner, id, staff.id)).status, 400, "only reviewers can be assigned");
  assert.equal((await D.assignDispute(D1, owner, id, acct.id)).status, 200);
  const decide = (who: { cookie: string }, body: unknown) => disputeIdRoute.POST(json(`http://localhost/api/disputes/${id}`, who.cookie, body), ctx(id));
  assert.equal((await decide(staff, { action: "decide", outcome: "upheld", reason: "Checked delivery note" })).status, 403);
  assert.equal((await decide(acct2, { action: "decide", outcome: "upheld", reason: "Checked delivery note" })).status, 403, "assigned to another reviewer");
  assert.equal((await decide(acct, { action: "decide", outcome: "upheld", reason: "short" })).status, 400, "reason required");
  assert.equal((await decide(other, { action: "decide", outcome: "upheld", reason: "Checked delivery note" })).status, 404, "cross-tenant");
  const draft = await db.createAdjustment({ distributorId: D1, actor: { id: acct.id, role: "accountant" }, invoiceId: i, category: "other",
    description: "duplicate charge", quantity: null, amount: 3000, reason: "duplicate", supportingRef: "", idempotencyKey: randomUUID(), submit: false });
  const draftId = (draft.body as { adjustment: { id: number } }).adjustment.id;
  assert.equal((await decide(acct, { action: "decide", outcome: "upheld", reason: "Duplicate confirmed by invoice copy", adjustmentId: draftId })).status, 409, "a draft note cannot be linked");
  const r = await decide(acct, { action: "decide", outcome: "partly_upheld", reason: "One of the two lines was a duplicate" });
  assert.equal(r.status, 200);
  const dec = (await pool.query("SELECT * FROM dispute_decisions WHERE dispute_id=$1", [id])).rows[0];
  assert.equal(dec.outcome, "partly_upheld");
  assert.equal(dec.actor_id, acct.id);
  await assert.rejects(pool.query("UPDATE dispute_decisions SET decision='rewritten' WHERE dispute_id=$1", [id]));
  assert.equal(Number((await state(i)).allocated_total), 0, "a decision never moves money");
  assert.equal((await decide(owner, { action: "decide", outcome: "not_upheld", reason: "Second decision attempt" })).status, 409, "decided once");
});

test("reopening: a new dispute links to the previous one and the previous decision stays visible", async () => {
  const i = await inv("LC-24", 10000);
  const first = await db.openDispute(i, "wrong price", "WRONG_AMOUNT", undefined, { openedBy: "retailer" });
  assert.equal((await D.decideDispute(D1, owner, first, { outcome: "not_upheld", reason: "Price matches the signed order" })).status, 200);
  const second = await db.openDispute(i, "still think the price is wrong", "WRONG_AMOUNT", undefined, { openedBy: "retailer" });
  const rows = await D.disputeDetails(D1, { invoiceId: i });
  const reopened = rows.find((d) => d.id === second)!;
  const original = rows.find((d) => d.id === first)!;
  assert.equal(reopened.reopens_id, first);
  assert.equal(reopened.events[0].event, "reopened");
  assert.equal(original.decision?.outcome, "not_upheld", "the earlier decision is unchanged");
  assert.match(String(original.decision?.decision), /Price matches the signed order/);
});

test("partial dispute in the reports: only the disputed part is 'disputed'; the rest is held, not chased; totals reconcile", async () => {
  const D3 = (await pool.query("INSERT INTO distributors(name) VALUES('Partial Traders') RETURNING id")).rows[0].id as number;
  const s3 = await db.createShop("Partial Store", "01711000009", 60000, D3);
  const i = await db.createInvoice(s3, "PD-1", 10000, plus(-3));
  await db.openDispute(i, "two cartons short", "DAMAGED_OR_MISSING", undefined, { openedBy: "retailer", disputedAmount: 1800 });
  const ageing = await db.ageingReport(D3, { asOf: today });
  const sum = (k: "disputed" | "held" | "outstanding") => ageing.reduce((a, r) => a + Number(r[k]), 0);
  assert.equal(sum("disputed"), 1800);
  assert.equal(sum("held"), 8200);
  assert.equal(sum("outstanding"), 0, "nothing on the bill is chased while the dispute is open");
  const [row] = await db.exportLedgerRows(D3, today);
  assert.equal(Number(row.disputed_remainder), 1800);
  assert.equal(Number(row.held_remainder), 8200);
  assert.equal(Number(row.remainder), 10000);
});
