// v0.23.0 central collection-policy wiring: every legacy entry point
// (queue call, auto-call, staff retailer link, SR link, browser
// negotiation start) is gated server-side by the same policy, with
// contact_events recorded for allowed AND blocked attempts. Plus
// snapshot single-transaction consistency, close-out report/API and
// guided onboarding from real records. Synthetic loopback DB only.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { register } from "node:module";
import { withCsrf } from "./test-helpers.ts";
import { setupTestSchema, teardownTestSchema } from "./pg-test-setup.mjs";

register("./auth-hooks.mjs", import.meta.url);
const { schema, db } = await setupTestSchema("policy_wiring_0230");

// Wide call window so allowed paths are time-of-day independent;
// quiet-hours tests narrow it or inject `now` explicitly.
process.env.CALL_HOURS_START = "00:00";
process.env.CALL_HOURS_END = "23:59";
process.env.TWILIO_ACCOUNT_SID = "AC-test";
process.env.TWILIO_AUTH_TOKEN = "test-token-not-real";
process.env.TWILIO_PHONE_NUMBER = "+15551234567";

const auth = await import("../lib/auth.ts");
const intel = await import("../lib/intelligence-db.ts");
const phone = await import("../lib/phone.ts");
const autoCall = await import("../lib/auto-call.ts");
const browserTurns = await import("../lib/browser-turns.ts");
const loginRoute = await import("../app/api/auth/login/route.ts");
const retailerLinksRoute = await import("../app/api/retailer/links/route.ts");
const srLinksRoute = await import("../app/api/sr/links/route.ts");
const srVisitsRoute = await import("../app/api/sr/visits/route.ts");
const closeOutRoute = await import("../app/api/close-out/route.ts");

after(() => teardownTestSchema(schema, db));

const pool = db.getPool();
let seq = 0;
async function mkShop(opts: { dispute?: boolean; noContact?: boolean; consent?: boolean } = {}) {
  seq++;
  const shopId = await db.createShop(`Policy Shop ${seq}`, `017100001${String(seq).padStart(2, "0")}`, 50000, 1);
  const invoiceId = await db.createInvoice(shopId, `POL-${seq}`, 10000, "2026-12-01");
  if (opts.consent !== false) {
    await db.setPermission(shopId, true, { capturedBy: "retailer", channel: "retailer-phone" });
  }
  if (opts.noContact) await db.setPermission(shopId, false, { capturedBy: "retailer", channel: "retailer-phone" });
  if (opts.dispute) {
    await pool.query("INSERT INTO disputes(invoice_id, reason) VALUES($1,'bill wrong')", [invoiceId]);
    await pool.query("UPDATE invoices SET status='DISPUTED' WHERE id=$1", [invoiceId]);
  }
  return { shopId, invoiceId };
}
async function seedAttempts(shopId: number, type: string, count: number, hoursAgo = 1) {
  for (let i = 0; i < count; i++) {
    await pool.query(
      `INSERT INTO contact_events(distributor_id,shop_id,event_type,actor,outcome,policy_result,created_at)
       VALUES(1,$1,$2,'test','allowed','seeded', now() - ($3 || ' hours')::interval)`,
      [shopId, type, String(hoursAgo + i)]
    );
  }
}
const eventsFor = async (shopId: number) =>
  (await pool.query("SELECT event_type,outcome,policy_result FROM contact_events WHERE shop_id=$1 ORDER BY id", [shopId])).rows;

const adminId = await db.createUser("pol-admin", auth.hashPassword("polpass123"), "admin", 1);
await db.setUserPassword(adminId, auth.hashPassword("polpass123"), new Date().toISOString());
const staffId = await db.createUser("pol-staff", auth.hashPassword("polpass123"), "staff", 1);
await db.setUserPassword(staffId, auth.hashPassword("polpass123"), new Date().toISOString());
const srId = await db.createUser("pol-sr", auth.hashPassword("polpass123"), "sr", 1);
await db.setUserPassword(srId, auth.hashPassword("polpass123"), new Date().toISOString());
const routeId = await db.createRoute(1, "Policy Route", srId);

