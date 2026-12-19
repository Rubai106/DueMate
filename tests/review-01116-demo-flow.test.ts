import { after as releaseSchema } from "node:test";
// v0.11.16 demo-flow + Overview + disputes wave (review item 8 and
// friends): source-level pins (the repo's established pattern for
// .tsx, which node --test cannot import) plus behavioural pins where
// the logic lives in a plain lib function. Covers the queue demo flow,
// the seven-act nav order, in-page dispute resolution, the Overview
// first action + footer removal + pilot panel, the add-records order,
// PolicyPanel rollback + consent provenance, and date formatting.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, mkdtempSync } from "node:fs";
import { register } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";
import { getPilotEvidence } from "../lib/pilot-evidence.ts";
import { formatDateBD, formatDateLongBD } from "../lib/dates.ts";
import { removeTestDir, withCsrf } from "./test-helpers.ts";
import { setupTestSchema, teardownTestSchema } from "./pg-test-setup.mjs";

// v0.11.13: normalise CRLF — a Windows checkout has \r\n line endings,
// so a literal \n in a pin regex never matches. Every source read in
// this file goes through here.
const readSrc = (p: string) => readFileSync(p, "utf8").replace(/\r\n/g, "\n");
const app = (p: string) => readSrc(path.join(process.cwd(), "app", p));
const dash = (p: string) => readSrc(path.join(process.cwd(), "app", "dashboard", p));

// --- Item 1: demo flow — call queue ------------------------------------

// (1a) The scripted call is demoted to a collapsed "Sample script"
// section — it is NOT beside the live AI demo in the main path — and
// the real browser AI conversation (LiveCall) is the one expanded,
// primary demo interaction.
test("v0.11.16-1a: scripted call is a collapsed sample; the live AI demo is the primary interaction", () => {
  const q = dash("queue/page.tsx");
  assert.match(q, /Sample script/, "the scripted call is labelled a sample script");
  assert.match(q, /<details[^>]*>/, "the sample script is a collapsed details block");
  assert.doesNotMatch(q, /<details[^>]*open/, "the sample script is collapsed, not open, by default");
  // The scripted panel lives inside the collapsed block, and the live
  // demo does not: LiveCall renders before the <details> opens.
  const detailsAt = q.indexOf("<details");
  const liveAt = q.indexOf("<LiveCall");
  const panelAt = q.indexOf("<CallPanel");
  assert.ok(detailsAt > -1 && liveAt > -1 && panelAt > -1, "queue renders LiveCall, CallPanel and the details block");
  assert.ok(liveAt < detailsAt, "the live AI demo comes before the collapsed sample script");
  assert.ok(panelAt > detailsAt, "the scripted panel lives inside the collapsed sample section");
  assert.doesNotMatch(q, /grid gap-4 lg:grid-cols-2[^]*<LiveCall[^]*<CallPanel/, "LiveCall and CallPanel are no longer side by side as co-equal demos");
});

// (1b) Prioritisation and calling controls are distinct, clearly
// headed sections — prioritisation first, then calling controls
// (auto-call worker + settings, the AI demo, phone-call status).
test("v0.11.16-1b: queue separates prioritisation from calling controls", () => {
  const q = dash("queue/page.tsx");
  assert.match(q, /aria-label="Prioritisation"/, "a headed Prioritisation section exists");
  assert.match(q, /aria-label="Calling controls"/, "a headed Calling controls section exists");
  assert.ok(
    q.indexOf('aria-label="Prioritisation"') < q.indexOf('aria-label="Calling controls"'),
    "prioritisation comes first, calling controls second"
  );
  assert.match(q, /aria-label="Auto-call worker"/, "the auto-call worker is a headed part of calling controls");
  assert.match(q, /aria-label="AI demo"/, "the AI demo is a headed part of calling controls");
  assert.match(q, /aria-label="Phone-call status"/, "phone-call status is a headed part of calling controls");
  const controlsAt = q.indexOf('aria-label="Calling controls"');
  for (const part of ['aria-label="Auto-call worker"', 'aria-label="AI demo"', 'aria-label="Phone-call status"']) {
    assert.ok(q.indexOf(part) > controlsAt, `${part} lives inside the Calling controls section`);
  }
  assert.match(q, /<AutoCallLive/, "the auto-call worker (with its settings) renders in calling controls");
  assert.match(q, /<LiveCall/, "the AI demo renders in calling controls");
});

