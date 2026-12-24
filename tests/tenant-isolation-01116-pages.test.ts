// Tenant isolation, pages wave (v0.11.16, review P0): the dashboard
// and admin pages load only the signed-in user's distributor's rows.
// Pages are React Server Components, so these are source pins over
// the data-loading lines (the same style as the dashboard-layout pin
// in tests/tenant-isolation-01116.test.ts) — the live production
// smoke at the end of this wave proves the pages render tenant-scoped
// data end to end. Retailer surfaces are pinned here too: a retailer
// session is bound to one shop, and every retailer route checks the
// invoice against that shop.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";

function src(rel: string): string {
  return readFileSync(path.join(process.cwd(), rel), "utf8");
}

// Every unscoped list call that used to appear in a dashboard page.
// A page must not contain any of these anymore (getPermissions() is
// the one deliberate exception: it is looked up by scoped shop ids
// only, and is pinned separately below).
const UNSCOPED = [
  /listShops\(\)/,
  /listInvoices\(\)/,
  /listPromises\(\)/,
  /listPayments\(\)/,
  /listReceipts\(\)/,
  /listEscalations\(\)/,
  /listUsers\(\)/,
  /outstandingTotal\(\)/,
  /listPendingCashPayments\(\)/,
  /listBkashTrxNotes\(\)/,
];

