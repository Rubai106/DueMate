// Defect fixes (5)–(7) + bKash waiting (post-v0.25.7 E2E).
// Behavioural checks for the pure definitions plus source pins for
// the DB/UI wiring that needs a browser or Postgres to observe.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { practiceConsentGate, consentKind } from "../lib/consent.ts";
import { integrationStatus } from "../lib/integrations.ts";
import { register } from "node:module";
register("./auth-hooks.mjs", import.meta.url);
const { bkashQueryRetryDelaysMs, bkashRecheckRetryDelaysMs } = await import("../lib/bkash-verify.ts");

const read = (p: string) => readFileSync(path.join(process.cwd(), p), "utf8");
const AT = "2026-12-01T00:00:00.000Z";
const grant = (channel: string, version = "1") => ({
  calls_allowed: 1, channel, scope: "ai-calls",
  consent_version: version, consent_granted_at: AT, withdrawn_at: null,
});

test("(5) practice consent gate is deterministic and explained", () => {
  // Same record, same verdict — including the raw pg boolean shape.
  assert.equal(consentKind({ ...grant("retailer-link"), calls_allowed: true }), "retailer");
  assert.equal(practiceConsentGate(grant("retailer-link")).allowed, true);
  assert.equal(practiceConsentGate(grant("retailer-in-person")).allowed, true);
  // A seed-demo grant starts practice ONLY in the sample scope, and
  // outside it the reason names the scope instead of a bare refusal —
  // the started-then-blocked inconsistency.
  const demo = grant("seed-demo", "demo-1");
  assert.equal(practiceConsentGate(demo, { demoWorkspace: true }).allowed, true);
  const outside = practiceConsentGate(demo, { demoWorkspace: false });
  assert.equal(outside.allowed, false);
  assert.match(outside.reason, /This permission is for practice only, so nothing can start here/);
  assert.match(outside.reason, /The retailer must grant permission/);
  // A later block on a previously-started invoice says what changed.
  const withdrawn = practiceConsentGate({
    ...grant("retailer-link"), calls_allowed: 0, withdrawn_at: "2026-12-20T10:00:00.000Z",
  });
  assert.equal(withdrawn.allowed, false);
  assert.equal(withdrawn.blockedState, "withdrawn");
  assert.match(withdrawn.reason, /withdrawn on 2026-12-20/);
  assert.match(withdrawn.reason, /staff switch alone does not unblock/);
  // Staff-only and never-granted are distinct, explained states.
  const staffOnly = practiceConsentGate({ calls_allowed: 1, channel: "staff-toggle", scope: "ai-calls" });
  assert.equal(staffOnly.allowed, false);
  assert.match(staffOnly.reason, /incomplete or staff-only/);
  assert.match(practiceConsentGate(null).reason, /No retailer permission is on record/);
  // One gate + one sample scope on every practice surface.
  const page = read("app/dashboard/practice/page.tsx");
  assert.match(page, /practiceConsentGate\(rec, \{ demoWorkspace: demo \}\)/);
  assert.match(page, /isSampleScopeWorkspace\(distributorId\)/);
  assert.match(page, /consentReason: gate\.reason/);
  const call = read("lib/call.ts");
  assert.match(call, /practiceConsentGate\(record, \{/);
  assert.match(call, /isSampleScopeForInvoice\(invoiceId\)/);
  assert.match(call, /calls blocked for this shop\. \$\{gate\.reason\}/);
  assert.match(read("app/api/call/respond/route.ts"),
    /const practice = true;/);
  const db = read("lib/db.ts");
  assert.match(db, /export async function isSampleScopeWorkspace/);
  assert.match(db, /isDisposableDemo\(\)\) \|\| \(await isSampleWorkspace/);
  assert.match(db, /export async function isSampleScopeForInvoice/);
  // After a stop/refusal the picker refreshes to the server's verdict.
  const live = read("app/LiveCall.tsx");
  assert.match(live, /consentReason/);
  assert.ok((live.match(/router\.refresh\(\)/g) ?? []).length >= 3);
});

test("(6) follow-up sidebar count and description agree (held included)", () => {
  const db = read("lib/db.ts");
  const fn = db.slice(db.indexOf("export async function sidebarCounts("),
    db.indexOf("export async function originalDueDates("));
  // due = the Follow-up list: non-settled + money owed (disputed/held
  // included), NOT status='OPEN' only — opening a dispute (OPEN →
  // DISPUTED) must not drop the count 11 → 10.
  assert.doesNotMatch(fn, /FROM invoices WHERE distributor_id = \$1 AND status = 'OPEN'/);
  // (The numbers themselves are compared with the ledger view, bill state
  // by bill state, in tests/menu-counts.test.ts.)
  assert.match(fn, /i\.amount - coalesce\(paid\.total, 0\) - i\.credited_total > 0\s*\n\s*AND \(i\.status <> 'SETTLED' OR /);
  assert.match(fn, /\(SELECT count\(\*\)::int FROM owing\) AS due/);
  const sidebar = read("app/DashboardSidebar.tsx");
  assert.match(sidebar, /key === "due" \? `\$\{n\} bills`/);
  assert.match(sidebar, /including bills not due yet and held or disputed bills \(listed last, never chased\)/);
  // The queue list the badge counts uses the same definition.
  assert.match(read("app/dashboard/queue/page.tsx"),
    /i\.status !== "SETTLED" && Number\(i\.accounting_remainder \?\? i\.amount\) > 0/);
});

test("(7) Settings Groq failure has a retry/test control that flips state", async () => {
  const env = { ...process.env, DATABASE_URL: "postgres://x", GROQ_API_KEY: "test-key" } as NodeJS.ProcessEnv;
  const stub = (ok: string | null, fail: string | null) => async (sql: string) => {
    if (sql.includes("pgmigrations")) {
      const { readdirSync } = await import("node:fs");
      return { rows: readdirSync(path.join(process.cwd(), "migrations"))
        .filter((f) => /^\d+_.*\.js$/.test(f)).map((f) => ({ name: f.replace(/\.js$/, "") })) };
    }
    if (sql.includes("provider_usage_events")) return { rows: [{ ok, fail }] };
    return { rows: [{ "?column?": 1 }] };
  };
  // Same-day ordering is by timestamp: success after failure clears
  // the error (the retry test working), failure after success sets it.
  const cleared = (await integrationStatus(
    stub("2026-12-20T12:00:00.000Z", "2026-12-20T09:00:00.000Z"), env, 1))
    .find((i) => i.key === "ai")!;
  assert.equal(cleared.state, "active");
  const failed = (await integrationStatus(
    stub("2026-12-20T09:00:00.000Z", "2026-12-20T12:00:00.000Z"), env, 1))
    .find((i) => i.key === "ai")!;
  assert.equal(failed.state, "error");
  assert.match(failed.detail, /The last request failed on 2026-12-20/); // v0.26.0 wording
  assert.match(failed.detail, /Retry test/);
  // The control: owner-only, CSRF, rate-limited, usage-recorded ping.
  const route = read("app/api/workspace/groq-test/route.ts");
  assert.match(route, /requireAdminUser/);
  assert.match(route, /requireCsrf/);
  assert.match(route, /requireAiRateLimit\(req, "groq-test"\)/);
  assert.match(route, /reserveAiUsage\(session\.distributorId/);
  assert.match(route, /finalizeAiUsage\(reservation\.reservationId!, \{\s*\n?\s*success: true/);
  assert.match(route, /finalizeAiUsage\(reservation\.reservationId!, \{ success: false(, errorKind: kind)? \}\)/);
  // v0.26.0: the message comes from lib/groq.ts (one wording for every page).
  assert.match(route, /groqFailureMessage\("not_configured"\)/);
  assert.match(read("lib/groq.ts"), /GROQ_API_KEY is not set on the server/);
  assert.doesNotMatch(route, /process\.env\.GROQ_API_KEY[^\n]*NextResponse/);
  const button = read("app/dashboard/settings/GroqTestButton.tsx");
  assert.match(button, /failed \? "Retry test" : "Test connection"/);
  assert.match(button, /\/api\/workspace\/groq-test/);
  assert.match(button, /router\.refresh\(\)/);
  // v0.26.0: the AI card shows the button unless no key is set; "Retry" after any failure.
  assert.match(read("app/dashboard/settings/page.tsx"),
    /ai\.state !== "not_configured" && <GroqTestButton failed=\{ai\.state === "error" \|\| ai\.state === "auth_failed"\} \/>/);
});

test("bKash waiting: manual recheck is short, stale waiting rows clear", () => {
  const saved = process.env.BKASH_QUERY_RETRY_DELAYS_MS;
  delete process.env.BKASH_QUERY_RETRY_DELAYS_MS;
  try {
    const callback = bkashQueryRetryDelaysMs();
    const recheck = bkashRecheckRetryDelaysMs();
    // Callback keeps the long execute→query race window; a re-check
    // (owner waiting) is ~5s of backoff, not ~30s (~45s observed).
    assert.equal(callback.reduce((a, b) => a + b, 0), 30_000);
    assert.ok(recheck.reduce((a, b) => a + b, 0) <= 5_000, `recheck backoff ${recheck}`);
    assert.ok(recheck.length < callback.length);
  } finally {
    if (saved === undefined) delete process.env.BKASH_QUERY_RETRY_DELAYS_MS;
    else process.env.BKASH_QUERY_RETRY_DELAYS_MS = saved;
  }
  const verify = read("lib/bkash-verify.ts");
  assert.match(verify, /opts\.recheck \? bkashRecheckRetryDelaysMs\(\) : bkashQueryRetryDelaysMs\(\)/);
  assert.match(read("app/api/payments/bkash/reconcile/route.ts"),
    /verifyBkashAttempt\(attempt, \{ recheck: true \}\)/);
  // A hung bKash endpoint cannot hang the re-check.
  assert.match(read("lib/bkash.ts"), /signal: AbortSignal\.timeout\(10_000\)/);
  // Stale sweep: >2h pending → failed (recoverable), tenant-scoped,
  // never an attempt with an open reconciliation item; swept where
  // waiting is listed (panel) and counted (pendingChecks, Today).
  const db = read("lib/db.ts");
  assert.match(db, /export const BKASH_STALE_PENDING_HOURS = 2/);
  const sweep = db.slice(db.indexOf("export async function expireStaleBkashAttempts"),
    db.indexOf("export interface BkashAttemptNeedingVerificationRow"));
  assert.match(sweep, /SET status = 'failed'/);
  assert.match(sweep, /pa\.status IN \('pending_verification', 'executed'\)/);
  assert.match(sweep, /s\.distributor_id = \$1/);
  assert.match(sweep, /NOT EXISTS \(SELECT 1 FROM payment_reconciliations/);
  const list = db.slice(db.indexOf("export async function listBkashAttemptsNeedingVerification"),
    db.indexOf("export async function resolvePaymentReconciliation"));
  assert.match(list, /await expireStaleBkashAttempts\(distributorId\)/);
  assert.match(list, /pa\.created_at > now\(\) - interval '7 days'/);
  assert.match(db.slice(db.indexOf("export async function pendingChecks")),
    /await expireStaleBkashAttempts\(distributorId\)/);
  assert.match(read("lib/today.ts"), /await expireStaleBkashAttempts\(tenant\)/);
});
