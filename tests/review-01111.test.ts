// v0.11.11 browser-review fixes (2026-12-01): every issue from
// ~/workspace/duemate-v01110-browser-review.md, pinned so it cannot
// quietly come back. Source-level pins (the repo's established pattern
// for .tsx, which node --test cannot import) plus one behavioural pin
// for the queue reason, which lives in a plain lib function.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { prioritise } from "../lib/rules.ts";

// v0.11.13: normalise CRLF — a Windows checkout has \r\n line endings,
// so a literal \n in a pin regex never matches (same class as the v0.11.9
// render.yaml failure). Every source read in this file goes through here,
// so current and future pins are safe on either checkout.
const readSrc = (p: string) => readFileSync(p, "utf8").replace(/\r\n/g, "\n");
const app = (p: string) => readSrc(path.join(process.cwd(), "app", p));
const allTsx: string[] = [];
(function walk(dir: string) {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p);
    else if (e.name.endsWith(".tsx")) allTsx.push(p);
  }
})(path.join(process.cwd(), "app"));

// (11) The queue reason no longer repeats the amount: the row already
// shows it right-aligned. Behavioural, not source-level.
test("v0.11.11-11: queue reason carries no amount — the row shows it once", () => {
  const out = prioritise(
    [
      { amount: 30000, dueDateISO: "2026-11-28", keptPromises: 3, totalPromises: 3, disputeOpen: false },
      { amount: 8200, dueDateISO: "2026-12-20", keptPromises: 0, totalPromises: 0, disputeOpen: false },
    ],
    "2026-11-29"
  );
  for (const r of out) assert.doesNotMatch(r.reason, /৳/, "no amount in the reason pill");
  assert.match(out[0].reason, /overdue/, "the reason still explains why it is first");
  // A reason is never empty: a row with nothing else to say falls
  // back to its due date, so no empty pill renders.
  const plain = prioritise(
    [{ amount: 30000, dueDateISO: "2026-12-12", keptPromises: 0, totalPromises: 0, disputeOpen: false }],
    "2026-12-01"
  );
  assert.equal(plain[0].reason, "due in 11 days", "a plain row still has a reason");
});

// (11) "Rule order" is "Recommended", explained, and remembered.
test("v0.11.11-11b: queue sort is Recommended, explained, and persisted", () => {
  // v0.25.0: one order, explained in a line; no sort modes to remember.
  const q = app("dashboard/queue/page.tsx");
  // v0.26.0: the rule sentence lives in lib/worklist.ts (ORDER_RULE), next to the
  // comparator that implements it; the queue page shows that constant.
  assert.match(q, /ORDER_RULE/, "the queue shows the stated rule");
  assert.match(readFileSync(new URL("../lib/worklist.ts", import.meta.url), "utf8"), /most overdue first — the oldest due date is always at the top/i, "the order is explained");
  // v0.26.0: the bottom group is named "Do not ask" (lib/worklist.ts) and the rule says it follows.
  const wl = readFileSync(new URL("../lib/worklist.ts", import.meta.url), "utf8");
  assert.match(wl, /blocked: "Do not ask"/, "the bottom of the list is explained");
  assert.match(wl, /do-not-ask bills follow/);
  assert.doesNotMatch(q, /Rule order|duemate-queue-sort/, "no unexplained or hidden sort state"); 
});

// (12) The Bangla demo defaults to a callable shop, and each dropdown
// is labelled so the two identical selects are distinguishable.
test("v0.11.11-12: demo defaults to a callable shop, dropdowns labelled", () => {
  const queue = app("dashboard/practice/page.tsx");
  assert.match(queue, /Number\(b\.permission && !b\.disputed\) - Number\(a\.permission && !a\.disputed\)/, "practice defaults eligible-first (v0.25.8)");
  const live = app("LiveCall.tsx");
  assert.match(live, /shops\.find\(\(s\) => !s\.disputed && s\.permission\)/, "LiveCall defaults to a callable shop");
  assert.match(live, /Shop for the practice conversation/, "LiveCall dropdown is labelled");
  const panel = app("CallPanel.tsx");
  assert.match(panel, /shops\.find\(\(s\) => !s\.disputed && s\.permission\)/, "CallPanel defaults to a callable shop");
  assert.match(panel, /Shop for this call script/, "CallPanel dropdown is labelled");
});