// --- Item 2: navigation follows the seven acts -----------------------
// Overview, Import (Add Records), Call Queue, Ledger, Settlement,
// Promises, Disputes — every nav item kept, only the order changed.
test("v0.11.16-2: nav order follows the seven acts", () => {
  const s = app("DashboardSidebar.tsx");
  const order = [
    'href: "/dashboard"',
    'href: "/dashboard/add-records"',
    'href: "/dashboard/queue"',
    'href: "/dashboard/ledger"',
    'href: "/dashboard/settlement"',
    'href: "/dashboard/promises"',
    'href: "/dashboard/disputes"',
  ];
  let prev = -1;
  for (const href of order) {
    const at = s.indexOf(href);
    assert.ok(at > -1, `nav still has ${href}`);
    assert.ok(at > prev, `${href} comes after the previous act`);
    prev = at;
  }
  // Nothing dropped in the reorder: all seven acts, and the counts
  // the sidebar receives are unchanged. v0.12.0, §16 item 12: the
  // Promise Lock totals are NOT among them any more — the foot is
  // deleted, so the sidebar takes counts only.
  assert.match(s, /countKey: "shops"/, "Ledger still carries its shop count");
  assert.match(s, /countKey: "due"/, "Call Queue still carries its due count");
  assert.match(s, /countKey: "disputes"/, "Disputes still carries its open count");
  assert.doesNotMatch(s, /SidebarLock/, "the sidebar takes no Lock totals any more");
});

