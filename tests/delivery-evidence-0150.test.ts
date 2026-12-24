import { fileURLToPath } from "node:url";
// v0.15.0, Batch 4, audit J-P1-11: delivery evidence (minimum
// viable) — a required structured note (what, how many, condition),
// a photo option (PNG, 5 MB, stored with the delivery row), and an
// honest flag on a delivery with no evidence. Legacy free-text
// evidence still records and still shows.
//
// Route handlers are imported directly (the auth-hooks module maps
// "next/server" to a local stub and "@ /..." to the repo root —
// required for the bracketed [id] photo route, whose file URL
// otherwise breaks bare-specifier resolution), with the pg test
// schema set up before any app module is loaded — same pattern as
// tests/auth.test.ts. The throwaway tmp dir is only for the evidence
// photos now (DUEMATE_EVIDENCE_DIR); the database lives in the test
// schema. Nothing here touches the shipped database.
//
// v0.18.0: rewritten for the Postgres harness.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { register } from "node:module";
import { setupTestSchema, teardownTestSchema } from "./pg-test-setup.mjs";
import { removeTestDir, withCsrf } from "./test-helpers.ts";

register("./auth-hooks.mjs", import.meta.url);
const { schema, db } = await setupTestSchema("delivery_evidence_0150");

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "duemate-evidence-"));
process.env.DUEMATE_EVIDENCE_DIR = path.join(tmp, "evidence-data");
const { hashPassword, newSessionToken, hashToken, SESSION_COOKIE } = await import("../lib/auth.ts");

const {
  validateEvidenceNote,
  formatEvidenceNote,
  parseEvidenceNote,
  evidenceSummary,
  isPng,
  saveEvidencePhoto,
  evidencePhotoExists,
  MAX_EVIDENCE_PHOTO_BYTES,
} = await import("../lib/delivery-evidence.ts");
const { POST: confirmDelivery } = await import("../app/api/deliveries/confirm/route.ts");
const { POST: uploadPhoto, GET: servePhoto } = await import("../app/api/deliveries/[id]/photo/route.ts");

// A real 1×1 transparent PNG (67 bytes), base64 — the photo route
// must accept exactly this, and reject anything that is not a PNG.
const PNG_B64 = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGM4oSH3HwAE2AIONevgXwAAAABJRU5ErkJggg==";
const PNG_BYTES = Buffer.from(PNG_B64, "base64");

function readSrc(rel: string): string {
  return fs.readFileSync(path.join(repoRoot, rel), "utf8");
}

async function sessionFor(userId: number): Promise<string> {
  const token = newSessionToken();
  await db.createSession(userId, hashToken(token), new Date(Date.now() + 3600_000).toISOString());
  return `${SESSION_COOKIE}=${token}`;
}

function asStaff(body: Record<string, unknown>, cookie: string): Request {
  return new Request("http://localhost/api/deliveries/confirm", withCsrf( {
    method: "POST",
    headers: { "Content-Type": "application/json", Cookie: cookie },
    body: JSON.stringify(body),
  }));
}

test.after(async () => {
  await teardownTestSchema(schema, db);
  await removeTestDir(tmp);
});

// ── Fixture: two distributors, each with a shop, an invoice and a
// locked promise, so the tenant check has something to refuse. ──────
let staffCookie = "";
let otherCookie = "";
let promiseId = 0;
let otherPromiseId = 0;

test.before(async () => {
  const hash = hashPassword("password");
  const staffId = await db.createUser("staff-evid", hash, "staff", 1, 1);
  const otherId = await db.createUser("staff-evid-2", hash, "staff", 1, 2);
  // A fresh account has password_changed_at NULL, and requireStaff
  // refuses it until a password change is recorded — same as the
  // tenant-isolation fixture.
  await db.setUserPassword(staffId, hash, new Date().toISOString());
  await db.setUserPassword(otherId, hash, new Date().toISOString());
  const s1 = await db.createShop("Karim Traders", "01711111111", 50000, 1);
  const s2 = await db.createShop("Other Traders", "01722222222", 50000, 2);
  const i1 = await db.createInvoice(s1, "INV-E1", 10000, "2026-12-10");
  const i2 = await db.createInvoice(s2, "INV-E2", 10000, "2026-12-10");
  // promises carry no shop/distributor columns — listPromises joins
  // invoices + shops to derive them, so the tenant check runs through
  // the shop's distributor_id. createPromise already locks.
  promiseId = await db.createPromise(i1, 10000, "2026-12-13");
  otherPromiseId = await db.createPromise(i2, 10000, "2026-12-13");
  staffCookie = await sessionFor(staffId);
  otherCookie = await sessionFor(otherId);
});

// ── Structured note: validation, storage, display ──────────────────
test("structured note: all three fields are required", () => {
  assert.equal(validateEvidenceNote({ what: "rice", qty: "50 cartons", condition: "good" }).ok, true);
  assert.equal(validateEvidenceNote({ what: "rice", qty: "50 cartons" }).ok, false);
  assert.equal(validateEvidenceNote({ what: "rice", qty: "", condition: "good" }).ok, false);
  assert.equal(validateEvidenceNote({ what: "  ", qty: "50", condition: "good" }).ok, false);
});

