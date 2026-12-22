// v0.12.2, ~73 plan Batch 1 — call-data retention (audit E §14 F8):
// transcripts older than 90 days are scrubbed (the call row stays as
// the audit log), TTS audio older than 90 days is deleted, and a
// retailer can delete their own transcripts sooner from their page.
// The audit states NO retention period, so 90 days is the team's
// choice (see lib/retention.ts + FIX_REPORT.md).
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { register } from "node:module";
import { mkdtempSync, readFileSync, writeFileSync, mkdirSync, rmSync, utimesSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { removeTestDir, withCsrf } from "./test-helpers.ts";
import { setupTestSchema, teardownTestSchema } from "./pg-test-setup.mjs";

register("./auth-hooks.mjs", import.meta.url);
const { schema, db } = await setupTestSchema("retention_0122");

// The DB path is read when lib/db.ts is first imported, so the temp DB
// must be chosen BEFORE any app module is loaded. All dynamic imports
// are at the TOP of this file (see v0.11.12, test 216).
const dir = mkdtempSync(path.join(tmpdir(), "duemate-0122-test-"));

const auth = await import("../lib/auth.ts");
const retailerLinks = await import("../lib/retailer-links.ts");
const retention = await import("../lib/retention.ts");
const linkRoute = await import("../app/retailer/link/route.ts");
const deleteCallsRoute = await import("../app/api/retailer/delete-calls/route.ts");
const retentionRunRoute = await import("../app/api/admin/retention/run/route.ts");
const loginRoute = await import("../app/api/auth/login/route.ts");

after(() => teardownTestSchema(schema, db));

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
function readSrc(rel: string): string {
  return readFileSync(path.join(repoRoot, rel), "utf8").replace(/\r\n/g, "\n");
}

// Fixed "now" so the 90-day boundary is exact, not wall-clock.
const NOW = new Date("2026-12-03T12:00:00.000Z");
// Cutoff: 2026-09-04 12:00:00 UTC.
const CUTOFF = "2026-09-04 12:00:00";

const bossId = await db.createUser("boss", auth.hashPassword("bosspass1"), "admin");
// v0.28.0 (AUTH-4): the retention run is for the platform admin; an ordinary owner is refused below.
await db.getPool().query("UPDATE users SET is_platform_admin=true WHERE id=$1", [bossId]);
const ownerId = await db.createUser("plain-owner", auth.hashPassword("ownerpass1"), "admin", 1);
await db.setUserPassword(ownerId, auth.hashPassword("ownerpass1"), new Date().toISOString());
await db.setUserPassword(bossId, auth.hashPassword("bosspass1"), new Date().toISOString());
const staffId = await db.createUser("staff1", auth.hashPassword("staffpass1"), "staff", 1);
await db.setUserPassword(staffId, auth.hashPassword("staffpass1"), new Date().toISOString());

const shopA = await db.createShop("Retention Shop A", "01710000031", 50000, 1);
const shopB = await db.createShop("Retention Shop B", "01710000032", 50000, 1);
const invoiceA = await db.createInvoice(shopA, "INV-R1", 10000, "2026-12-20");
const invoiceB = await db.createInvoice(shopB, "INV-R2", 10000, "2026-12-20");

async function insertCall(shopId: number, invoiceId: number, history: string, createdAt: string): Promise<number> {
  const info = await db.getPool().query("INSERT INTO calls (invoice_id, shop_id, twilio_sid, status, outcome, history, created_at) VALUES ($1, $2, $3, 'completed', 'completed', $4, $5) RETURNING id", [invoiceId, shopId, `CA-${invoiceId}-${createdAt.slice(0, 10)}`, history, createdAt]);
  return Number(info.rows[0].id);
}

function cookieOf(res: Response): string | null {
  const getSetCookie = (res.headers as Headers & { getSetCookie?: () => string[] }).getSetCookie;
  const raw = getSetCookie?.call(res.headers)?.[0] ?? res.headers.get("set-cookie") ?? "";
  return raw.split(";")[0] || null;
}

async function retailerSession(shopId: number): Promise<string> {
  const { token } = await retailerLinks.mintRetailerLink(shopId);
  const posted = await linkRoute.POST(
    new Request(`http://localhost/retailer/link?token=${token}`, withCsrf( { method: "POST" }))
  );
  assert.equal(posted.status, 303, "link POST must open a retailer session");
  const cookie = cookieOf(posted);
  assert.ok(cookie, "link POST must set a retailer session cookie");
  return cookie;
}

async function loginSession(username: string, password: string): Promise<string> {
  const res = await loginRoute.POST(
    new Request("http://localhost/api/auth/login", withCsrf( {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ username, password }),
    }))
  );
  assert.equal(res.status, 200, `login as ${username} must succeed`);
  return cookieOf(res)!;
}