// --- Item 3: dispute resolution in one place -------------------------
// The reason, the human action, the resolution note and the resulting
// invoice state all live on the Disputes page — no navigation to the
// Call Queue to resolve. The card reuses the same resolve API (and
// the same WhatsApp text helper) as the queue's card; the resolve
// logic itself lives server-side and is not duplicated.
test("v0.11.16-3: disputes page resolves in place — card per open dispute, no trip to the queue", () => {
  const d = dash("disputes/page.tsx");
  assert.match(d, /DisputeResolveCard/, "the page renders a resolution card");
  assert.match(d, /phone: shop\?\.phone/, "the card gets the shop phone for the WhatsApp action");
  assert.doesNotMatch(d, /\/dashboard\/queue#call/, "no link out to the queue page to resolve");
  const c = app("DisputeResolveCard.tsx");
  // v0.24.0: the card is a case record. It decides through the case API
  // (/api/disputes/:id, action decide → lib/disputes.ts → resolveDispute),
  // which adds the outcome, the retailer-visible reason, reviewer rules
  // and the linked credit note. The legacy /api/disputes/resolve route
  // still delegates to the same function (pinned in routes tests).
  assert.match(c, /\/api\/disputes\/\$\{d\.id\}/, "the card calls the dispute case API");
  assert.match(c, /action: "decide", outcome, reason/, "the card sends an outcome and a reason");
  assert.match(c, /disputeWhatsAppText/, "the WhatsApp action reuses the shared dispute text");
  assert.match(c, /Reason — the retailer will see this/, "the card asks for the reason the retailer will see");
  assert.match(c, /Record decision/, "the card has the decision action");
  assert.match(c, /Open — no payment requests on this bill/, "the card states the dispute gate");
  assert.doesNotMatch(c, /from "@\/lib\/db"/, "the card holds no duplicated resolve logic — the API owns it");
});

// Behavioural pin for item 3: the exact payload the card sends
// (invoiceId + what-we-agreed note) completes a resolution through
// the resolve route — the dispute closes, the note is stored, the
// invoice is OPEN again — with no navigation involved. Uses a
// throwaway SQLite file so the real data/duemate.db is untouched.
register("./auth-hooks.mjs", import.meta.url);
const { schema, db } = await setupTestSchema("review_01116_demo_flow", {disposable:true});
const resolveDir = mkdtempSync(path.join(tmpdir(), "duemate-01116-dispute-"));
const resolveDb = await import("../lib/db.ts");
const resolveAuth = await import("../lib/auth.ts");
const resolveLogin = await import("../app/api/auth/login/route.ts");
const resolveRoute = await import("../app/api/disputes/resolve/route.ts");
after(async () => await removeTestDir(resolveDir, resolveDb));

test("v0.11.16-3b: the card's resolve payload completes the resolution (behaviour)", async () => {
  const bossId = await resolveDb.createUser("boss-01116", resolveAuth.hashPassword("bosspass1"), "admin");
  await resolveDb.setUserPassword(bossId, resolveAuth.hashPassword("bosspass1"), new Date().toISOString());
  const loginRes = await resolveLogin.POST(
    new Request("http://localhost/api/auth/login", withCsrf( {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ username: "boss-01116", password: "bosspass1" }),
    }))
  );
  assert.equal(loginRes.status, 200, "fixture login must succeed");
  const getSetCookie = (loginRes.headers as Headers & { getSetCookie?: () => string[] }).getSetCookie;
  const raw = getSetCookie?.call(loginRes.headers)?.[0] ?? loginRes.headers.get("set-cookie") ?? "";
  const cookie = raw.split(";")[0];
  assert.ok(cookie, "fixture login must set a session cookie");

  const shop = await resolveDb.createShop("Resolve Shop", "01710000031", 50000);
  const inv = await resolveDb.createInvoice(shop, "INV-RES-1", 8000, "2026-12-20");
  await resolveDb.openDispute(inv, "goods were damaged", "OTHER");
  assert.equal((await resolveDb.listInvoices()).find((i) => i.id === inv)?.status, "DISPUTED");

  // Exactly what DisputeResolveCard sends.
  const res = await resolveRoute.POST(
    new Request("http://localhost/api/disputes/resolve", withCsrf( {
      method: "POST",
      headers: { "Content-Type": "application/json", cookie },
      body: JSON.stringify({ invoiceId: inv, outcome: "partly_upheld", note: "2 cartons damaged — deduct ৳400" }),
    }))
  );
  assert.equal(res.status, 200, "the resolve call succeeds");
  assert.match(await resolveDb.getResolutionNote(inv), /2 cartons damaged — deduct ৳400$/, "the decision reason is stored");
  assert.equal((await resolveDb.listInvoices()).find((i) => i.id === inv)?.status, "OPEN", "the invoice is open again");
});

// --- Item 4: Overview first action + footer removal + pilot panel ----
test("v0.11.16-4a: Overview has one obvious Import-a-khata first action at the top", () => {
  const o = dash("page.tsx");
  assert.match(o, /aria-label="First step"/, "a headed First step section sits at the top");
  assert.match(o, /Import a khata/, "the first action says Import a khata");
  assert.match(o, /href="\/dashboard\/add-records"/, "the first action links to Add Records");
  // It comes before the strip: a first-time distributor meets it
  // before any number. (v0.15.0, Batch 4, audit J-P1-01: the "Stat
  // row" is the money strip now.)
  assert.ok(
    o.indexOf("Import a khata") < o.indexOf("money strip"),
    "the first action comes before the money strip"
  );
});

test("v0.11.16-4b: Overview footer block is gone; the gold Retailer view button stays", () => {
  const o = dash("page.tsx");
  assert.doesNotMatch(o, /<footer/, "no footer block left on the Overview");
  assert.doesNotMatch(o, /real database build · seeded demo shops/, "the seeded-demo caption is gone with the footer");
  assert.match(o, /Retailer view →/, "the Retailer view button is still on the Overview");
  assert.match(o, /border-vault-gold\/60/, "it is still a button, not footer text");
});

