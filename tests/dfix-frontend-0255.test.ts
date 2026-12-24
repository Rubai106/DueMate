// Frontend defect fixes (post-v0.25.4 E2E): honest sidebar badges,
// practice stop/dispute acknowledgement + kept transcript + every open
// invoice in the picker at its outstanding amount, owner-only weekly
// limit copy, human-review cases surfaced on Disputes, credit-note
// header matching the selected filter, and the D10/minor list
// (Kept/Broken gating, retailer confirm disabling, cash finder
// no-match, proposal validation, invite reason, neutral 404).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";

const read = (p: string) => readFileSync(path.join(process.cwd(), p), "utf8");

test("D3: sidebar badges say what they count", () => {
  const sidebar = read("app/DashboardSidebar.tsx");
  // Follow-up counts every non-settled bill still owed (future/held/
  // disputed included): "bills", not "due" — opening a dispute must
  // not drop the count its description says includes held bills.
  assert.match(sidebar, /key === "due" \? `\$\{n\} bills`/);
  assert.doesNotMatch(sidebar, /`\$\{n\} due`/);
  assert.match(sidebar, /including bills not due yet and held or disputed bills/);
  // Agreements counts invoices needing a person, not open commitments.
  assert.match(sidebar, /`\$\{n\} to sort out`/);
  assert.match(sidebar, /not open commitments/);
  // TopBar: assigned count plus a human-review count that includes
  // unassigned cases, so (0) never hides waiting cases.
  const ui = read("app/dashboard/ui.tsx");
  assert.match(ui, /sidebarCounts\(me\.distributorId\)\)\.disputes/);
  assert.match(ui, /To sort out \(\{humanReview\}\)/);
  assert.match(ui, /including cases not assigned to anyone yet/);
  // Invoice creation refreshes the route (layout/badges included).
  const forms = read("app/AddForms.tsx");
  assert.match(forms, /Invoice added — the sidebar counts now include it/);
  assert.match(forms, /router\.refresh\(\)/);
});

test("D4: practice lists every open invoice, most overdue first, at outstanding", () => {
  const page = read("app/dashboard/practice/page.tsx");
  assert.doesNotMatch(page, /byShop|const primary/);
  // v0.26.2: held/disputed/settled bills are excluded from Practice.
  assert.match(page, /invoices\s*\n?\s*\.filter\(\(i\) => i\.status === "OPEN" && i\.human_help !== true && i\.historical_hold !== true && !reasons\.has\(i\.id\)\)/);
  assert.match(page, /a\.dueDate\.localeCompare\(b\.dueDate\)/);
  for (const f of ["app/LiveCall.tsx", "app/CallPanel.tsx"]) {
    const src = read(f);
    // Picker keyed by invoice (several bills per shop), amount = still owed.
    assert.match(src, /key=\{s\.invoiceId\} value=\{s\.invoiceId\}/, f);
    assert.match(src, /still owed/, f);
    assert.doesNotMatch(src, /\{s\.shopName\} — \{s\.number\} — \{formatTaka\(s\.amount\)\}/, f);
  }
});