async function loginAs(username: string): Promise<string> {
  const res = await loginRoute.POST(new Request("http://localhost/api/auth/login", withCsrf({
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ username, password: "polpass123" }),
  })));
  assert.equal(res.status, 200, `login ${username}`);
  const raw = (res.headers as Headers & { getSetCookie?: () => string[] }).getSetCookie?.call(res.headers)?.[0]
    ?? res.headers.get("set-cookie") ?? "";
  return raw.split(";")[0];
}
async function post(handler: (r: Request) => Promise<Response>, url: string, cookie: string, body: unknown) {
  const res = await handler(new Request(url, withCsrf({
    method: "POST", headers: { "Content-Type": "application/json", cookie },
    body: JSON.stringify(body),
  })));
  return { res, body: (await res.json().catch(() => ({}))) as Record<string, any> };
}

test("gate matrix: every channel blocked by dispute / no-contact / quiet / frequency, allowed otherwise", async () => {
  const channels = ["phone_call", "auto_call", "retailer_link", "sr_retailer_link", "browser_negotiation", "follow_up"] as const;
  const noonDhaka = new Date("2026-12-14T12:00:00+06:00");
  const nightDhaka = new Date("2026-12-14T22:30:00+06:00");
  // Explicit policy settings so quiet hours are the default window
  // regardless of the CALL_HOURS env override used elsewhere.
  await pool.query(
    `INSERT INTO collection_policy_settings(distributor_id,max_attempts_7d,cooldown_hours,quiet_start_hour,quiet_end_hour,updated_by)
     VALUES(1,3,48,20,9,'test') ON CONFLICT(distributor_id) DO UPDATE SET quiet_start_hour=20, quiet_end_hour=9`
  );
  try {
    for (const channel of channels) {
      const clean = await mkShop();
      const ok = await intel.evaluateCollectionPolicy({
        distributorId: 1, shopId: clean.shopId, invoiceId: clean.invoiceId,
        actor: "test", channel, now: noonDhaka, record: false,
      });
      assert.equal(ok.allowed, true, `${channel} allowed on clean shop`);

      const disputed = await mkShop({ dispute: true });
      const d = await intel.evaluateCollectionPolicy({
        distributorId: 1, shopId: disputed.shopId, invoiceId: disputed.invoiceId,
        actor: "test", channel, now: noonDhaka, record: false,
      });
      assert.equal(d.allowed, false, `${channel} blocked by dispute`);
      assert.equal(d.humanReview, true);

      const noContact = await mkShop({ noContact: true });
      const nc = await intel.evaluateCollectionPolicy({
        distributorId: 1, shopId: noContact.shopId, invoiceId: noContact.invoiceId,
        actor: "test", channel, now: noonDhaka, record: false,
      });
      assert.equal(nc.allowed, false, `${channel} blocked by no-contact`);

      const quiet = await intel.evaluateCollectionPolicy({
        distributorId: 1, shopId: clean.shopId, invoiceId: clean.invoiceId,
        actor: "test", channel, now: nightDhaka, record: false,
      });
      assert.equal(quiet.allowed, false, `${channel} blocked in quiet hours`);
      assert.match(quiet.reason, /Outside contact hours/); // v0.26.0 wording
      assert.ok(quiet.reconsider.length > 0);

      const freq = await mkShop();
      await seedAttempts(freq.shopId, channel.includes("link") ? "retailer_link" : "phone_call", 3, 100);
      const f = await intel.evaluateCollectionPolicy({
        distributorId: 1, shopId: freq.shopId, invoiceId: freq.invoiceId,
        actor: "test", channel, now: new Date(), record: false,
      });
      assert.equal(f.allowed, false, `${channel} blocked by frequency`);
    }
  } finally {
    await pool.query("DELETE FROM collection_policy_settings WHERE distributor_id=1");
  }
});