test("v0.11.16-4c: Overview carries the demo-data indicator, word for word", () => {
  // (v0.16.0, P2 batch, audit J-P2-10: the badge lives once in the
  // shared TopBar now — the Overview renders it through the TopBar,
  // gated on seeded data, with no copy of its own.)
  const top = readSrc(path.join(process.cwd(), "app", "dashboard", "ui.tsx"));
  assert.match(top, /Demo data — seeded shops · Sandbox payments/, "the exact demo-data indicator is in the TopBar");
  assert.match(top, /isDemoSeedData\(me\.distributorId\)/, "the TopBar badge is gated on seeded data");
  const o = dash("page.tsx");
  assert.doesNotMatch(o, /Demo data — seeded shops · Sandbox payments/, "the Overview carries no badge copy of its own");
});

test("v0.11.16-4d: pilot panel is gone from the Overview — the honest empty state lives in the submission summary", () => {
  const o = dash("page.tsx");
  // v0.15.0, Batch 4, audit J-P1-01: the pilot card is OUT of the
  // Overview entirely — the honest "no pilot yet" line belongs in
  // the one-page submission summary (CONGRESS/one-page-summary.md),
  // not on the working dashboard.
  assert.doesNotMatch(o, /aria-label="Status — pilot evidence"/, "no pilot-evidence section on the Overview");
  assert.doesNotMatch(o, /getPilotEvidence/, "the Overview no longer reads pilot evidence");
  assert.doesNotMatch(o, /No pilot data yet/, "no pilot empty-state copy on the working dashboard");
  // Behavioural: the hook still returns no data at all — no pilot
  // numbers, LOIs, quotes or traction exist anywhere in the repo.
  assert.deepEqual(getPilotEvidence(), { hasData: false }, "the hook returns empty until real data is added");
  const hook = libSrc("pilot-evidence.ts");
  assert.match(hook, /WHERE REAL DATA GOES/, "the hook documents where real data goes");
  assert.match(hook, /Never invent/, "the hook forbids inventing numbers, LOIs or quotes");
});

function libSrc(p: string): string {
  return readSrc(path.join(process.cwd(), "lib", p));
}

// --- Item 5: add-records order ----------------------------------------
// The smart record import panel sits ABOVE the manual "Add a Shop"
// and "Add an Invoice" forms — reorder only, the forms unchanged.
test("v0.11.16-5: smart import sits above the manual forms", () => {
  const a = dash("add-records/page.tsx");
  const importAt = a.indexOf("<ImportPanel");
  const shopAt = a.indexOf("<AddShopForm");
  const invoiceAt = a.indexOf("<AddInvoiceForm");
  assert.ok(importAt > -1 && shopAt > -1 && invoiceAt > -1, "import panel and both manual forms render");
  assert.ok(importAt < shopAt, "the import panel comes before Add a Shop");
  assert.ok(importAt < invoiceAt, "the import panel comes before Add an Invoice");
  assert.match(a, /Add a shop/, "the manual Add a Shop form is still there");
  assert.match(a, /Add an invoice/, "the manual Add an Invoice form is still there");
});