test("structured note: round-trips through format/parse", () => {
  const note = { what: "20 cartons soap", qty: "20 cartons", condition: "Good, 2 damaged" };
  const stored = formatEvidenceNote(note);
  assert.deepEqual(parseEvidenceNote(stored), note);
  assert.equal(evidenceSummary({ evidence: stored, evidence_type: "note" }).text, "20 cartons × 20 cartons soap — Good, 2 damaged");
});

test("legacy free text still parses as a legacy note, never crashes", () => {
  assert.equal(parseEvidenceNote("left at the gate"), null);
  const summary = evidenceSummary({ evidence: "left at the gate", evidence_type: "note" });
  assert.equal(summary.kind, "legacy");
  assert.equal(summary.text, "left at the gate");
});

test("a delivery with no evidence is flagged as such", () => {
  const summary = evidenceSummary({ evidence: "", evidence_type: "note", evidence_photo_path: "" });
  assert.equal(summary.kind, "none");
});

// ── PNG rules ───────────────────────────────────────────────────────
test("PNG check: magic bytes, not the extension", () => {
  assert.equal(isPng(new Uint8Array(PNG_BYTES)), true);
  assert.equal(isPng(new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46])), false); // JPEG
  assert.equal(isPng(new Uint8Array(0)), false);
  assert.equal(isPng(PNG_BYTES.subarray(0,20)),false);
  assert.equal(MAX_EVIDENCE_PHOTO_BYTES, 5 * 1024 * 1024);
});

test("photo storage: saves under the evidence dir and is findable", () => {
  const ref = saveEvidencePhoto(9991, new Uint8Array(PNG_BYTES), process.env.DUEMATE_EVIDENCE_DIR!);
  assert.equal(ref, "evidence/9991.png");
  assert.equal(evidencePhotoExists(9991, process.env.DUEMATE_EVIDENCE_DIR!), true);
  assert.equal(evidencePhotoExists(9992, process.env.DUEMATE_EVIDENCE_DIR!), false);
});

// ── Confirm route: structured note, legacy, refusal ────────────────
test("confirm: structured note records as JSON with type note", async () => {
  const res = await confirmDelivery(
    asStaff(
      {
        promiseId,
        deliveryDate: "2026-12-04",
        products: "20 cartons soap",
        price: 5000,
        evidenceNote: { what: "20 cartons soap", qty: "20 cartons", condition: "Good" },
      },
      staffCookie
    )
  );
  assert.equal(res.status, 201);
  const body = await res.json();
  const row = await db.getDeliveryById(body.id);
  assert.equal(row?.evidence_type, "note");
  assert.deepEqual(parseEvidenceNote(row?.evidence ?? ""), { what: "20 cartons soap", qty: "20 cartons", condition: "Good" });
});

test("confirm: a note missing a field is refused with the reason", async () => {
  const res = await confirmDelivery(
    asStaff(
      { promiseId, deliveryDate: "2026-12-04", products: "rice", price: 1000, evidenceNote: { what: "rice", qty: "50" } },
      staffCookie
    )
  );
  assert.equal(res.status, 400);
  const body = await res.json();
  assert.match(body.error, /condition/i);
});

test("confirm: no evidence at all records — and is flagged, not refused", async () => {
  const res = await confirmDelivery(
    asStaff({ promiseId, previousDeliveryId:(await db.getDeliveryForPromise(promiseId))?.id, deliveryDate: "2026-12-04", products: "rice", price: 1000 }, staffCookie)
  );
  assert.equal(res.status, 201);
  const body = await res.json();
  const row = await db.getDeliveryById(body.id);
  assert.equal(row?.evidence, "");
  assert.equal(evidenceSummary(row!).kind, "none");
});

test("confirm: legacy free-text evidence still records (backward compat)", async () => {
  const res = await confirmDelivery(
    asStaff({ promiseId, previousDeliveryId:(await db.getDeliveryForPromise(promiseId))?.id, deliveryDate: "2026-12-04", products: "rice", price: 1000, evidence: "left at the gate" }, staffCookie)
  );
  assert.equal(res.status, 201);
  const body = await res.json();
  const row = await db.getDeliveryById(body.id);
  assert.equal(row?.evidence, "left at the gate");
  assert.equal(evidenceSummary(row!).kind, "legacy");
});