test("retention: the cutoff is exactly 90 days before now", () => {
  assert.equal(retention.retentionCutoffISO(NOW), CUTOFF);
  assert.equal(retention.CALL_RETENTION_DAYS, 90);
});

test("retention: old transcripts are scrubbed, recent ones kept, the row stays", async () => {
  const oldId = await insertCall(shopA, invoiceA, '[{"role":"assistant","content":"hello"}]', "2026-09-04 11:59:59");
  const edgeId = await insertCall(shopA, invoiceA, '[{"role":"assistant","content":"edge"}]', CUTOFF);
  const newId = await insertCall(shopA, invoiceA, '[{"role":"assistant","content":"fresh"}]', "2026-11-01 00:00:00");
  const emptyId = await insertCall(shopA, invoiceA, "[]", "2026-08-01 00:00:00");

  const scrubbed = await retention.scrubOldCallTranscripts(NOW);
  assert.equal(scrubbed, 1, "only the strictly-older-than-cutoff transcript is scrubbed");

  const old = await db.getCall(oldId)!;
  assert.equal(old.history, "[]", "the old transcript is gone");
  assert.equal(old.status, "completed", "the call row itself stays — status kept");
  assert.equal(old.outcome, "completed", "outcome kept");
  assert.equal(old.created_at, "2026-09-04T11:59:59.000Z", "created date kept (pg returns timestamps as ISO strings)");
  assert.equal((await db.getCall(edgeId))!.history, '[{"role":"assistant","content":"edge"}]', "exactly at the cutoff is kept");
  assert.equal((await db.getCall(newId))!.history, '[{"role":"assistant","content":"fresh"}]', "recent transcript kept");
  assert.equal((await db.getCall(emptyId))!.history, "[]", "already-empty stays empty");
  // Promises and invoices are untouched by the job.
  assert.equal((await db.listInvoices(1)).length >= 2, true);
});

test("retention: the retailer's own erasure scrubs only their shop", async () => {
  // Fresh shops: earlier tests leave non-empty transcripts on shopA.
  const shopC = await db.createShop("Retention Shop C", "01710000033", 50000, 1);
  const shopD = await db.createShop("Retention Shop D", "01710000034", 50000, 1);
  const invoiceC = await db.createInvoice(shopC, "INV-R3", 10000, "2026-12-20");
  const invoiceD = await db.createInvoice(shopD, "INV-R4", 10000, "2026-12-20");
  const aId = await insertCall(shopC, invoiceC, '[{"role":"user","content":"a"}]', "2026-11-20 00:00:00");
  const bId = await insertCall(shopD, invoiceD, '[{"role":"user","content":"b"}]', "2026-11-20 00:00:00");
  const scrubbed = await retention.scrubCallHistoryForShop(shopC);
  assert.equal(scrubbed, 1);
  assert.equal((await db.getCall(aId))!.history, "[]");
  assert.equal((await db.getCall(bId))!.history, '[{"role":"user","content":"b"}]', "the other shop is untouched");
  assert.equal(await retention.scrubCallHistoryForShop(shopC), 0, "second scrub finds nothing — idempotent");
});

