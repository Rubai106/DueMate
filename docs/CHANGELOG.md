# Changelog

## Unreleased — Receipts you can see, and fuller forms

- **Confirming cash shows its receipt code**, with a page to print or share. The code is also in the statement, the bill's history and the shop's payments. The receipt check accepts a code pasted with its "#", in groups of four or without the dash.
- **A receipt prints on its own**, without the page around it.
- **New shop** also takes an address, a route (owner) and the shop's permission to call. **One bill** takes the goods or a note. **Many at once** takes rows pasted from Excel or Google Sheets.
- **Messages wait for the figures.** On Routes, a shop's contact details and contact hours, "saved" appears once the page shows the new values, and a moved shop is shown on its new route.
- Retailers always offers "Disputed / on hold" and "Do not contact". Search in Docs and Help finds words in any order.
- One additive database change: `0045_shop_address`.

## Unreleased — Read a handwritten khata page

- **A photo of a khata page becomes bills.** Press "Read with AI" and the date, shop, Baki, Paid, Balance, total and notes appear beside the photo, in Bangla or English. Nothing is saved until a person confirms.
- **Mistakes on the page show.** The AI only copies. Plain code checks each row (Baki less Paid gives Balance) and the page total, and marks what does not add up.
- **"Paid" on the page is a claim.** It is saved as reported cash and the bill falls only when the owner confirms it. A note such as "Friday te dibe" stays a note: no promise and no dispute is made from it.
- **No stray marks around shop names**, with the AI or with the server's own reader. Part of a name no longer picks a shop, which could put a bill on the wrong one. A name close to one in your list, or the same name in the other script, is asked about.
- The photo goes to Groq (United States) only when staff press the button. DueMate does not keep it. The privacy page says so.
- No database change.

## Unreleased — Ask the shop about the cash