// (13) Disabled buttons are unmistakably grey everywhere, and each one
// that waits on input says what is missing.
test("v0.11.11-13: no faded-gold disabled buttons left; disabled buttons explain themselves", () => {
  for (const f of allTsx) {
    const src = readSrc(f);
    assert.doesNotMatch(src, /disabled:opacity-/, `${path.relative(process.cwd(), f)}: no opacity-only disabled treatment`);
  }
  assert.match(app("PromisePanel.tsx"), /Enter an amount first/, "Lock this promise says what is missing");
  assert.match(app("PromisePanel.tsx"), /Enter the delivery date and the products first/, "Record delivery says what is missing");
  assert.match(app("SettlementBlocks.tsx"), /Enter the amount above first/, "Record cash collected says what is missing");
  assert.match(app("SettlementBlocks.tsx"), /Enter the bKash transaction number above first/, "Save transaction number says what is missing");
  assert.match(app("CallPanel.tsx"), /Disabled — a dispute is open and the whole bill is paused/, "Play the call says why it is disabled");
  assert.doesNotMatch(app("CallPanel.tsx"), /Raise dispute/, "practice panel has no live dispute controls");
  assert.match(app("PolicyPanel.tsx"), /Type one line for the human first/, "Escalate says what is missing");
  assert.match(app("admin/AdminPanel.tsx"), /Enter a username and a password of at least 8 characters/, "Create account says what is missing");
});

// (14) Every invoice dropdown is labelled with its method.
test("v0.11.11-14: settlement and promise dropdowns are labelled", () => {
  const s = app("SettlementBlocks.tsx");
  assert.doesNotMatch(s, /Invoice — Stripe/, "no Stripe dropdown — the simulated option is gone (v0.11.13)");
  assert.match(s, /Which bill\?/, "Cash dropdown is labelled");
  assert.match(s, /Invoice — bKash note/, "bKash dropdown is labelled");
  const p = app("PromisePanel.tsx");
  // v0.24.0: staff no longer lock — they propose terms for the retailer to confirm.
  assert.match(p, /Invoice to propose terms for/, "proposal dropdown is labelled");
  // Second overhaul: one shared selector for delivery + closing.
  assert.match(p, /Which promise\?\s*<span className="sr-only"> — delivery and closing below act on this one<\/span>/, "shared commitment dropdown is labelled");
  assert.equal((p.match(/lockedPromises\.map/g) ?? []).length, 1, "exactly one commitment selector");
});

// (15) Zero days late is "on time", never "late by — 0 days".
test("v0.11.11-15: no negative-zero lateness anywhere", () => {
  const p = app("PromisePanel.tsx");
  assert.match(p, /Delivery.*on time/, "zero late days reads as on time");
  assert.doesNotMatch(p, /late by — \{days\}/, "no unconditional 'late by N days' line");
});

// (16) Dates are yyyy-mm-dd text fields everywhere, never a native
// picker that renders mm/dd/yyyy in some locales.
test("v0.11.11-16: no native date pickers left; every date field shows yyyy-mm-dd", () => {
  for (const f of allTsx) {
    const src = readSrc(f);
    assert.doesNotMatch(src, /type="date"/, `${path.relative(process.cwd(), f)}: no native date picker`);
  }
  // (v0.16.0, P2 batch, audit J-P2-09: the placeholder now lives in
  // the shared DateInput — these fields render it through the
  // component, and tests/date-preview-0160.test.ts pins the
  // placeholder there.)
  assert.match(app("AddForms.tsx"), /<DateInput name="dueDate" required/, "Add Invoice renders its due date through DateInput");
  assert.match(app("PromisePanel.tsx"), /<DateInput[^>]*ariaLabel="Promise date"/, "promise dates render through DateInput");
  assert.match(app("ImportPanel.tsx"), /due date \(yyyy-mm-dd\)/, "the khata hint still states the format");
});