// --- Item 6: PolicyPanel rollback + consent provenance ----------------
test("v0.11.16-6a: a failed toggle reverts to its previous state and says so", () => {
  const p = app("PolicyPanel.tsx");
  assert.match(p, /const prev = perms\.get\(shopId\)/, "the toggle remembers the previous state first");
  assert.match(p, /setPerms\(new Map\(perms\)\.set\(shopId, prev\)\)/, "a failure puts the switch back where it was");
  assert.match(p, /Couldn't reach the server — the switch is back where it was/, "an unreachable server is reported, with the revert");
  assert.match(p, /The switch didn't save — it is back where it was/, "a failed save is reported, with the revert");
  // The refresh runs only on success — a failed toggle must not
  // refresh the page out from under the reverted state.
  const toggle = p.slice(p.indexOf("async function toggle"), p.indexOf("async function attestConsent"));
  assert.match(toggle, /if \(!res\.ok\)/, "the toggle branches on failure");
  assert.equal((toggle.match(/router\.refresh\(\)/g) ?? []).length, 1, "the toggle refreshes once, on success only");
});

test("v0.11.16-6b: each shop shows its consent provenance — never a staff grant as retailer consent", () => {
  const p = app("PolicyPanel.tsx");
  assert.match(p,/p\.verdict/,"the panel displays the recorded decision");
  assert.match(readFileSync(path.join(process.cwd(),"lib","consent.ts"),"utf8"), /Verified retailer consent/, "a retailer-channel grant is labelled verified consent");
  assert.match(readFileSync(path.join(process.cwd(),"lib","consent.ts"),"utf8"), /Demo seed — browser demonstration only/, "the demo seed is labelled a fixture, not consent");
  assert.match(p, /Withdrawn /, "a withdrawn grant shows when it was withdrawn");
  assert.match(p, /scope \$\{p\.scope\}/, "the scope is shown");
  assert.match(p, /granted by \$\{p\.grantedBy\}/, "who granted it is shown");
  assert.match(p, /formatDateBD\(p\.grantedAt\.slice\(0, 10\)\)/, "when it was granted is shown, formatted");
  assert.match(p, /No permission record — calls blocked by default/, "a shop with no record says so");
  assert.match(p, /from "@\/lib\/dates"/, "dates come from the shared formatter");
  const d = dash("disputes/page.tsx");
  assert.match(d, /getPermissionRecords/, "the disputes page reads the full permission records");
  assert.match(d, /isRetailerVerifiedConsent/, "verified consent is decided by the canonical helper");
  assert.match(d, /verifiedRetailerConsent: isRetailerVerifiedConsent\(rec\)/, "the verdict travels with the provenance");
  assert.match(d, /withdrawnAt: rec\.withdrawn_at/, "withdrawal travels with the provenance");
});

// Behavioural: the provenance the panel displays is the record the
// CORE agent extended — channel decides what counts as verified
// retailer consent, and a revocation records when it was withdrawn.
test("v0.11.16-6c: provenance rules — only a retailer channel is verified consent (behaviour)", async () => {
  const shopPhone = await resolveDb.createShop("Consent Shop", "01710000041", 50000);
  await resolveDb.setPermission(shopPhone, true, { capturedBy: "retailer", channel: "retailer-phone" });
  const byPhone = (await resolveDb.getPermissionRecords()).get(shopPhone);
  assert.ok(byPhone);
  assert.equal(byPhone.channel, "retailer-phone");
  assert.equal(byPhone.captured_by, "retailer");
  assert.equal(resolveDb.isRetailerVerifiedConsent(byPhone), false, "a staff-attested phone conversation is distinguished from an authenticated retailer");

  const shopStaff = await resolveDb.createShop("Staff Shop", "01710000042", 50000);
  await resolveDb.setPermission(shopStaff, true, { capturedBy: "boss", channel: "staff-toggle" });
  const byStaff = (await resolveDb.getPermissionRecords()).get(shopStaff);
  assert.ok(byStaff);
  assert.equal(resolveDb.isRetailerVerifiedConsent(byStaff), false, "a staff toggle is never verified consent");

  const shopSeed = await resolveDb.createShop("Seed Shop", "01710000043", 50000);
  await resolveDb.setPermission(shopSeed, true, { capturedBy: "seed", channel: "seed-demo" });
  const bySeed = (await resolveDb.getPermissionRecords()).get(shopSeed);
  assert.ok(bySeed);
  assert.equal(resolveDb.isRetailerVerifiedConsent(bySeed), false, "the demo seed is never verified consent");

  // Revoking records when it was withdrawn; granting again clears it.
  await resolveDb.setPermission(shopPhone, false, { capturedBy: "retailer", channel: "retailer-phone" });
  const withdrawn = (await resolveDb.getPermissionRecords()).get(shopPhone);
  assert.ok(withdrawn?.withdrawn_at, "a revocation records withdrawn_at");
  await resolveDb.setPermission(shopPhone, true, { capturedBy: "retailer", channel: "retailer-phone" });
  assert.equal((await resolveDb.getPermissionRecords()).get(shopPhone)?.withdrawn_at, null, "granting again clears withdrawn_at");
});

// --- Item 7: date formatting ------------------------------------------
// Displayed dates on this wave's pages use lib/dates.ts — no ISO
// (2026-12-19 style) dates in rendered output. Stored data and API
// responses are untouched: display only. Audited per page:
// - Overview: day label (long human) + chart labels ("12 Dec").
// - Queue: due dates travel to the rows as data but are never
//   rendered; the per-row call status shows no date.
// - Add records: no dates rendered by the page (the forms' date
//   inputs keep yyyy-mm-dd as input values, not display).
// - Disputes: no dates rendered except PolicyPanel provenance,
//   which formats through formatDateBD.
// - PolicyPanel provenance dates are formatted (pinned in 6b).
// One ISO display remains OUTSIDE this wave's ownership:
// AutoCallLive.tsx line ~220 renders "(due {q.dueDate})" — flagged
// for the coordinator, not edited here.
test("v0.11.16-7: the shared formatter renders Bangladeshi human dates", () => {
  assert.equal(formatDateBD("2026-12-19"), "19 Dec 2026");
  assert.equal(formatDateLongBD("2026-12-19"), "Saturday, 19 December 2026");
  assert.equal(formatDateBD("2026-12-02"), "2 Dec 2026");
  assert.equal(formatDateBD("not-a-date"), "not-a-date", "an unparseable value passes through, never crashes");
});

test("v0.11.16-7b: this wave's pages render no raw ISO date", () => {
  // No JSX interpolation of a raw ISO date field on any of the four
  // pages: dates that reach the screen go through a human formatter.
  // The check is scoped to each page's returned JSX (the component
  // return is the last `return (` in the file) — the computation
  // above it legitimately compares ISO strings.
  for (const [file, src] of [
    ["dashboard/page.tsx", dash("page.tsx")],
    ["dashboard/queue/page.tsx", dash("queue/page.tsx")],
    ["dashboard/add-records/page.tsx", dash("add-records/page.tsx")],
    ["dashboard/disputes/page.tsx", dash("disputes/page.tsx")],
  ] as const) {
    const jsx = src.slice(src.lastIndexOf("return ("));
    assert.ok(jsx.length > 0, `${file}: a returned JSX block exists`);
    assert.doesNotMatch(jsx, /\{[^}]*\bdue_date\b[^}]*\}/, `${file}: no raw due_date rendered`);
    assert.doesNotMatch(jsx, /\{[^}]*\bdueDate\b[^}]*\}/, `${file}: no raw dueDate rendered`);
  }
  const o = dash("page.tsx");
  assert.match(o, /\{dayLabel\}/, "the Overview header shows the human day label");
  // v0.15.0, Batch 4, audit J-P1-01: the collections-over-time
  // chart is gone from the Overview, so its shortDate formatter
  // goes with it. The Promised earliest date is the only other
  // date on the page and it is formatted in place with
  // toLocaleDateString — never rendered raw.
  assert.doesNotMatch(o, /shortDate\(day\)/, "no collections chart left to label");
  assert.match(o, /Earliest \$\{/, "the Promised card shows its earliest date, human-formatted");
  const d = dash("disputes/page.tsx");
  assert.match(d, /grantedAt: rec\.captured_at/, "provenance travels as raw data to the panel, which formats it");
});

releaseSchema(() => teardownTestSchema(schema, db));
