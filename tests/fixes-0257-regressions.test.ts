// Regressions for the post-v0.25.7 live-E2E fixes:
//  1. Retailer English errors were Bangla-only generic: `t` reaches
//     client components serialised, so retailerError's `t === en`
//     identity check was always false in the browser. Language is now
//     read from the dictionary itself; confirm/dispute amount errors are
//     field-specific in English, Bangla preserved.
//  2. Decided-dispute snapshot labelling: decision.remaining is the
//     at-decision snapshot; the card labels it "at decision /
//     remaining then" and shows the current remaining beside it.
//  3. A dispute correction auto-creates a pending (submitted) credit
//     note, linked to the decision, idempotently — re-decide and
//     retry-after-failure never mint a duplicate. Staff approve it;
//     only approval moves the balance.
//  4. Human-review escalations can be resolved/closed (API + control),
//     assignment updates in place, closed cases refuse assignment.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { register } from "node:module";
import { setupTestSchema, teardownTestSchema } from "./pg-test-setup.mjs";
import { withCsrf } from "./test-helpers.ts";
import { retailerError, retailerStrings } from "../lib/retailer-i18n.ts";

register("./auth-hooks.mjs", import.meta.url);
const read = (p: string) => readFileSync(path.join(process.cwd(), p), "utf8");
const { schema, db } = await setupTestSchema("fixes_0257");
after(() => teardownTestSchema(schema, db));
const pool = db.getPool();
const D = await import("../lib/disputes.ts");
const auth = await import("../lib/auth.ts");
const loginRoute = await import("../app/api/auth/login/route.ts");
const resolveRoute = await import("../app/api/escalations/resolve/route.ts");
const assignRoute = await import("../app/api/escalations/assign/route.ts");
const { resolveEscalation } = await import("../lib/escalations.ts");

// ---------- fixtures ----------
const ownerId = await db.createUser("fix-owner", auth.hashPassword("ownerpass1"), "admin");
await db.setUserPassword(ownerId, auth.hashPassword("ownerpass1"), new Date().toISOString());
const owner = { id: ownerId, role: "admin" };
let seq = 0;
async function freshDispute(amount = 10000, disputedAmount: number | null = 1800) {
  seq += 1;
  const shop = await db.createShop(`Fix Shop ${seq}`, `017130000${String(seq).padStart(2, "0")}`, 60000);
  const inv = await db.createInvoice(shop, `FIX-${seq}`, amount, "2027-01-01");
  const id = await db.openDispute(inv, "two cartons short", "DAMAGED_OR_MISSING", undefined,
    { openedBy: "retailer", disputedAmount });
  return { shop, inv, id };
}
const notesFor = async (inv: number) =>
  (await pool.query("SELECT * FROM invoice_adjustments WHERE invoice_id=$1 ORDER BY id", [inv])).rows;