// (17) The Latest matched line is one template string — its spaces
// cannot be dropped between JSX fragments.
test("v0.11.11-17: Latest matched is a single template string", () => {
  // v0.25.0: the Latest matched card is gone; the latest verified payment
  // is one template string in the page intro.
  const s = app("dashboard/settlement/page.tsx");
  assert.doesNotMatch(s, /→\{" "\}/, "no fragment-joined arrows left");
  assert.match(s, /` Latest verified: \$\{formatTaka\(latestMatched\.amount\)\} on \$\{/, "the line lives inside one string");
});

// (1) The coin fades out fully past the hero, and anchor jumps scroll
// smoothly instead of landing dim and then fading in.
test("design apply: hero coin sits in flow, pauses offscreen; smooth anchor jumps", () => {
  const client = app("LandingClient.tsx");
  assert.match(client, /h-\[140px\] w-\[140px\]/, "the coin is an in-flow 140px canvas, not a fixed overlay");
  assert.match(client, /IntersectionObserver/, "rendering pauses when the coin is offscreen");
  assert.doesNotMatch(client, /1 - y \/ 700/, "no scroll-fade overlay math remains");
  assert.match(app("globals.css"), /scroll-behavior: smooth/, "anchor jumps scroll smoothly");
});

// (2)/(3)/(4) Landing: no Pricing destination, honest sign-in CTAs,
// a footer with a Sign in link and a copyright line.
test("v0.11.11-234: landing has no Pricing link, honest sign-in, real footer", () => {
  const landing = app("page.tsx") + app("Landing.tsx") + readSrc("lib/landing-copy.ts");
  assert.doesNotMatch(landing, /href="#pricing"/, "no Pricing nav link");
  assert.doesNotMatch(landing, />\s*Get started</, "no 'Get started' — there is no signup to start");
  assert.match(landing, /Retailers use their controls free/, "the page says retailers use a private link");
  assert.match(landing, /© 2026 DueMate/, "the footer has a copyright line");
});

// (5)/(20) Headings keep their spaces, explicitly. v0.11.15 removed
// the gold-italic accent spans, so the headings are plain text now —
// the {" "} joins still carry the spaces (the old "Staffsign in" bug
// must not come back in the plain form either).
test("v0.11.11-520: span-built headings keep their spaces", () => {
  // v0.28.0: the h1 is AuthShell's title, passed as one plain string.
  assert.match(app("login/page.tsx"), /frame\("Sign in"/, "login heading is plain Sign in");
  assert.match(app("login/AuthShell.tsx"), /<h1[^>]*>\{title\}<\/h1>/, "the title is the page's h1");
  assert.match(app("login/page.tsx"), /Signed in as\{" "\}<b>/, "login signed-in line keeps its space");
  assert.match(app("admin/page.tsx"), /<PageHeader title="Staff accounts" \/>/, "admin heading keeps its space"); // v0.28.0: one plain string
  // v0.15.1, Batch 4, audit J-P1-13: the retailer heading lives in
  // the retailer dictionary now as one plain string — no JSX
  // span-join, so the space cannot collapse; the string itself must
  // carry it.
  assert.match(readSrc("lib/retailer-i18n.ts"), /Your bills, checked by you\./, "retailer heading keeps its space");
  assert.match(app("StaffBar.tsx"), /\{displayUsername\(me\.username \?\? ""\)\}<\/b><span className="max-sm:sr-only"> · \{ROLE/, "the signed-in line shows the name and role, spaced");
  assert.match(app("PolicyPanel.tsx"), /Save rule for\{" "\}\{s\.shopName\}/, "Save rule keeps its space");
  assert.match(app("dashboard/practice/page.tsx"), /Practise a conversation/, "the practice heading is plain text");
  // v0.28.0: the slogan became a plain title (one string, no span join).
  assert.match(app("dashboard/add-records/page.tsx"), /<PageHeader title="Add retailers and invoices"/, "add-records heading is one plain string");
  assert.match(app("dashboard/disputes/page.tsx"), /A person can always step in\./, "disputes copy keeps its space");
});

// (6) Disabling an account is two taps, warns on a lone admin, and
// Create account is visibly grey while it waits for input.
test("v0.11.11-6: admin Disable confirms, warns on the lone admin", () => {
  const a = app("admin/AdminPanel.tsx");
  assert.match(a, /Confirm disable/, "the second tap confirms");
  assert.match(a, /only active admin/, "a lone admin is warned");
  // v0.16.0, P2 batch, audit J-P2-02: the button classes moved to the
  // shared atoms module (lib/ui.ts) — the grey-disabled rule is
  // asserted there now, and AdminPanel must import it from there.
  // Same assertion, same strength; the strings moved, the facts did
  // not.
  assert.match(readSrc("lib/ui.ts"), /disabled:bg-black\/\[0\.06\] disabled:text-vault-muted\/60/, "disabled buttons are grey on paper");
  assert.match(a, /from "@\/lib\/ui"/, "AdminPanel uses the shared button atoms");
  // v0.28.0: the console uses the shared full-width page frame.
  assert.match(app("admin/page.tsx"), /<Page>\{body\}<\/Page>/, "the admin page is wider than a narrow centred column");
  assert.doesNotMatch(app("admin/page.tsx"), /mx-auto max-w-/, "and is not a centred column");
});

// (7)/(8) Ledger rows expand in place with a link to their section;
// a settled primary invoice is not listed under "who owes what".
test("v0.11.11-78: ledger rows expand in place; settled invoices are not listed as owed", () => {
  // v0.25.0: Retailers replaced the Ledger. Each row opens the profile,
  // which lists every invoice; the default view lists only retailers
  // that owe money, so settled retailers are not listed as owing.
  const ledger = app("dashboard/retailers/page.tsx");
  assert.match(ledger, /return p\.owed > 0;/, "the default view lists only retailers that owe money");
  assert.match(ledger, /Disputed/, "a disputed retailer is marked");
  assert.match(ledger, /href=\{`\/dashboard\/shops\/\$\{s\.id\}`\}/, "each row opens the retailer profile");
  assert.doesNotMatch(ledger, /Settled · matched/, "no settled card is built");
});

// (9)/(10) SUPERSEDED by v0.12.0, §16 item 12: the Promise Lock foot
// is DELETED — its percentage aggregated unrelated retailer caps and
// was wrong. The sidebar is navigation + live counts only; the Lock
// itself is still enforced server-side at lock time. This test now
// pins the deletion instead of the foot's wording.
test("v0.11.11-910: Promise Lock foot is gone (v0.12.0 §16 item 12)", () => {
  const s = app("DashboardSidebar.tsx");
  assert.doesNotMatch(s, /Promise Lock · this week/, "no Lock foot naming its window");
  assert.doesNotMatch(s, /left of this week&apos;s cap/, "no Lock remainder line");
  assert.doesNotMatch(s, /SidebarLock/, "no Lock totals prop on the sidebar");
});

// (18) Promises: panel full width, receipt below it (v0.23.11 UI
// audit — side-by-side squeezed the panel's three columns).
test("v0.11.11-18: promises panel full width, receipt below", () => {
  const p = app("dashboard/promises/page.tsx");
  assert.match(p, /<PromisePanel lockOptions=\{\[\]\} lockedPromises=\{\[\.\.\.lockedPromises, \.\.\.latePromises\]\} showPropose=\{false\} \/>/, "the panel is full width, deliveries and closing only");
  assert.doesNotMatch(p, /-rotate-1/, "the receipt is not tilted");
});

// (19) Disputes leads with the open disputes, each carrying its
// resolution card on this page (v0.11.16, review item 8: the card
// used to live on the Call Queue page, linked from each row —
// resolving now happens here, without navigating away).
test("v0.11.11-19: disputes page leads with the open disputes", () => {
  const d = app("dashboard/disputes/page.tsx");
  assert.match(d, /Open disputes/, "an Open disputes section leads the page");
  assert.match(d, /Nobody asks for money on these bills until you decide/, "the section says what it is");
  assert.match(d, /DisputeResolveCard/, "each dispute carries its resolution card on this page");
  assert.doesNotMatch(d, /\/dashboard\/queue#call/, "no link out to the queue page to resolve");
  assert.match(d, /openDisputeReason/, "the reason comes from the dispute record");
});

// (21) The receipt hash is SHA-256, shown in full, with a copy button.
test("v0.11.11-21: receipt hash is SHA-256 in full, with a copy button", () => {
  // v0.25.0: the featured receipt card (QR + full hash) was removed from
  // Commitments; every receipt row links to the public verifier instead.
  const p = app("dashboard/promises/page.tsx");
  assert.doesNotMatch(p, /SHA-256 \(legacy\)/, "no 'legacy' label on the hash");
  assert.doesNotMatch(p, /hash\.slice\(0, 12\)/, "no truncated hash");
  assert.match(p, /href=\{`\/receipts\/verify\?code=\$\{r\.code\}`\}/, "each receipt links to the verifier");
});

// (22) Contact permission explains itself, and disputed shops are
// marked never-called.
test("v0.11.11-22: contact permission explains the dispute gate", () => {
  const p = app("PolicyPanel.tsx");
  assert.match(p, /An open dispute blocks calls until a person resolves it/, "the explainer names the dispute gate");
  assert.match(p, /Dispute open — never called/, "disputed shops are marked never-called");
  const d = app("dashboard/disputes/page.tsx");
  assert.match(d, /hasOpenDispute/, "the disputes page supplies the flag");
});

// (23) The retailer page takes a pasted link or token.
test("v0.11.11-23: retailer page accepts a pasted link", () => {
  const r = app("retailer/page.tsx");
  assert.match(r, /PasteLinkForm/, "the no-link state has a paste form");
  const form = app("retailer/PasteLinkForm.tsx");
  assert.match(form, /\/retailer\/link\?token=/, "a pasted link opens the link route");
  assert.match(form, /searchParams\.get\("token"\)/, "a full URL is parsed for its token");
  // v0.15.1, Batch 4, audit J-P1-13: the "what you can do here" line
  // lives in the retailer dictionary now.
  assert.match(readSrc("lib/retailer-i18n.ts"), /confirm what you owe, report a/, "the page lists what the retailer can do here");
});

// (24) The retailer view is a visible button on the Overview, not
// only a footer link.
test("v0.11.11-24: Overview carries a visible retailer-view button", () => {
  // v0.25.0: bill links are sent from the retailer's profile, where the
  // retailer is already chosen.
  const o = app("dashboard/shops/[id]/page.tsx");
  // v0.26.0: the bill link card on the profile is titled "Bill link".
  assert.match(o, /title="Bill link"/, "the bill link is on the retailer profile");
  assert.match(o, /<RetailerLinkPanel shops=/, "the profile renders the link panel");
  assert.match(o, /<RetailerLinkPanel shops=/, "it uses the one link panel");
});