test("D4: practice stop/dispute is acknowledged and the transcript stays", () => {
  const live = read("app/LiveCall.tsx");
  assert.match(live, /you asked us to stop calling/);
  assert.match(live, /you dispute this bill/);
  assert.match(live, /setOutcome\(heardText/);
  assert.match(live, /Conversation transcript/);
  assert.match(live, /Clear transcript/);
  // Ending manually keeps the transcript too.
  assert.doesNotMatch(live, /setLive\(false\); setTurns\(\[\]\); setAction/);
});

test("D5: weekly limit copy says owner-only everywhere", () => {
  assert.match(read("app/privacy/page.tsx"), /shown as a number to the workspace owner only/);
  assert.match(read("app/dashboard/promises/page.tsx"), /limit figure itself is owner-only/);
  for (const f of ["app/privacy/page.tsx", "app/dashboard/promises/page.tsx", "lib/landing-copy.ts"]) {
    assert.doesNotMatch(read(f), /never shown to the distributor|never the limit|Staff never see the figure/, f);
  }
});

test("D6: human-review cases surface near the top; escalate picker shows outstanding", () => {
  const page = read("app/dashboard/disputes/page.tsx");
  assert.match(page, /aria-label="Human review cases"/);
  assert.match(read("app/HumanReviewCases.tsx"), /Not assigned yet/);
  assert.match(page, /<details open=\{humanReviewCount > 0\}/);
  assert.doesNotMatch(page, /with human review below, still waiting/);
  assert.match(page, /still owed` \}\)\);/);
});

test("D8: credit-note header matches the selected filter, counts per view", () => {
  const page = read("app/dashboard/adjustments/page.tsx");
  assert.doesNotMatch(page, /Approved \(shown below\)/);
  const panel = read("app/AdjustmentsPanel.tsx");
  // The statuses are tabs, each with its count and taka, so no text has to say
  // where the other notes are. The page opens on a tab that has notes.
  assert.match(panel, /VIEWS\.find\(\(v\) => rows\.some\(\(a\) => a\.status === v\)\)/);
  assert.match(panel, /Credit notes — \{filterLabel\} \(\{shown\.length\}/);
  assert.match(panel, /submitted: "Waiting for approval"/);
  assert.match(panel, /STATUS_LABEL\[v\]\} <span[^>]*>\{list\.length\}/);
  assert.match(panel, /No credit notes are \{filterLabel\.toLowerCase\(\)\}/);
});

test("D10: Kept/Broken disabled before the promised date while money is owed", () => {
  const panel = read("app/PromisePanel.tsx");
  assert.match(panel, /const closeTooEarly = !!prom && closeDueDate > todayDhaka && \(prom\.outstanding \?\? 1\) > 0/);
  // v0.28.0: also while saving, and "kept" needs verified money behind it (F8).
  assert.match(panel, /closeOut\("KEPT"\)\} disabled=\{closeTooEarly \|\| missing > 0 \|\| closing !== null\}/);
  assert.match(panel, /closeOut\("BROKEN"\)\} disabled=\{closeTooEarly \|\| closing !== null\}/);
  assert.match(panel, /Not due yet — this commitment is for/);
  assert.match(panel, /or sooner if the bill is paid in full/);
});

test("D10: retailer confirm disables after confirmation", () => {
  const actions = read("app/retailer/RetailerActions.tsx");
  assert.match(actions, /const \[confirmed, setConfirmed\] = useState\(alreadyConfirmed\)/); // v0.27.2: seeded from the server record so it survives refresh
  // The exact balance is the only figure the server accepts, so the shop no
  // longer types it: the button is the whole form and sends that balance.
  assert.match(actions, /disabled=\{busy \|\| confirmed\}/);
  assert.match(actions, /JSON\.stringify\(\{ invoiceId, amount, balanceVersion, note: "" \}\)/);
  assert.match(actions, /confirmed \? `✓ \$\{t\.confirmSuccess\}`/);
});

test("D10: cash finder no-match keeps entered bills and total, message at top", () => {
  const cash = read("app/CashAssignment.tsx");
  assert.match(cash, /No open invoice for this shop matches/);
  assert.match(cash, /Anything you already entered below is kept/);
  assert.match(cash, /Entered so far — kept across searches/);
  // Total renders unconditionally (not only once lines are entered),
  // and the no-bills early return that hid everything is gone.
  assert.match(cash, /Allocating <strong>\{formatTaka\(total\)\}<\/strong> of \{formatTaka\(amount\)\}/);
  assert.doesNotMatch(cash, /if \(!bills\.length && !entered\.length\) return/);
  assert.match(read("app/dashboard/settlement/page.tsx"), /searchTerm=\{term\}/);
});

test("minors: specific proposal validation, invite reason, neutral 404", () => {
  const follow = read("app/FollowUpWorkflow.tsx");
  assert.match(follow, /more than this bill still owes/);
  assert.match(follow, /is in the past\. Choose today/);
  const agreement = read("app/retailer/AgreementActions.tsx");
  assert.match(agreement, /a proposal cannot be more than that/);
  assert.match(agreement, /is in the past\. Choose today/);
  const invite = read("app/admin/InvitePanel.tsx");
  assert.match(invite, /Enter the full 11-digit mobile number first/);
  const notFound = read("app/not-found.tsx");
  assert.match(notFound, /The page may have\s*\n?\s*moved, or the link may have expired/);
  assert.doesNotMatch(notFound, /Retailers never sign in/);
});