// ---------- 1. retailer error language ----------
test("1: serialised English dictionary yields field-specific English, Bangla preserved", () => {
  // Exactly what a client component receives: a plain serialised copy,
  // never the module's `en` object identity.
  const en = JSON.parse(JSON.stringify(retailerStrings("en")));
  const bn = JSON.parse(JSON.stringify(retailerStrings("bn")));

  // Confirm 101 on a ৳100 bill (server + client pre-check wordings).
  for (const err of ["Review the current balance or open a dispute", "confirm amount must match the remaining balance"]) {
    const line = retailerError(en, err);
    assert.match(line, /does not match what this bill still owes/, err);
    assert.match(line, /exact remaining amount/, err);
    assert.doesNotMatch(line, /[ঀ-৿]/, err);
    assert.match(retailerError(bn, err), /[ঀ-৿]/, `Bangla preserved: ${err}`);
  }
  const whole = retailerError(en, "Review the current balance and submit whole taka");
  assert.match(whole, /amount to confirm in whole taka/);
  assert.doesNotMatch(whole, /[ঀ-৿]/);

  // Dispute 101 on a ৳100 bill (client pre-check + server wording).
  const exceeds = retailerError(en, "disputed amount exceeds the remaining balance");
  assert.match(exceeds, /disputed amount is more than this bill still owes/i);
  assert.match(exceeds, /leave it empty to dispute the whole bill/);
  assert.doesNotMatch(exceeds, /[ঀ-৿]/);
  assert.match(retailerError(bn, "disputed amount exceeds the remaining balance"), /[ঀ-৿]/);
  assert.match(retailerError(en, "the disputed amount must be a whole taka amount up to the remaining ৳100"),
    /disputed amount in whole taka/);

  // Every other retailer error is English in English mode too (the
  // identity bug made them all Bangla), and Bangla stays Bangla.
  for (const err of ["invoice is retailer_hold", "category must be one of OTHER", "shop not found", "something nobody anticipated"]) {
    assert.doesNotMatch(retailerError(en, err), /[ঀ-৿]/, err);
    assert.match(retailerError(bn, err), /[ঀ-৿]/, err);
  }
  // Client pre-checks exist and route through the localised mapper.
  const actions = read("app/retailer/RetailerActions.tsx");
  // Confirming needs no pre-check any more: nothing is typed, and the button
  // sends the balance shown. The server still refuses any other figure.
  assert.match(actions, /JSON\.stringify\(\{ invoiceId, amount, balanceVersion, note: "" \}\)/);
  assert.match(actions, /retailerError\(t, msg\)/);
  assert.match(actions, /retailerError\(t, "disputed amount exceeds/);
});

// ---------- 3. correction auto-creates pending credit note ----------
test("3: correction creates one pending credit note, linked; approval moves balance", async () => {
  const { inv, id } = await freshDispute();
  const decided = await D.decideDispute(1, owner, id,
    { outcome: "partly_upheld", reason: "Checked the delivery note", correctionAmount: 1200 });
  assert.equal(decided.status, 200, JSON.stringify(decided));
  assert.match(String(decided.message), /pending approval in Credit notes/);
  const notes = await notesFor(inv);
  assert.equal(notes.length, 1, "exactly one credit note auto-created");
  assert.equal(notes[0].status, "submitted", "pending approval, not approved");
  assert.equal(Number(notes[0].amount), 1200);
  assert.equal(decided.adjustmentId, notes[0].id);
  const [detail] = await D.disputeDetails(1, { disputeId: id });
  assert.equal(detail.decision?.adjustment_id, notes[0].id, "decision links the note");
  assert.equal(Number(detail.remaining), 10000, "balance unchanged until approval");

  // Re-decide: refused, and no duplicate note.
  const again = await D.decideDispute(1, owner, id,
    { outcome: "partly_upheld", reason: "Checked the delivery note again", correctionAmount: 1200 });
  assert.equal(again.status, 409);
  assert.equal((await notesFor(inv)).length, 1, "re-decide mints no duplicate");

  // Staff approval is what corrects the balance.
  const approved = await db.decideAdjustment(
    { distributorId: 1, actor: owner, id: notes[0].id, decision: "approve", note: "" });
  assert.equal(approved.status, 200, JSON.stringify(approved));
  const [after2] = await D.disputeDetails(1, { disputeId: id });
  assert.equal(Number(after2.remaining), 8800, "remaining drops only on approval");
  // …and the at-decision snapshot still says what it said then (item 2 data).
  assert.equal(Number(after2.decision?.remaining), 10000, "snapshot frozen at decision");
});

test("3: retry after a mid-decision failure reuses the same pending note", async () => {
  const { inv, id } = await freshDispute();
  // Invoice flips out of DISPUTED before the decision lands: the note
  // is created, resolveDispute refuses, dispute stays open.
  await pool.query("UPDATE invoices SET status='OPEN' WHERE id=$1", [inv]);
  const failed = await D.decideDispute(1, owner, id,
    { outcome: "partly_upheld", reason: "Checked the delivery note", correctionAmount: 900 });
  assert.equal(failed.status, 409, JSON.stringify(failed));
  assert.equal((await notesFor(inv)).length, 1, "pending note exists for the retry");
  await pool.query("UPDATE invoices SET status='DISPUTED' WHERE id=$1", [inv]);
  const retried = await D.decideDispute(1, owner, id,
    { outcome: "partly_upheld", reason: "Checked the delivery note", correctionAmount: 900 });
  assert.equal(retried.status, 200, JSON.stringify(retried));
  const notes = await notesFor(inv);
  assert.equal(notes.length, 1, "retry reuses the note — no duplicate");
  assert.equal(retried.adjustmentId, notes[0].id);
});

test("3: no correction / not-upheld creates no note; linked note is not duplicated", async () => {
  const a = await freshDispute();
  const plain = await D.decideDispute(1, owner, a.id,
    { outcome: "not_upheld", reason: "Delivery note proves the full quantity" });
  assert.equal(plain.status, 200);
  assert.equal((await notesFor(a.inv)).length, 0);

  const b = await freshDispute();
  const prepared = await db.createAdjustment({ distributorId: 1, actor: owner, invoiceId: b.inv,
    category: "damaged", description: "Short cartons", quantity: null, amount: 700,
    reason: "Checked the delivery note", supportingRef: "", idempotencyKey: null, submit: true });
  assert.equal(prepared.status, 201, JSON.stringify(prepared));
  const linkedId = (prepared.body.adjustment as { id: number }).id;
  const decided = await D.decideDispute(1, owner, b.id,
    { outcome: "partly_upheld", reason: "Checked the delivery note", correctionAmount: 700, adjustmentId: linkedId });
  assert.equal(decided.status, 200, JSON.stringify(decided));
  assert.equal(decided.adjustmentId, linkedId);
  assert.equal((await notesFor(b.inv)).length, 1, "linked note reused, none auto-created beside it");
});

// ---------- 2. snapshot labelling ----------
test("2: card labels the snapshot at-decision and shows current remaining", () => {
  const card = read("app/DisputeResolveCard.tsx");
  assert.match(card, /at decision: bill \{statusLabel\(d\.decision\.resulting_status\)\}/);
  assert.match(card, /remaining then \{formatTaka\(d\.decision\.remaining\)\}/);
  assert.match(card, /remaining now \{formatTaka\(d\.remaining\)\}/);
  assert.doesNotMatch(card, /bill now:/);
  assert.match(card, /creates a credit note for this amount, pending approval/);
});

// ---------- 4. human-review resolve/close + assign in place ----------
async function ownerSession(): Promise<string> {
  const res = await loginRoute.POST(new Request("http://localhost/api/auth/login", withCsrf({
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ username: "fix-owner", password: "ownerpass1" }),
  })));
  assert.equal(res.status, 200, "fixture login must succeed");
  const raw = (res.headers as Headers & { getSetCookie?: () => string[] }).getSetCookie?.call(res.headers)?.[0]
    ?? res.headers.get("set-cookie") ?? "";
  return raw.split(";")[0];
}
async function post(handler: (req: Request) => Promise<Response>, url: string, cookie: string | null, body: Record<string, unknown>) {
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (cookie) headers.cookie = cookie;
  const res = await handler(new Request(url, withCsrf({ method: "POST", headers, body: JSON.stringify(body) })));
  return { res, body: (await res.json()) as Record<string, unknown> };
}