test("staff retailer link: allowed mints + records; dispute/no-contact/frequency block + record", async () => {
  const cookie = await loginAs("pol-staff");
  const clean = await mkShop();
  const ok = await post(retailerLinksRoute.POST, "http://localhost/api/retailer/links", cookie, { shopId: clean.shopId });
  assert.equal(ok.res.status, 200);
  assert.ok(ok.body.link);
  assert.equal(ok.body.policy.allowed, true);
  assert.ok((await eventsFor(clean.shopId)).some((e: any) => e.event_type === "retailer_link" && e.outcome === "allowed"));

  const disputed = await mkShop({ dispute: true });
  const blocked = await post(retailerLinksRoute.POST, "http://localhost/api/retailer/links", cookie, { shopId: disputed.shopId });
  assert.equal(blocked.res.status, 409);
  assert.match(blocked.body.error, /dispute/i);
  assert.ok((await eventsFor(disputed.shopId)).some((e: any) => e.outcome === "blocked"), "blocked attempt recorded");
  const links = await pool.query("SELECT count(*)::int n FROM retailer_links WHERE shop_id=$1", [disputed.shopId]);
  assert.equal(links.rows[0].n, 0, "no link minted around the hold");

  const noContact = await mkShop({ noContact: true });
  assert.equal((await post(retailerLinksRoute.POST, "http://localhost/api/retailer/links", cookie, { shopId: noContact.shopId })).res.status, 409);

  const freq = await mkShop();
  await seedAttempts(freq.shopId, "retailer_link", 3, 100);
  const f = await post(retailerLinksRoute.POST, "http://localhost/api/retailer/links", cookie, { shopId: freq.shopId });
  assert.equal(f.res.status, 409);
  assert.match(f.body.error, /frequency/i);

  // Minting is preparation, not sending: default quiet hours do not
  // block it (explicit workspace policy settings do — see the gate
  // matrix test, which injects the time).
  const quietShop = await mkShop();
  const q = await post(retailerLinksRoute.POST, "http://localhost/api/retailer/links", cookie, { shopId: quietShop.shopId });
  assert.equal(q.res.status, 200);
});

test("SR link: same policy, no bypass; SR visit records a counted contact", async () => {
  const cookie = await loginAs("pol-sr");
  const clean = await mkShop();
  await pool.query("UPDATE shops SET route_id=$1 WHERE id=$2", [routeId, clean.shopId]);
  const ok = await post(srLinksRoute.POST, "http://localhost/api/sr/links", cookie, { shopId: clean.shopId });
  assert.equal(ok.res.status, 201);

  const disputed = await mkShop({ dispute: true });
  await pool.query("UPDATE shops SET route_id=$1 WHERE id=$2", [routeId, disputed.shopId]);
  const blocked = await post(srLinksRoute.POST, "http://localhost/api/sr/links", cookie, { shopId: disputed.shopId });
  assert.equal(blocked.res.status, 409, "SR route cannot bypass the dispute hold");

  const visit = await post(srVisitsRoute.POST, "http://localhost/api/sr/visits", cookie,
    { shopId: clean.shopId, invoiceId: clean.invoiceId, outcome: "not_available" });
  assert.equal(visit.res.status, 201);
  assert.ok((await eventsFor(clean.shopId)).some((e: any) => e.event_type === "sr_visit" && e.outcome === "allowed"));
});