test("retention: old TTS audio is deleted, new audio and other files kept", async () => {
  const audioDir = path.join(dir, "tts");
  mkdirSync(audioDir, { recursive: true });
  const oldMp3 = path.join(audioDir, "aaaaaaaaaaaaaaaa.mp3");
  const newMp3 = path.join(audioDir, "bbbbbbbbbbbbbbbb.mp3");
  const oldTxt = path.join(audioDir, "notes.txt");
  const oddMp3 = path.join(audioDir, "not-a-tts-id.mp3");
  for (const f of [oldMp3, newMp3, oldTxt, oddMp3]) writeFileSync(f, "x");
  const oldTime = new Date("2026-08-01T00:00:00.000Z");
  const newTime = new Date("2026-12-01T00:00:00.000Z");
  utimesSync(oldMp3, oldTime, oldTime);
  utimesSync(oldTxt, oldTime, oldTime);
  utimesSync(oddMp3, oldTime, oldTime);
  utimesSync(newMp3, newTime, newTime);

  const deleted = await retention.deleteOldTtsAudio(NOW, audioDir);
  assert.equal(deleted, 1, "only the old TTS-named mp3 is deleted");
  assert.equal(readFileSync(newMp3, "utf8"), "x", "recent audio kept");
  assert.equal(readFileSync(oldTxt, "utf8"), "x", "non-audio files are never touched");
  assert.equal(readFileSync(oddMp3, "utf8"), "x", "wrongly-named files are never touched");
  assert.equal(await retention.deleteOldTtsAudio(NOW, path.join(dir, "no-such-dir")), 0, "a missing directory deletes nothing");
});

test("retention: the combined job reports both counts", async () => {
  const shopE = await db.createShop("Retention Shop E", "01710000035", 50000, 1);
  const invoiceE = await db.createInvoice(shopE, "INV-R5", 10000, "2026-12-20");
  const oldId = await insertCall(shopE, invoiceE, '[{"role":"assistant","content":"job"}]', "2026-08-15 00:00:00");
  const audioDir = retention.ttsAudioDir();
  mkdirSync(audioDir, { recursive: true });
  const oldMp3 = path.join(audioDir, "cccccccccccccccc.mp3");
  writeFileSync(oldMp3, "x");
  const oldTime = new Date("2026-08-15T00:00:00.000Z");
  utimesSync(oldMp3, oldTime, oldTime);
  try {
    // The real tmpdir is used here on purpose: the job's default audio
    // directory is the one the app writes to.
    const result = await retention.runRetentionCleanup(NOW);
    assert.equal(result.transcriptsScrubbed, 1);
    assert.equal(result.audioDeleted, 1);
    assert.equal((await db.getCall(oldId))!.history, "[]");
  } finally {
    rmSync(oldMp3, { force: true });
  }
});