test("4: escalation resolves/closes, unpauses the bill, is idempotent and tenant-scoped", async () => {
  seq += 1;
  const shop = await db.createShop(`Human Shop ${seq}`, `017130001${seq}`, 60000);
  const inv = await db.createInvoice(shop, `HUM-${seq}`, 5000, "2027-01-01");
  const escId = await db.createEscalation(inv, "Retailer asked for a person", "");
  assert.equal((await db.listInvoices(1)).find((i) => i.id === inv)?.human_help, true, "bill paused");

  // Wrong tenant cannot close it (404-shaped null), nothing changes.
  assert.equal(await resolveEscalation(999, escId), null);
  assert.equal((await db.listEscalations(1)).find((e) => e.id === escId)?.status, "OPEN");

  const cookie = await ownerSession();
  const noAuth = await post(resolveRoute.POST as never, "http://localhost/api/escalations/resolve", null, { escalationId: escId });
  assert.equal(noAuth.res.status, 401);
  const missing = await post(resolveRoute.POST as never, "http://localhost/api/escalations/resolve", cookie, { escalationId: 99999 });
  assert.equal(missing.res.status, 404);

  const closed = await post(resolveRoute.POST as never, "http://localhost/api/escalations/resolve", cookie, { escalationId: escId });
  assert.equal(closed.res.status, 200, JSON.stringify(closed.body));
  assert.equal(closed.body.status, "DONE");
  assert.equal(closed.body.alreadyResolved, false);
  assert.equal((await db.listEscalations(1)).find((e) => e.id === escId)?.status, "DONE");
  assert.equal((await db.listInvoices(1)).find((i) => i.id === inv)?.human_help, false, "bill unpaused");

  // Double-close is a safe no-op, and a closed case refuses assignment.
  const again = await post(resolveRoute.POST as never, "http://localhost/api/escalations/resolve", cookie, { escalationId: escId });
  assert.equal(again.res.status, 200);
  assert.equal(again.body.alreadyResolved, true);
  const assignClosed = await post(assignRoute.POST as never, "http://localhost/api/escalations/assign", cookie,
    { escalationId: escId, assignee: "fix-owner" });
  assert.equal(assignClosed.res.status, 409);
  assert.match(String(assignClosed.body.error), /already closed/);
});

test("4: human-review list assigns + resolves in place on both surfaces", () => {
  const list = read("app/HumanReviewCases.tsx");
  assert.match(list, /\/api\/escalations\/assign/);
  assert.match(list, /\/api\/escalations\/resolve/);
  assert.match(list, /Mark resolved — close case/);
  // In-place: optimistic row update + rollback, closed row removed,
  // refresh only to sync counts/other surfaces.
  assert.match(list, /setRows\(\(rs\) => rs\.map\(\(r\) => \(r\.id === row\.id \? \{ \.\.\.r, assignee: nextAssignee \} : r\)\)\)/);
  assert.match(list, /assignee: prev/);
  assert.match(list, /setRows\(\(rs\) => rs\.filter\(\(r\) => r\.id !== row\.id\)\)/);
  assert.match(list, /router\.refresh\(\)/);
  // Both the prominent Human review section and the PolicyPanel
  // controls render the same in-place list (no assign-only dead end).
  assert.match(read("app/dashboard/disputes/page.tsx"), /<HumanReviewCases cases=\{shownEscalations\} staffNames=\{staffNames\} \/>/);
  assert.match(read("app/PolicyPanel.tsx"), /<HumanReviewCases cases=\{escalations\} staffNames=\{staffNames\} \/>/);
});