const PAGES: { file: string; scoped: RegExp[] }[] = [
  {
    // v0.25.0: Today reads only aggregate SQL, each call scoped by the
    // session tenant (lib/money.ts, lib/today.ts).
    file: "app/dashboard/page.tsx",
    scoped: [
      /moneyByShop\(distributorId, todayISO\)/,
      /verifiedReceived\(distributorId, /,
      /todayActions\(distributorId, /,
      /onboardingProgress\(distributorId\)/,
      // v0.15.0, Batch 4, audit J-P1-01: the page no longer calls
      // outstandingTotal — the money strip computes every figure
      // from the three scoped lists above.
    ],
  },
  {
    // v0.25.0: the Ledger became Retailers (the old route only redirects).
    file: "app/dashboard/retailers/page.tsx",
    scoped: [/listShops\(distributorId\)/, /moneyByShop\(distributorId, todayISO\)/, /WHERE distributor_id=\$1 AND number ILIKE/, /WHERE r\.distributor_id = \$1/],
  },
  {
    file: "app/dashboard/queue/page.tsx",
    // The three reads are lib/worklist-db.ts; tests/worklist-db.test.ts checks their scope on real rows.
    scoped: [/listShops\(distributorId\)/, /unsettledInvoices\(distributorId\)/, /promiseCounts\(distributorId\)/, /lockedPromises\(distributorId, todayISO\)/],
  },
  {
    file: "app/dashboard/add-records/page.tsx",
    scoped: [/listShops\(await dashboardDistributorId\(\)\)/],
  },
  {
    file: "app/dashboard/settlement/page.tsx",
    scoped: [
      /listShops\(distributorId\)/,
      /listInvoices\(distributorId\)/,
      /listPayments\(distributorId\)/,
      /listPendingCashPayments\(distributorId\)/,
      /listBkashTrxNotes\(distributorId\)/,
    ],
  },
  {
    file: "app/dashboard/promises/page.tsx",
    scoped: [
      /listInvoices\(distributorId\)/,
      /listPromises\(distributorId\)/,
      /listReceipts\(distributorId\)/,
    ],
  },
  {
    file: "app/dashboard/disputes/page.tsx",
    scoped: [
      /listShops\(distributorId\)/,
      /listInvoices\(distributorId\)/,
      /listEscalations\(distributorId\)/,
      /listUsers\(distributorId\)/,
    ],
  },
  {
    file: "app/dashboard/shops/[id]/page.tsx",
    scoped: [/shopProfile\(distributorId, id, role\)/, /shopRecords\(distributorId, id\)/, /moneyByShop\(distributorId, todayISO, \[id\]\)/],
  },
  {
    file: "app/dashboard/follow-up/[invoiceId]/page.tsx",
    scoped: [/loadFollowUpCase\(session\.distributorId, invoiceId/],
  },
  {
    file: "app/admin/page.tsx",
    scoped: [/listUsers\(session\.distributorId\)/],
  },
];

for (const { file, scoped } of PAGES) {
  test(`page loads only the tenant's data: ${file}`, () => {
    const text = src(file);
    for (const pin of scoped) {
      assert.match(text, pin, `${file} must scope its reads: ${pin}`);
    }
    for (const bad of UNSCOPED) {
      assert.doesNotMatch(text, bad, `${file} still has an unscoped read: ${bad}`);
    }
  });
}

test("dashboard tenant helper: no session loads no rows", () => {
  const text = src("app/dashboard/tenant.ts");
  assert.match(text, /getMePayload/, "the distributor comes from the session");
  // v0.22.0: also no tenant for must-change and SR sessions (the layout
  // redirects them, but Next renders the page in parallel).
  assert.match(text, /const allowed = me\.loggedIn && !me\.mustChangePassword && me\.role !== "sr"/, "no session means no distributor matches");
  assert.match(text, /distributorId: allowed \? \(me\.distributorId \?\? 1\) : -1/, "no session means no distributor matches");
});

test("queue + disputes pages: the global permissions map is only ever keyed by scoped shops", () => {
  for (const file of ["app/dashboard/queue/page.tsx", "app/dashboard/disputes/page.tsx"]) {
    const text = src(file);
    // v0.25.0: the queue reads the scoped records map as `perms`.
    assert.match(text, /permissionRecords\.get\(|perms\.get\(/, `${file} looks permissions up per shop, never lists them`);
    assert.doesNotMatch(text, /getPermissions\(\w*\)\.|Object\.values\(getPermissions/, `${file} never enumerates the global permissions map`);
  }
});

test("retailer page: invoices are filtered to the session shop only", async () => {
  const text = src("app/retailer/page.tsx");
  assert.match(text, /getRetailerShopId\(/, "the shop comes from the retailer session, never a parameter");
  assert.match(
    text,
    /retailerInvoices\(shop\.id/,
    "only the session shop's invoices are listed"
  );
  assert.doesNotMatch(text, /searchParams.*shopId|shopId.*searchParams/, "no shop id is accepted from the URL");
});

test("retailer routes: every invoice action checks the session shop", async () => {
  const confirm = src("app/api/retailer/confirm/route.ts");
  assert.match(confirm, /confirmCurrentBalance\(retailer\.shopId/, "confirm checks the invoice belongs to the session shop");
  const dispute = src("app/api/retailer/dispute/route.ts");
  assert.match(dispute, /invoice\.shop_id !== retailer\.shopId/, "dispute checks the invoice belongs to the session shop");
  const cap = src("app/api/retailer/cap/route.ts");
  assert.match(cap, /retailerShop\(retailer\.shopId\)/, "the cap route touches only the session shop");
  assert.doesNotMatch(cap, /body\?\.shopId/, "the cap route takes no shop id from the body");
  const bkash = src("app/api/retailer/payments/bkash/create/route.ts");
  assert.match(bkash, /!invoice \|\| invoice\.shop_id !== retailer\.shopId/, "bKash checkout checks the invoice belongs to the session shop");
});

test("auto-call tick: a staff trigger dials only that staff member's distributor; the secret trigger stays global", () => {
  // The tick route accepts two callers: the deployer's ping secret
  // (the server worker — global, by design) and a staff session
  // (the dashboard "Run now" button — scoped). The tick response
  // carries the attempted invoice numbers, so a staff trigger must
  // never report another distributor's invoices.
  const tick = src("app/api/calls/auto/tick/route.ts");
  assert.match(tick, /requireStaffUser\(req\)/, "a staff trigger resolves the session user");
  assert.match(
    tick,
    /runAutoCallTick\(new Date\(\), undefined, auth\.distributorId\)/,
    "the tick runs with the staff caller's distributor"
  );
  const lib = src("lib/auto-call.ts");
  assert.match(
    lib,
    /selectAutoCallCandidates\(now, settings, id\)/,
    "runAutoCallTick selects candidates per distributor when asked"
  );
  assert.match(
    lib,
    /listInvoices\(distributorId\)/,
    "selectAutoCallCandidates lists only the invoices of that distributor"
  );
  const recent = src("app/api/calls/auto/recent/route.ts");
  assert.match(recent, /listRecentCalls\(10, distributorId\)/, "the staff-visible recent list is tenant-scoped");
});