test("retention: retailer delete-calls route needs a session and scrubs only their shop", async () => {
  const shopF = await db.createShop("Retention Shop F", "01710000036", 50000, 1);
  const shopG = await db.createShop("Retention Shop G", "01710000037", 50000, 1);
  const invoiceF = await db.createInvoice(shopF, "INV-R6", 10000, "2026-12-20");
  const invoiceG = await db.createInvoice(shopG, "INV-R7", 10000, "2026-12-20");
  const aId = await insertCall(shopF, invoiceF, '[{"role":"user","content":"route-a"}]', "2026-11-25 00:00:00");
  const bId = await insertCall(shopG, invoiceG, '[{"role":"user","content":"route-b"}]', "2026-11-25 00:00:00");

  const noAuth = await deleteCallsRoute.POST(new Request("http://localhost/api/retailer/delete-calls", withCsrf( { method: "POST" })));
  assert.equal(noAuth.status, 401, "no retailer session is 401");

  const cookie = await retailerSession(shopF);
  const res = await deleteCallsRoute.POST(
    new Request("http://localhost/api/retailer/delete-calls", withCsrf( { method: "POST", headers: { cookie } }))
  );
  assert.equal(res.status, 200);
  const body = (await res.json()) as { transcriptsDeleted: number; message: string };
  assert.equal(body.transcriptsDeleted, 1);
  assert.equal((await db.getCall(aId))!.history, "[]", "the caller's transcripts are gone");
  assert.equal((await db.getCall(bId))!.history, '[{"role":"user","content":"route-b"}]', "the other shop is untouched");

  const again = await deleteCallsRoute.POST(
    new Request("http://localhost/api/retailer/delete-calls", withCsrf( { method: "POST", headers: { cookie } }))
  );
  assert.equal(((await again.json()) as { transcriptsDeleted: number }).transcriptsDeleted, 0, "second delete finds nothing");
});

test("retention: admin run route is admin-only and reports counts", async () => {
  const shopH = await db.createShop("Retention Shop H", "01710000038", 50000, 1);
  const invoiceH = await db.createInvoice(shopH, "INV-R8", 10000, "2026-12-20");
  const oldId = await insertCall(shopH, invoiceH, '[{"role":"assistant","content":"admin-run"}]', "2026-08-20 00:00:00");

  const noAuth = await retentionRunRoute.POST(new Request("http://localhost/api/admin/retention/run", withCsrf( { method: "POST" })));
  assert.equal(noAuth.status, 401, "no session is 401");

  const staffCookie = await loginSession("staff1", "staffpass1");
  const staffRes = await retentionRunRoute.POST(
    new Request("http://localhost/api/admin/retention/run", withCsrf( { method: "POST", headers: { cookie: staffCookie } }))
  );
  assert.equal(staffRes.status, 403, "staff is not admin");
  const ownerCookie = await loginSession("plain-owner", "ownerpass1");
  const ownerRes = await retentionRunRoute.POST(
    new Request("http://localhost/api/admin/retention/run", withCsrf( { method: "POST", headers: { cookie: ownerCookie } }))
  );
  assert.equal(ownerRes.status, 403, "a workspace owner is not the platform admin");

  const bossCookie = await loginSession("boss", "bosspass1");
  const res = await retentionRunRoute.POST(
    new Request("http://localhost/api/admin/retention/run", withCsrf( { method: "POST", headers: { cookie: bossCookie } }))
  );
  assert.equal(res.status, 200);
  const body = (await res.json()) as { retentionDays: number; transcriptsScrubbed: number; audioDeleted: number };
  assert.equal(body.retentionDays, 90);
  // At least the old transcript this test planted: earlier tests also
  // leave one boundary call that is older than the REAL now, so the
  // count is not pinned to exactly 1 — the planted call is the proof.
  assert.equal(body.transcriptsScrubbed >= 1, true, "the admin run scrubs old transcripts");
  assert.equal((await db.getCall(oldId))!.history, "[]");
});

test("retention: the retailer page states the 90 days and offers deletion", () => {
  const page = readSrc("app/retailer/page.tsx");
  // v0.15.1, Batch 4, audit J-P1-13: the privacy note and the delete
  // button label live in the retailer dictionary now (they render in
  // Bangla by default) — the note itself is unchanged.
  const dict = readSrc("lib/retailer-i18n.ts");
  assert.match(dict, /kept for 90 days and then deleted/, "the privacy note states the retention period");
  assert.match(page, /DeleteCallHistoryForm/, "the erasure form is on the retailer page");
  const actions = readSrc("app/retailer/RetailerActions.tsx");
  assert.match(dict, /Delete my call transcripts/, "the form names what it deletes");
  assert.match(actions, /\/api\/retailer\/delete-calls/, "the form calls the erasure route");
});