test("queue call (manual): allowed dials + records; frequency/dispute/no-contact block before provider; follow-up cooldown", async () => {
  const realFetch = globalThis.fetch;
  let fetchCalls = 0;
  globalThis.fetch = (async () => {
    fetchCalls++;
    return new Response(JSON.stringify({ sid: `CA-pol-${fetchCalls}`, status: "queued" }),
      { status: 201, headers: { "Content-Type": "application/json" } });
  }) as typeof fetch;
  try {
    const clean = await mkShop();
    const ok = await phone.requestPhoneCall(clean.invoiceId,
      new Request("http://localhost/api/call/outbound", { method: "POST" }), undefined, "manual", 1, { actor: "staff:pol-staff" });
    assert.equal(ok.status, 200);
    assert.equal((ok.body.policy as any).allowed, true);
    assert.ok((await eventsFor(clean.shopId)).some((e: any) => e.event_type === "phone_call" && e.outcome === "allowed"));

    const freq = await mkShop();
    await seedAttempts(freq.shopId, "phone_call", 3, 100);
    const before = fetchCalls;
    const f = await phone.requestPhoneCall(freq.invoiceId,
      new Request("http://localhost/api/call/outbound", { method: "POST" }), undefined, "manual", 1);
    assert.equal(f.status, 409);
    assert.match(String(f.body.error), /frequency/i);
    assert.equal(fetchCalls, before, "provider never reached when policy blocks");
    assert.ok((await eventsFor(freq.shopId)).some((e: any) => e.outcome === "blocked"));

    // Cooldown governs generic follow-up cadence (calls keep their
    // daily caps; the frequency cap above is the call limiter).
    const cooldown = await mkShop();
    await seedAttempts(cooldown.shopId, "follow_up", 1, 1);
    const c = await intel.evaluateCollectionPolicy({
      distributorId: 1, shopId: cooldown.shopId, invoiceId: cooldown.invoiceId,
      actor: "test", channel: "follow_up", record: false,
    });
    assert.equal(c.allowed, false);
    assert.match(c.reason, /Cooldown/);

    const disputed = await mkShop({ dispute: true });
    const d = await phone.requestPhoneCall(disputed.invoiceId,
      new Request("http://localhost/api/call/outbound", { method: "POST" }), undefined, "manual", 1);
    assert.equal(d.status, 409);
    assert.ok((await eventsFor(disputed.shopId)).some((e: any) => e.outcome === "blocked"), "gate block recorded");

    const noContact = await mkShop({ noContact: true });
    const nc = await phone.requestPhoneCall(noContact.invoiceId,
      new Request("http://localhost/api/call/outbound", { method: "POST" }), undefined, "manual", 1);
    assert.equal(nc.status, 403);
    assert.ok((await eventsFor(noContact.shopId)).some((e: any) => e.outcome === "blocked"));
  } finally {
    globalThis.fetch = realFetch;
  }
});

test("auto-call selection skips policy-blocked invoices with the reason", async () => {
  const freq = await mkShop();
  await pool.query("UPDATE invoices SET due_date = current_date - 5 WHERE id=$1", [freq.invoiceId]);
  await seedAttempts(freq.shopId, "phone_call", 3, 100);
  const sel = await autoCall.selectAutoCallCandidates(new Date(), undefined, 1);
  assert.ok(!sel.due.some((d) => d.invoice.id === freq.invoiceId), "not dialled");
  const skip = sel.skipped.find((s) => s.invoice.id === freq.invoiceId);
  assert.ok(skip, "skip is explained, not silent");
  assert.match(skip.reason, /Policy:/);
});

test("browser negotiation start: allowed opens, blocked holds refuse + record", async () => {
  const staff = { id: staffId, distributorId: 1 };
  const clean = await mkShop();
  const ok = await browserTurns.browserTurn(staff, clean.invoiceId, "", 0, "", false);
  assert.equal(ok.status, 200);
  assert.ok((await eventsFor(clean.shopId)).some((e: any) => e.event_type === "browser_negotiation" && e.outcome === "allowed"));

  const freq = await mkShop();
  await seedAttempts(freq.shopId, "phone_call", 3, 100);
  const f = await browserTurns.browserTurn(staff, freq.invoiceId, "", 0, "", false);
  assert.equal(f.status, 409);
  assert.match(String(f.error), /frequency/i);
  assert.ok((await eventsFor(freq.shopId)).some((e: any) => e.event_type === "browser_negotiation" && e.outcome === "blocked"));

  const disputed = await mkShop({ dispute: true });
  const d = await browserTurns.browserTurn(staff, disputed.invoiceId, "", 0, "", false);
  assert.equal(d.status, 409);

  const noContact = await mkShop({ noContact: true });
  const nc = await browserTurns.browserTurn(staff, noContact.invoiceId, "", 0, "", false);
  assert.equal(nc.status, 403);
});