// ── Photo route: upload, serve, refuse ─────────────────────────────
test("photo: a real PNG attaches and serves back byte-identical", async () => {
  const deliveryId = await db.recordDelivery(promiseId, "2026-12-04", "rice", 1000, formatEvidenceNote({ what: "rice", qty: "50 kg", condition: "Good" }), undefined, "photo");
  const form = new FormData();
  form.append("photo", new Blob([PNG_BYTES], { type: "image/png" }), "delivery.png");
  const res = await uploadPhoto(
    new Request(`http://localhost/api/deliveries/${deliveryId}/photo`, withCsrf( { method: "POST", headers: { Cookie: staffCookie }, body: form })),
    { params: Promise.resolve({ id: String(deliveryId) }) }
  );
  assert.equal(res.status, 201);
  const row = await db.getDeliveryById(deliveryId);
  assert.equal(row?.evidence_type, "photo");
  assert.equal(row?.evidence_photo_path, `postgres/${deliveryId}`);
  const served = await servePhoto(
    new Request(`http://localhost/api/deliveries/${deliveryId}/photo`, withCsrf( { headers: { Cookie: staffCookie } })),
    { params: Promise.resolve({ id: String(deliveryId) }) }
  );
  assert.equal(served.status, 200);
  assert.equal(served.headers.get("Content-Type"), "image/png");
  const bytes = Buffer.from(await served.arrayBuffer());
  assert.deepEqual(bytes, PNG_BYTES);
});

test("photo: a non-PNG is refused and nothing is stored", async () => {
  const deliveryId = await db.recordDelivery(promiseId, "2026-12-04", "rice", 1000, formatEvidenceNote({ what: "rice", qty: "50 kg", condition: "Good" }), undefined, "photo");
  const form = new FormData();
  form.append("photo", new Blob([Buffer.from([0xff, 0xd8, 0xff, 0xe0])], { type: "image/jpeg" }), "delivery.jpg");
  const res = await uploadPhoto(
    new Request(`http://localhost/api/deliveries/${deliveryId}/photo`, withCsrf( { method: "POST", headers: { Cookie: staffCookie }, body: form })),
    { params: Promise.resolve({ id: String(deliveryId) }) }
  );
  assert.equal(res.status, 400);
  assert.equal((await db.getDeliveryById(deliveryId))?.evidence_photo_path, "");
});

test("photo: over 5 MB is refused", async () => {
  const deliveryId = await db.recordDelivery(promiseId, "2026-12-04", "rice", 1000, formatEvidenceNote({ what: "rice", qty: "50 kg", condition: "Good" }), undefined, "photo");
  const big = Buffer.alloc(MAX_EVIDENCE_PHOTO_BYTES + 1, 0);
  big.set(PNG_BYTES.subarray(0, 8));
  const form = new FormData();
  form.append("photo", new Blob([big], { type: "image/png" }), "big.png");
  const res = await uploadPhoto(
    new Request(`http://localhost/api/deliveries/${deliveryId}/photo`, withCsrf( { method: "POST", headers: { Cookie: staffCookie }, body: form })),
    { params: Promise.resolve({ id: String(deliveryId) }) }
  );
  assert.equal(res.status, 400);
  assert.match((await res.json()).error, /5 MB/);
});

test("photo: another distributor's delivery answers 404", async () => {
  const deliveryId = await db.recordDelivery(otherPromiseId, "2026-12-04", "rice", 1000, formatEvidenceNote({ what: "rice", qty: "50 kg", condition: "Good" }), undefined, "photo");
  const form = new FormData();
  form.append("photo", new Blob([PNG_BYTES], { type: "image/png" }), "delivery.png");
  const res = await uploadPhoto(
    new Request(`http://localhost/api/deliveries/${deliveryId}/photo`, withCsrf( { method: "POST", headers: { Cookie: staffCookie }, body: form })),
    { params: Promise.resolve({ id: String(deliveryId) }) }
  );
  assert.equal(res.status, 404);
});

test("photo: no photo attached serves 404", async () => {
  const deliveryId = await db.recordDelivery(promiseId, "2026-12-04", "rice", 1000, formatEvidenceNote({ what: "rice", qty: "50 kg", condition: "Good" }));
  const res = await servePhoto(
    new Request(`http://localhost/api/deliveries/${deliveryId}/photo`, withCsrf( { headers: { Cookie: staffCookie } })),
    { params: Promise.resolve({ id: String(deliveryId) }) }
  );
  assert.equal(res.status, 404);
});

// ── Display: the promise shows the evidence, or flags its absence ──
test("promises page: shows the structured note, the photo link, and the no-evidence flag", () => {
  const page = readSrc("app/dashboard/promises/page.tsx");
  // v0.27.2: list markup moved to ConfirmedCommitments (immediate
  // late-delivery shift); the page still loads the delivery.
  const list = readSrc("app/ConfirmedCommitments.tsx");
  assert.match(list, /Delivery evidence:/);
  assert.match(list, /View photo →/);
  assert.match(list, /No evidence recorded for this delivery/);
  // One query reads the latest delivery of every promise shown (promises-view.test.ts).
  assert.match(page, /promiseFacts\(distributorId, \[\.\.\.locked, \.\.\.late\]\)/);
  assert.match(page, /facts\.deliveries\.get\(p\.id\)/);
});

test("promise panel: the form asks for what, how many and condition — not free text", () => {
  const panel = readSrc("app/PromisePanel.tsx");
  assert.match(panel, /What was delivered/);
  assert.match(panel, /How many/);
  assert.match(panel, /Condition/);
  assert.doesNotMatch(panel, /Evidence — note or photo reference/);
  assert.match(panel, /accept="image\/png"/);
});