- **Pages open faster when many owners work at once.** With 25 owners at once on one PC, a typical page took 1.5 seconds instead of 3.2. Today and Retailers no longer stall right after a big import. No figure, rule or permission changed: tests compare every bill with the old way ([how it was measured](SCALING.md#what-was-measured)).
- **An AI call can check cash instead of asking for it.** Beside cash that waits for confirmation, the owner can have the AI ask the shop whether the amount is right. A yes is shown beside the entry and confirms nothing. Another amount is read back first; then the whole bill is paused and the owner sees both amounts and the difference.
- Only the owner can start, stop or close such a call. It asks for no money and no date, and every contact rule applies.
- **A voice check for real people** (`npm run voices` in `labs/ai-call`): each person says six short things in their own words, and the page counts what DueMate understood, would ask again, or got wrong. Only the first try counts.
- **Fixed on every AI call:** "nine thousand" is no longer heard as "no", "there is no mistake" is no longer a no, and a dispute is still filed when permission is withdrawn during the call.
- No database change.

## Unreleased — Every page answers

- **The "Sample data" labels are gone** from the dashboard, the home page, the sign-in page and the printed statement. bKash still says when it is in test mode, and a checked receipt still says which kind of workspace it came from.
- **Each part of the site has its own colour**, the same in the menu, the tabs and at the top of its pages: Today yellow, Retailers purple, Follow-up teal, Agreements blue, Money green, Settings slate. Tiles lift under the pointer and give way when pressed. What a bill's state means keeps its own four colours, always with words. The home and Help pages have colour too.
- **Pictures you can press, on every page.** Money, lateness, promises and calls are bars, day strips and timelines. Pressing one opens or filters the real records behind it. A colour never stands alone: the words say it too.
- **A recording of an AI call** is on the Docs page, for when a phone is not at hand. It uses an invented shop and a simulated phone, and says so throughout.
- **Names for an AI call can be in English.** They are filled in from your records and written in Bangla letters for the voice, and the form shows how the AI will say them.
- **The AI call card is at the top of a bill's follow-up page** when a call can be planned. When it cannot, the card says why.
- **Call history** (Follow-up): every AI call, staff call and visit in one list, with the result, the review state and, for AI calls, the written conversation. It can be filtered by day, kind and result, and exported by the owner or accountant.
- **A dispute raised on an AI call is filed with its kind** (damaged or missing goods, wrong price, wrong total, return, duplicate bill), the shop's words and any amount they mentioned. The whole bill is paused at once. An amount heard on a call never changes the bill.
- **Find box** on every dashboard page (Ctrl K): shops, bills, common jobs and pages. Moving between pages no longer reloads the site.
- **Home page you can try:** the shop agrees, the SR reports, the owner confirms, and the balance moves only at the last step. The plan chooser follows your number of shops. The page is shorter and no longer loads a 3D library.
- **Rebuilt:** shop profile, adding and importing, bill history, daily totals, routes, team, plan, help, receipt check, statement, the shop's own bill page and the platform console.
- **Fixed on the server:** a promise cannot be marked broken before its date; the same cash cannot be reported twice beyond what is owed; two people cannot open the same review case; a case cannot be given to an SR, who has no dashboard; malformed ids get a clear answer instead of an error; wrong current passwords are limited.
- No permission, contact rule or database change.

## Unreleased — Clear pages

- **No more holes in the middle.** Payments, Agreements, Problems, Late bills, Credit notes and Daily totals are now one full-width column: the figures, what needs a decision, then the list.
- **Settings is a short list:** each setting, what it is now, and "Edit" or "More". The form or the explanation opens under its own row.
- **Forms open when needed.** Updating a promise and preparing a credit note open in a panel over the page, from the row or button that asks for it. Escape or Close puts it away.
- **Follow-up:** every row has the same "View" button. Outside contact hours the page says so once, at the top.
- **Less to read:** explanations moved behind one tap, and columns that are empty for every bill are left out. No money rule, permission or database change.

## Unreleased — The next job is worked out for you

- **Today starts with one job.** DueMate picks it from the records (cash to check, then the longest overdue shop it is allowed to ask) and gives it one button. The rest follow in order. It never suggests a shop with a dispute, a promise still to come, cash being checked, or a request not to be contacted; `tests/next-shops.test.ts` holds this together with "Who to contact".
- **What is owed, in one bar:** late, not due yet, has a problem. The parts add up to the total. Reported cash and promises stay apart.
- **One meaning for each colour** on every page: green go or received, yellow late or waiting for you, blue an agreed date, red a problem. The words always say it too.
- **Calmer pages:** white background, one header row, roomier lists, one main button per list, the next step at the top of each shop.
- **Fewer taps:** "They paid all of it" fills the full amount when writing down cash. The person still presses Record and the owner still confirms.
- The shop's three answers are tinted: right, wrong, when. No money rule, permission or database change.

## Unreleased — New look

- **Every page redesigned**, from the home page and sign-in to the owner's, SR's and shop's screens. The look comes from the khata: deep green, one yellow, ruled pages with the red margin line, and a stamp for confirmed money.
- **Home page:** what is said at the counter with the answer beside it, the day as a route with four stops, one bill followed on a khata page, and a piece of the product for each person.
- **Phones:** the menu is a bar at the bottom, within reach of the thumb, and the top is one slim bar instead of two rows.
- **Easier to scan:** the main figure on Today and on a shop stands out, figures are bigger, and lists show each shop's first letter. The colour behind a letter comes from the name only and is never a rating.
- Money rules, permissions and wording of the records are unchanged. No database change.

## Unreleased — Ready for a distributor

- **New home page and Help page**, in English and Bangla: what DueMate does in a day, for whom, planned prices, common questions and four steps to start. Nobody is charged today, and the page says so.
- **Forgotten passwords.** The owner makes a new-password link for a team member; DueMate support makes one for an owner after calling them back. It works once, for 24 hours, and ends every old session. Migration `0044_password_reset_links` adds one table.
- **Statement for a shop:** unpaid bills and confirmed payments on one page, in English or Bangla, to print or save as PDF. Money that is only reported is listed apart and not taken off.
- **Import keeps mobile numbers.** A sheet may have a mobile number column; new shops used to arrive without a number and could not be called or sent a link. The template has the column too.
- **A clean install is clean.** The first account gets its own business instead of a sample one, and `npm run bootstrap` replaces a seed command that refused to run on a real database.
- **No dead bKash button:** a shop sees "Pay with bKash" only where a payment can start. Real businesses without a connected bKash account used to show a button that was always refused.
- **Easier screens.** Today opens on the three daily jobs (ask for dues, write down cash, add a shop or bill) in English and Bangla. The menu and the call answers have Bangla beside the English. Accounting words became everyday ones, for example "Late bills" for "Overdue ageing" and "Cash not on a bill yet" for "Unallocated cash". Payments, Promises and a shop's page show a box only when it holds something, small text is larger, and the phone header is shorter. No money rule changed.
- **When a page fails**, people see a plain message in English and Bangla with a button to try again.
- **Plainer settings:** a business owner no longer sees server settings or test-payment notices that do not concern them. "Automatic calls: Not connected" says what is true, and [Connecting automatic calls](CALLING-PROVIDER.md) lists what is missing.
- New browser check on a clean install: `scripts/new-business-check.mjs`, also in CI.

## Unreleased — Reported is not received

- **The shop sees reported cash.** When an SR or staff member reports cash, the shop's bill says so, says the distributor has not confirmed it yet, and that the balance falls only after that. If the amount is wrong, the shop can say so from the same bill.
- **The owner sees both accounts.** Payments shows what the retailer says beside what was reported, and points to the dispute instead of offering a confirm button that would be refused. For missing cash, Disputes warns against a correction amount, which would take the money off twice. Steps: [Payment verification](guides/PAYMENT-VERIFICATION.md).
- **Simpler for the shop:** confirming a balance is one button with nothing to type; "I cannot pay now" and "Request human help" ask once more; promises no longer look like payments; plainer Bangla.
- **Simpler for the SR:** no visit answer is chosen in advance, Bangla labels sit beside the English ones, and the screen says when an entry is only a note. Bangla digits now work in the amount boxes for cash, disputes, credit notes, follow-up and the weekly limit.
- **Permission wording:** the shop's permission covers calls from a person, not automated calls. The shop's delete button now also removes the words of AI calls.
- **Corrected documents:** the data-protection law in force, the limits of the browser-request check, and what competitors already offer.
- **Faster pages:** the menu counts read the bills once for each page instead of several times. With one owner and 10,000 bills, Today went from 3.1 to 1.5 seconds on our test PC. [What was measured](SCALING.md).
- **Privacy in Bangla:** a short summary for shopkeepers, opened from the shop's page. The page now says where data is hosted.
- **For judges:** new pages for [technical proof](JUDGE-TECHNICAL-PROOF.md), [impact and ethics](IMPACT-AND-ETHICS.md) and [growth](SCALING.md); the business page covers cost to win a customer, KarbarX and a second country. One price statement everywhere.
- No database change. New browser check: `scripts/reported-cash-check.mjs`, also in CI.

## Unreleased — AI call, sample workspaces only

- **Schedule AI call** on the follow-up page: an automated Bangla call to a registered test phone, followed live, with the result on Today for staff to approve. No paid service. Off unless `AI_CALL_STATION_SECRET` is set. See [Calling](CALLING-AND-CONFIRMATION.md#ai-call-sample-workspaces-only). Migration `0043_ai_calls` adds one table.
- **Amounts in the call reader:** tens are no longer dropped ("একশো পঞ্চাশ" was read as 100) and lakhs are understood.
- **One start command:** `npm run demo` in `labs/ai-call` starts everything with fresh sample shops and says READY or what is missing.
- **The phone is checked before dialling.** A call waits for the phone instead of being used up, and the screen says why.
- **Stricter listening:** only a plain yes confirms the amount and day; more ways of saying "do not call" are understood; what was refused, "next week" and ranges are asked again; words said just before hanging up still count.

## v0.28.0 — Product readiness: one design, real calendars, and money rules that hold (22 Dec)

Audit report, before/after pictures and the full list of findings: [evidence/final-product-audit](../evidence/final-product-audit/README.md). Migrations `0041_promise_money_links` and `0042_consent_evidence_and_visit_keys` are additive.

- **Every page redesigned** on one page frame: light navigation, shorter text, tables on desktop and cards on phones. On a phone all six menu items are visible. Settings, Payments, Disputes, Practice and the SR app changed most. Sign-in opens the dashboard directly.
- **Dates:** one accessible date field with a calendar, in Bangla on the retailer page. Typing still works. Close-out has quick ranges.
- **Promises and money:** each verified taka backs one promise; "kept" needs verified money; a credit note alone keeps no promise, but does not cost a retailer who pays the rest the kept promise; reversing the money re-checks the promise and its receipt. A cash receipt cannot be allocated twice. Cash taken off a wrong bill can go back to unallocated cash.
- **Bills no longer get stuck** after a human-review case or a dispute is closed. Bills stuck by an older version are listed on Disputes with **Release hold**.
- **Late deliveries** can be recorded after the promised date has passed.
- **Consent:** staff cannot cancel a retailer's own opt-out. What a retailer said when agreeing in person is stored. Opt-outs that a staff switch overwrote in an earlier version are respected again.
- **Security:** parallel password guesses count towards the lockout; preflight and retention are for the platform admin; delivery photos cannot be replaced; suspension ends retailer links; adding a shop no longer reveals another distributor's retailers.
- **Operations:** sample accounts with published passwords are switched off at startup on a real deployment; doctor reports an unmigrated database; `scripts/ledger-review.mjs` lists old records worth a look and changes nothing.
- **CI** now also runs the nine journeys, both interface checks, the hardening check, a migrate-twice check and the backup drill. The journeys use a fixed contact hour that is accepted only on a local demo database, so nothing is skipped at night.

## v0.27.2 — Remaining live-E2E fixes (22 Dec)

Late-delivery panels update immediately from the delivery answer (confirmed list, two-way record and close-out show the shifted date and late days without a manual refresh). Dispute decisions and reviewer assignment save visibly: the reviewer sticks at once, a failed save shows the real reason instead of a bare "Not saved.", and a slow save times out with plain guidance instead of hanging on "Saving…". A kept-commitment receipt shows the kept/verified-payment date and wording that matches a verified payment, with the promised date beside it. Retailer success banners clear themselves (and can be dismissed) instead of lingering over the next action, and the amount confirmation still shows as confirmed after a refresh. After confirming terms the retailer form closes instead of offering "Confirm these terms" again; the receipt-code link no longer touches the Review button; Bangla dates use Bangla month names; Balance explanation lists recent invoices newest first. No money-logic change; the whole-bill dispute freeze stays.

## v0.27.1 — Live E2E fixes (22 Dec)

Late-delivery panel refreshes in place (no stale on-time/shift), "late by 1 day" without a dash that read as a minus, partial-delivery checkbox below the agreed-date input, and the invoice due-date move is stated in the success message and the evidence timeline (new delivery entry). Retailer proof shows the current commitment date with the moved-from date. A promise covered by verified payments is kept even when the invoice still has a balance. Retailer amount confirmation stays visible as an earlier confirmation after the balance changes. Bangla success banners re-render in the chosen language. Cold-start delay is free-tier hosting, unchanged.

## v0.27.0 — UI/UX refresh (22 Dec)

Presentation only — no API, schema, migration, permission, contact, consent, payment or calculation change, and no new dependency (report: [docs/UIUX-REPORT-0270.md](UIUX-REPORT-0270.md); follow-ups: [UIUX_FOLLOW_UP_ISSUES.md](../UIUX_FOLLOW_UP_ISSUES.md); screenshots: `evidence/uiux-0270/`). Light neutral palette with white cards and one teal-green accent (contrast measured from the tokens); labels in sentence case without letter-spacing, which also keeps Bangla shaping intact; an inline SVG icon set (decorative, always beside a label); status chips whose leading mark differs by shape as well as colour; a shared wordmark. Sidebar with icons and counts on their own line; tiles with icons on Today, Retailers, Who to contact, the retailer profile, Payments and Commitments; the landing page rebuilt from cards, step tiles and a capability-status list (every limitation kept; two duplicate calls to action removed); the follow-up brief as tiles with a four-step strip and segmented contact tabs; Payments sections as cards with chips; Commitments with a header, count tiles and its long explanation in a disclosure; the retailer page in one column with the bill status as a chip; the SR app's shop rows with icon, lateness and amount. Every handler, API call, form, input name, role and disabled rule is identical to v0.26.2 (inventory diff). Suite 1,340 tests (1,339 pass locally — the SheetJS pin cannot be fetched in the sandbox, as before); journeys 109/0; cash-review, interactions 20/20, hardening 40/40 and the new `scripts/uiux-check-0270.mjs` 26/26.

## v0.26.2 — Wording, grammar and version stamp (21 Dec)

Part-dispute wording now says plainly, in retailer English and Bangla and on shop/admin screens, that the whole bill is paused until a person decides (behaviour unchanged — the whole bill was already frozen); the credit-note search no longer implies a disputed bill should appear there. Grammar: disputed amounts are labelled "disputed when opened" beside "still owed now", "1 retailers" and "retailer(s)/bill link(s)" plurals fixed, duplicate-invoice error capitalised with a full stop. Settings footer shows the running version, read from `package.json`.

## v0.26.1 — Live E2E fixes (21 Dec)

Failed bKash re-checks stay failed instead of returning to "in progress" (stale pending expires after two hours, still re-checkable); shop visits recorded on a bill appear in Routes; Record cash from a shop preselects that shop's bill; disputed amounts stay frozen and credits cannot eat the disputed part before a decision; ageing labels, duplicate headings, contrast and wording lows fixed.

## v0.26.0 — Full audit, 13 defect fixes and redesign (20 Dec)

Branch `fix/audit-redesign-0260`, based on `main` at `d7fb7ae` (v0.25.8). **Merged to `main` via PR #53 (`eb504b5`) and live; CI green** (suite 1,322 tests — 1,321 pass in the local sandbox, where the SheetJS 0.20.3 pin cannot be fetched; nine browser journeys, 119 checks). Migrations `0038_contact_window_and_ai_errors` and `0039_phone_change_is_not_opt_out` are additive. Every defect below has a regression test (`tests/regressions-0260.test.ts`) and a browser check (`scripts/journeys-0260.mjs`, journey 9). QA report: [docs/QA-REPORT-0260.md](QA-REPORT-0260.md).

- **Post-merge blocker fix (live).** Migration 0039 as first merged could relabel a shop that had *really* opted out before a phone correction, turning the withdrawal into "no permission for the new number". The trigger and the relabel backfill now preserve a real retailer withdrawal: an opted-out retailer stays opted out when staff correct the number, and only a grant (or a non-retailer off state) becomes `contact-change`. Pinned by regression test 8b, "a real retailer opt-out survives a later phone correction".

- **1 · Groq 401.** Groq failures are now classified as authentication (401/403), rate limit, provider error, timeout, network or bad response (`lib/groq.ts`). An invalid key shows the exact fix: add a fresh `GROQ_API_KEY` in Render → your service → Environment, then redeploy or restart. The key is never shown or logged, and a failure is never reported as success. Retry works once the key is fixed.
- **2 · Opt-out enforced.** A retailer who asked not to be contacted is flagged on Retailers, the retailer page and Who to contact. Follow up, Record a visit and the bill link are disabled with the reason. The server refuses bill links (409), SR visits (403) and staff-started calls, visits and in-person contact (403). A conversation the retailer starts can still be recorded.
- **3 · Dispute review and confirm.** Nothing is pre-chosen. The retailer picks the problem, says whole bill or part (and types the part, which must not exceed what is still owed), explains in their own words, checks a summary and presses Confirm. The server refuses requests without `confirmed: true`, a chosen category, an explanation and whole/part. Repeats do not open a second dispute.
- **4 · Agreement receipts kept.** The retailer page labels a dispute resolution as "Dispute decision", never "Agreed". The agreement line keeps its original amount and date. The receipt check shows the original terms as unchanged and any later event (for example "under review after a dispute decision") separately.
- **5 · Pending bKash visible.** The retailer page lists bKash attempts as pending, failed, abandoned, stale (still marked pending on an already-settled bill) or confirmed. Pending attempts are never counted. A bill with a payment in flight moves to "Waiting" in Who to contact, and its next step no longer says "nothing pending".
- **6 · One contact window.** `lib/contact-window.ts` resolves the window: the workspace setting (new **Settings → Contact rules**, owner only, changes logged), else `CALL_HOURS_*`, else 09:00–20:00. It applies to every contact channel, including bill links, which were previously exempt. Buttons, notices and server checks all read it.
- **7 · Allocations.** Payments on the evidence timeline are numbered per invoice ("Payment 1 of 2") instead of by global ids that looked like skipped entries. A legacy entry larger than its invoice (৳9,999 on ৳300) is flagged as needing review, never shown as allocated, and cannot be offered for a confirmation that must fail. Confirmed cash not on any bill is shown on the retailer page and the evidence page. Records are not rewritten.
- **8 · Invalid phones.** "abc" and other non-mobile numbers are flagged with a correction path. Recorded calls against them are refused (409). A corrected number restores the call action, subject to permission, opt-out and contact hours.
- **9 · Copy bill link.** The panel names the shop on success and shows the exact link. On failure it says "Not copied" and leaves the link in a box to copy by hand; it never claims success.
- **10 · Close-out periods.** Reversed, same-day and future periods are refused, with no summary and no download. The API refuses the same periods (400).
- **11 · bKash wording.** The retailer pay text and the bKash return pages separate "started" from "confirmed". Sandbox pages say no real money moved.
- **12 · Queue order.** Who to contact shows three groups (follow up now, waiting, do not ask). Within each: oldest due date first, then larger amount, then retailers who kept every earlier commitment, then name and number. The sentence on the page is the comparator (`lib/worklist.ts`). Ranks are computed before search.
- **13 · One AI status.** Settings and Practice read the same `aiAssistanceStatus()`, with states not configured, configured but untested, active, needs attention and authentication failed. Practice is labelled "browser only, not a phone call".
- **Found during the audit:**
  - Correcting a phone number used to mark the retailer as having asked not to be contacted, blocking visits and links. The trigger now records "no permission for the new number" (migration 0039 relabels affected rows, with audit).
  - The retailer page said "Overdue with nothing pending — follow up" while a bKash payment was in progress.
  - The follow-up page offered "Shop visit — record it" for an opted-out retailer.
  - A visit could be recorded outside contact hours from the follow-up page.
  - Today listed opted-out retailers among those to contact.
- **Redesign.** A shared kit (`app/dashboard/kit.tsx`): page header, stat tiles, cards, status chips, notices, and buttons that are disabled with a reason.
  - Today: four figures plus cards.
  - Retailers: four figures, filter chips with counts, contact flags and next date.
  - Retailer page: status chips, one notice per restriction, four money tiles, and cards for invoices, payments (bKash / unallocated / recorded), agreements, disputes and activity.
  - Who to contact: grouped worklist.
  - Settings: business, contact rules, AI, payments, setup and system cards.
  - Payments: four summary tiles.
  - Getting started: compact progress.
- **Tests.**
  - 14 new regression tests.
  - Pins updated where wording or layout changed; each update is commented with its intent.
  - Time-dependent route tests now open the server window explicitly.
  - CI gains a `journeys` job.

## v0.25.8 — major/minor live-E2E fixes (20 Dec)

bKash trxID never overwritten (mismatch refused), dispute amount frozen at opening, complete shop record (migration 0037), Groq status finalized-only, Practice eligible-first, UI minors. Full detail in [../CHANGELOG.md](../CHANGELOG.md).

## v0.25.7 — seven medium live-E2E fixes (20 Dec)

Retailer English errors, dispute credit auto-pending, human-review resolve, Practice consent, Groq retry test, bKash recheck.

## v0.25.6 — third live E2E defect fixes (20 Dec)

Practice stop/thamun, retailer error wording, stale-UI refresh, bKash reconciliation counts, most-overdue queue, dispute remaining, invalid-link 404.

## v0.25.5 — second live E2E defect fixes (20 Dec)

bKash failure clears the retry lock, collectible excludes human review, honest badges, Practice transcript, dispute/ROI/credit-note fixes.

## v0.25.4 — live E2E defect fixes (20 Dec)

Money UI refresh after confirm/re-check, held bills rank last, add-shop phone validation, longer bKash auto-settle retry, consent source labels, UI minors.

## v0.25.3 — bKash settlement race/recovery, sample wording (20 Dec)

A completed bKash payment is never failed on a not-yet-visible answer; unknown answers retry, then park in `pending_verification` for the owner re-check, which settles exactly once. Visible "demo" wording became "sample" (migration 0036 renames only the exact seeded sample workspaces).

## v0.25.2 — bKash Pay retry returns the open checkout (20 Dec)

An identical Pay retry returns the same hosted checkout (migration 0035 stores its URL) instead of refusing on its own reservation; balance refusals translate as balance refusals.

## v0.25.1 — bKash sandbox checkout in the demo workspace (20 Dec)

Migration `0034_demo_workspace_bkash` is additive: `distributors.is_demo` marks the seeded demo workspaces, so sandbox bKash checkout can create, settle and count there on the operational live database. Operational workspaces refuse sandbox payments with a clear reason; live payments never run in the demo workspace. Regression tests `tests/bkash-demo-workspace-0251.test.ts` (6).


The full history is in [../CHANGELOG.md](../CHANGELOG.md). Latest releases:

## v0.25.0 — Second overhaul: simplification and workflow reliability (19 Dec)

**Branch `overhaul/second-overhaul`, based on `main` at `a9267c3` (v0.24.0).** Migration `0033_follow_up_initiator_shop_changes` is additive. Audit: [docs/SIMPLIFICATION-AUDIT.md](SIMPLIFICATION-AUDIT.md).

- **Navigation.** 16 sidebar items became six destinations: Today, Retailers, Follow-up, Agreements, Money, Settings.
  - Related pages sit under each destination as tabs.
  - Each role sees only what it can use: staff 4, accountant 5, owner 6.
  - Old URLs redirect.
- **Today** replaces the Overview. It shows two things:
  - a money position in which every figure has a one-line definition and a link;
  - what needs a person today.
  
  The chart and repeated statistic cards are gone. A single definition (`lib/money.ts`) is shared with Retailers and the profile.
- **Retailers** replaces the Ledger: one table, with server search by name, phone or invoice. The **retailer profile** is the hub: actions, next step, invoices, agreements, disputes, payments, history and contact editing.
- **One follow-up workflow.** The queue went from 29,000 px to about 4,500 px at 260 cases, with one status and one action per row.
  - Each bill has a follow-up page: a brief, then each blocked reason named separately (no usable number, no permission, permission withdrawn, disputed, on hold, waiting for verification, contact policy, workspace restricted).
  - **Call retailer** (`tel:`) opens your own dialler. A short Bangla/English guide follows, then eight outcomes.
  - Shop visit and "They contacted us" are separate tabs.
- **Server-side contact rules.** These are now enforced on the server:
  - A call we start needs the retailer's permission.
  - A retailer who asked not to be contacted is not contacted, unless they start the conversation.
  - "Stop" is recorded as the retailer's own withdrawal.
- **In-person retailer answer (staff-attested).** The staff member hands over the device; terms are shown in Bangla and the amount must be typed to confirm or decline. This goes through the same decision function as their link, but DueMate cannot verify who typed — it is recorded under the staff member's name and is weaker evidence than the retailer's own link. The AI read-back was removed.
- **Practice.** The AI browser conversation and sample script moved to Follow-up → Practice (demo). On real data it can no longer create a commitment.
- **Payments page** reordered: verify first, then record against a bill, then cash with no bill. The self-linking card was removed.
- **Commitments page:**
  - proposals waiting, confirmed, missed, what we promised, deliveries, instalment plans, receipt history;
  - the staff proposal panel was removed (proposals come from a recorded conversation).
- **Retailer page.** Total owed comes first, then up to four labelled choices per bill. Four bills at 360 px went from 5,618 px to 2,849 px. The false "automated assistant calls you" wording was replaced with "DueMate never calls you".
- **Onboarding** has four steps: business details, retailers and invoices, team (optional), first contact. Team management moved into Settings.
- **Configuration.**
  - `.env.example` is split into required / optional / demo-only / advanced.
  - `npm run doctor` never prints values.
  - Settings shows each integration as not configured, configured but untested, sandbox, active (only with evidence), disabled, or needs attention.
- **Fixes found along the way:**
  - cash recorded against a bill was missing from the retailer profile's payments list;
  - an empty owner's name blocked saving business details;
  - the queue's collection-policy verdict was restored on the new pages.
- **CI.** Runs on every push. Migrations are checked twice on fresh PG16. A new job runs the 8 browser journeys (`scripts/journeys-0250.mjs`) against a built server.
- **Docs.** README rewritten. New CONFIGURATION, CALLING-AND-CONFIRMATION and SIMPLIFICATION-AUDIT. 16 outdated documents were archived to `docs/archive/`.
- **Removed UI:** PriorityQueue, ConversationReview, AutoCallLive, PhoneCallButton, LedgerCards, ContactCorrection and CopyHashButton. No table, record, audit rule or API route was removed.

## v0.24.0 — Complete product overhaul (19 Dec)

**Merged to `main` via PR #42 (`a9267c3`, with maintainer fix commits). On 19 December 2026 the public demo reported version 0.24.0 at `/api/health/ready`.** Migration `0032_commitments_disputes_contact` is additive.

- **Commitment lifecycle.**
  - The stages are discussion → proposal → retailer confirmation → confirmed → due → kept or missed.
  - Staff (dashboard, Call Companion, instalment plans) now record *proposals*. Every Promise Lock rule is checked first, but nothing is locked.
  - A commitment needs the retailer's answer: on their link, or staff-attested in person with the retailer present. A database guard refuses any other source.
  - Staff may withdraw a proposal; there is no staff confirm action and trying returns 403. (The in-person answer above is staff-attested, not proof of who typed.)
  - New terms supersede the old proposal. Stale proposals expire.
- **Two-way commitments.** The distributor's own commitments (corrected invoice, credit note, replacement, collect returns, call-back, visit, statement) have an owner, a due date, a status and a reason to cancel or reschedule. They have an append-only history and are shown to the retailer.
- **Call Companion** replaces the conversation brief.
  - The flow is how → who → willing → disclose → outcome.
  - "On my phone" opens the user's own dialler (`tel:` +880). DueMate places no calls.
  - In-person and visit modes work without a phone number.
  - No account detail is shown or recorded before identity is verified. This is enforced in the UI, the server and a DB constraint.
  - There are 13 structured outcomes, including proposed, accepted, payment reported, contact preference changed and declined.
  - Pre-v0.24 "proposal" entries are labelled "Terms discussed … not a proposal".
- **Disputes as cases.**
  - References (DSP-000123); dispute types; full or partial amount, reported correctly in ageing and export.
  - Evidence from staff and retailer: notes and PNG/JPEG photos up to 2 MB.
  - An assigned reviewer. Decisions are made only by the owner or an accountant; if a reviewer is assigned, by that reviewer or the owner.
  - The outcome (upheld / partly upheld / not upheld / withdrawn) comes with a reason the retailer sees and can link a credit note.
  - Permanent event history. A reopened dispute links to the earlier case. Past decisions are listed on the page.
  - The disputes page is paged, and its policy panel is bounded.
- **Retailer profile** (`/dashboard/shops/:id`).
  - Contact status and preference.
  - Money split by certainty: verified, pending, credited, disputed, overdue, agreed.
  - Invoices, next steps, our commitments, and a timeline of every record on both sides.
- **Retailer page.** Bangla-first sections for answering proposals, for what the distributor has committed, and for the retailer's disputes, with decision, reason and an evidence form. Only retailer-safe fields are sent to the browser.
- **Engineering.**
  - ESLint 9 with `npm run lint`: 0 errors. It found a real NaN retry delay in speech synthesis, now fixed.
  - CI runs on pull requests to `main` and on pushes to `main`: lint, typecheck, migrations applied twice to a fresh DB, tests and build.
  - Migration inventory documented and tested ([DATABASE.md](DATABASE.md)).
  - Speech audio ids are HMAC-keyed with a private cache.
  - Interleaved before/after performance measurement (`scripts/perf-compare.mjs`).
  - 7 scripted browser journeys (`scripts/journeys-0240.mjs`).
- **Docs.** `docs/` now has PRODUCT-OVERVIEW, USER-GUIDE, ARCHITECTURE, DATABASE, API, SECURITY, TESTING, DEPLOYMENT, BUSINESS-MODEL, RESEARCH-AND-VALIDATION, CHANGELOG and KNOWN-LIMITATIONS.