test("queue policy states: bulk, explained, read-only", async () => {
  const clean = await mkShop();
  const disputed = await mkShop({ dispute: true });
  const before = (await pool.query("SELECT count(*)::int n FROM contact_events")).rows[0].n;
  const states = await intel.policyStatesForInvoices(1, [
    { invoiceId: clean.invoiceId, shopId: clean.shopId },
    { invoiceId: disputed.invoiceId, shopId: disputed.shopId },
  ], new Date("2026-12-14T12:00:00+06:00"));
  assert.equal(states.get(clean.invoiceId)?.allowed, true);
  const blocked = states.get(disputed.invoiceId);
  assert.equal(blocked?.allowed, false);
  assert.ok(blocked?.reconsider);
  assert.equal(blocked?.humanReview, true);
  const afterCount = (await pool.query("SELECT count(*)::int n FROM contact_events")).rows[0].n;
  assert.equal(afterCount, before, "rendering the queue records nothing");
});

test("snapshot capture is single-transaction consistent under a concurrent ledger change", async () => {
  const d = (await pool.query("INSERT INTO distributors(name) VALUES('Snap Co') RETURNING id")).rows[0].id;
  const shopId = await db.createShop("Snap Shop", "01710000999", 50000, d);
  const invoiceId = await db.createInvoice(shopId, "SNAP-1", 10000, "2026-12-01");
  const snap: any = await intel.captureSnapshot(d, "2026-12-14", "test", {
    afterConsistentRead: async () => {
      // Concurrent change from a second connection, mid-capture.
      await pool.query("UPDATE invoices SET amount=50000 WHERE id=$1", [invoiceId]);
      await pool.query(
        "INSERT INTO promises(invoice_id,amount,promised_date,status) VALUES($1,7000,'2026-12-20','LOCKED')", [invoiceId]);
    },
  });
  assert.equal(Number(snap.total_outstanding), 10000, "buckets from the transaction view");
  assert.equal(Number(snap.promised_open), 0, "extras from the same view, not the concurrent write");
  const again: any = await intel.captureSnapshot(d, "2026-12-14", "test");
  assert.equal(again.id, snap.id, "idempotent per date");
});

test("close-out report + API: reconciles, discrepancy shown, unknown stays unknown, role-gated", async () => {
  const d = (await pool.query("INSERT INTO distributors(name) VALUES('Close Co') RETURNING id")).rows[0].id;
  const shopId = await db.createShop("Close Shop", "01710000888", 50000, d);
  await db.createInvoice(shopId, "CLOSE-1", 20000, "2026-12-01");
  // Opening snapshot on 2026-11-01 = 20000 outstanding.
  await pool.query(
    `INSERT INTO receivables_snapshots(distributor_id,business_date,capture_source,total_outstanding,current_debt,buckets,disputed,in_review,pending_cash,pending_credits,verified_allocated,approved_credits,outstanding_invoices,shops_with_debt)
     VALUES($1,'2026-11-01','test',20000,20000,'{}',0,0,0,0,0,0,1,1)`, [d]);
  // Closing snapshot on 2026-12-01 = 15000, but no period movements
  // are dated inside the window, so discrepancy must show -5000.
  await pool.query(
    `INSERT INTO receivables_snapshots(distributor_id,business_date,capture_source,total_outstanding,current_debt,buckets,disputed,in_review,pending_cash,pending_credits,verified_allocated,approved_credits,outstanding_invoices,shops_with_debt)
     VALUES($1,'2026-12-01','test',15000,15000,'{}',2000,0,500,300,0,0,1,1)`, [d]);
  const report = await intel.closeOutReport(d, "2026-11-01", "2026-12-01");
  assert.equal(report.opening, 20000);
  assert.equal(report.actualClosing, 15000);
  assert.equal(report.pendingCash, 500);
  assert.equal(report.pendingCredits, 300);
  assert.equal(report.disputedOutstanding, 2000);
  assert.equal(report.discrepancy, report.actualClosing! - report.expectedClosing!);
  assert.equal(report.reconciles, report.discrepancy === 0);

  const unknown = await intel.closeOutReport(d, "2026-10-01", "2026-10-31");
  assert.equal(unknown.opening, null, "missing snapshot is unknown, never invented");
  assert.equal(unknown.discrepancy, null);

  const adminCookie = await loginAs("pol-admin");
  const csvRes = await closeOutRoute.GET(new Request(
    "http://localhost/api/close-out?from=2026-11-01&to=2026-12-01&format=csv",
    withCsrf({ headers: { cookie: adminCookie } })));
  assert.equal(csvRes.status, 200);
  assert.match(csvRes.headers.get("content-type") ?? "", /text\/csv/);
  const csv = await csvRes.text();
  assert.match(csv, /opening_outstanding_bdt/);
  assert.match(csv, /discrepancy_bdt/);

  // No params: defaults to the last 30 days, not a 400 (live test).
  const defaultRes = await closeOutRoute.GET(new Request(
    "http://localhost/api/close-out",
    withCsrf({ headers: { cookie: adminCookie } })));
  assert.equal(defaultRes.status, 200, "close-out with no params uses the default range");
  const defaultBody = await defaultRes.json();
  assert.ok(defaultBody.closeOut.from < defaultBody.closeOut.to, "default from is before to");

  const staffCookie = await loginAs("pol-staff");
  const denied = await closeOutRoute.GET(new Request(
    "http://localhost/api/close-out?from=2026-11-01&to=2026-12-01",
    withCsrf({ headers: { cookie: staffCookie } })));
  assert.equal(denied.status, 403, "staff cannot export the close-out");
});

test("onboarding: steps from real records, warnings, no fake completion", async () => {
  const d = (await pool.query(
    "INSERT INTO distributors(name,status) VALUES('Onboard Co','trial') RETURNING id")).rows[0].id;
  const empty = await intel.onboardingProgress(d);
  // v0.25.0: four steps — business details, retailers + invoices, team
  // (optional), first contact — each done only from real records.
  assert.equal(empty.steps.length, 4);
  assert.equal(empty.steps[0].done, true, "workspace exists");
  assert.ok(empty.steps.slice(1).every((s) => !s.done), "nothing else is faked done");
  assert.ok(empty.warnings.some((w) => /trial/i.test(w)));

  const shopId = await db.createShop("Onboard Shop", "", 50000, d);
  const mid0 = Object.fromEntries((await intel.onboardingProgress(d)).steps.map((s) => [s.key, s]));
  assert.equal(mid0.records.done, false, "a retailer without invoices is not the step");
  await db.createInvoice(shopId, "ONB-1", 9000, "2026-12-01");
  const mid = await intel.onboardingProgress(d);
  const byKey = Object.fromEntries(mid.steps.map((s) => [s.key, s]));
  assert.equal(byKey.records.done, true);
  assert.equal(byKey["first-contact"].done, false);
  assert.ok(mid.warnings.some((w) => /no phone/i.test(w)));
  assert.ok(mid.warnings.some((w) => /call-permission/i.test(w)));

  await pool.query(
    "INSERT INTO retailer_links(shop_id,token_hash,expires_at) VALUES($1,'onb-hash',now()+interval '1 day')", [shopId]);
  const done = await intel.onboardingProgress(d);
  const doneByKey = Object.fromEntries(done.steps.map((s) => [s.key, s]));
  assert.equal(doneByKey["first-contact"].done, true, "a bill link sent counts as first contact");
});

test("ASR usage metering: duration stored, unknown null, totals never fake zero", async () => {
  const d = (await pool.query("INSERT INTO distributors(name) VALUES('Usage Co') RETURNING id")).rows[0].id;
  await intel.recordUsage({
    distributorId: d, provider: "groq", model: "whisper-large-v3", feature: "browser_negotiation",
    requestType: "asr", success: true, audioSeconds: 12.5, idempotencyKey: "asr-known-1",
  });
  let usage = await intel.workspaceUsage(d);
  assert.equal(usage.audioSeconds, 12.5);
  await intel.recordUsage({
    distributorId: d, provider: "groq", model: "whisper-large-v3", feature: "browser_negotiation",
    requestType: "asr", success: true, audioSeconds: null, idempotencyKey: "asr-unknown-1",
  });
  usage = await intel.workspaceUsage(d);
  assert.equal(usage.audioSeconds, null, "partial knowledge is unknown, not a fake total");
  assert.equal(usage.audioSecondsKnown, 12.5);
  assert.equal(usage.audioUnknownEvents, 1);
  const row = (await pool.query(
    "SELECT audio_seconds FROM provider_usage_events WHERE idempotency_key='asr-unknown-1'")).rows[0];
  assert.equal(row.audio_seconds, null, "stored null, never zero");
});
