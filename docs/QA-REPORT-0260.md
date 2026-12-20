# QA report — v0.26.0 (full audit, defect fixes and redesign)

- **Branch:** `fix/audit-redesign-0260`, from `main` at `d7fb7ae` (v0.25.8, migrations 0001–0037). Five commits.
- **Results:** the checks below are the local build-sandbox runs. The branch has since been **merged to `main` via PR #53 (`eb504b5`) and is live, with CI green**. A post-merge blocker fix is live on top: migration 0039 now preserves a real retailer withdrawal, so an opt-out survives a later phone correction (regression test 8b). The live site refuses automated fetches, so it was not checked from the sandbox.

## 1. The 13 reported defects

Each was reproduced locally first: either in the browser on the sample workspace with `scenario-0260.sql`, or by reading the code path when the provider was unreachable. Each now has a regression test (`tests/regressions-0260.test.ts`) and, where it has a screen, a browser check (`scripts/journeys-0260.mjs`, journey 9).

| # | Defect | Cause found | Fix | Tests |
|---|---|---|---|---|
| 1 | Groq Retry/Test returns 401 | Every non-OK answer became `groq chat 401` inside a generic "did not answer" message; nothing said the key was wrong or where to fix it | `GroqError` with a kind (auth, rate_limit, server, timeout, network, bad_response, not_configured). The exact Render instruction is shown for auth. The kind is stored (`provider_usage_events.error_kind`, migration 0038). The key is never echoed | Stub server returns 401/429/500: each is classified; route returns the Render text and no key; a valid stub flips the status to Active |
| 2 | Opt-out not enforced | The retailer page, the list and the queue never read the opt-out for their buttons. The queue ranked the opted-out retailer **first**. SR visits had no opt-out check | `lib/contact-status.ts` (one status). Buttons are disabled with the reason; flags on every list; queue "Do not ask" group. Server: links 409 (policy), SR visits 403, staff-started calls, visits and in-person 403 | Unit + journey 9 (page, list, queue, link API) |
| 3 | One-tap dispute with "Wrong charge" + full amount | Retailer form defaulted both and sent on one tap; the route defaulted the category to OTHER | No defaults. Choose the problem, whole or part (part ≤ remaining), explain, review summary, Confirm. Route requires `confirmed`, category, whole/part and explanation; ownership is checked first | Route refuses each incomplete body; valid one recorded once; repeat 409. Journey 4: an accidental tap opens nothing |
| 4 | Agreement receipt overwritten by dispute decision | The retailer bill card printed the dispute's resolution note as "Agreed: …". The receipt check said "Agreement changed" without the later event | Relabelled "Dispute decision: …". The agreement line keeps its amount and date. The receipt check shows the original terms as unchanged plus a separate "Later event". Stored records were never altered | Lock → dispute → resolve: the evidence row is identical byte for byte; receipt amount and date unchanged |
| 5 | Pending bKash invisible on the shop page | `shopRecords` never read `payment_attempts` | bKash attempts listed as pending, failed, abandoned, stale (pending on a settled bill) or confirmed, with "Started is not paid". Pending totals never counted. Queue puts the bill in "Waiting"; the next step no longer says "nothing pending" | Pending visible; stale after settlement without rewriting the attempt; owed unchanged. Journey 9 |
| 6 | Contact enabled at 20:50 | Three time rules: the policy engine exempted bill links when the workspace had no row; the call gate used CALL_HOURS; no page used the window for its buttons | `lib/contact-window.ts`, one window: workspace setting (new Settings card, owner, logged) → CALL_HOURS → 09:00–20:00. Applies to every channel including links; buttons, notices and server agree | Boundaries 08:59, 09:00, 18:59, 19:00, 20:50; link refused at 20:50 with no row; owner sets 09:00–19:00 and the engine follows; owner only; range checks. Journey 9 checks the live server against the clock |
| 7 | ৳9,999 allocated to ৳300; skipped sequence; unallocated cash missing | A pre-v0.23.8 pending entry larger than its bill was listed with no flag (and offered a confirm that can only fail). Timeline references were global payment ids. Unreferenced confirmed cash was not on the shop or invoice pages | Per-invoice numbering ("Payment 1 of 2"); "larger than the invoice, needs review" with anomalies listed; Payments disables confirm and explains reject. Unallocated cash shown on the shop page and next to the invoice evidence. No record rewritten | Evidence built with the 9,999/300 case; split allocation leaves the remainder visible; pending row carries the bill remainder. Journey 9 |
| 8 | Phone `abc` | Pages said "No usable phone" in places but still offered Follow up; recorded calls against it were accepted | Flagged "Invalid phone" with "Correct the number →". Recorded calls refused (409). A corrected number restores the call action | Unit + journey 9 (correct via the owner API) |
| 9 | Copy bill link gives no confirmation | Only the button text changed; a failure showed a raw message and no link | Success names the shop and shows the link and expiry. Failure says "Not copied" and leaves the link in a select-all box | Source pin + journey 9 (headless clipboard outcome recorded honestly) |
| 10 | Close-out accepts reversed dates | The page silently replaced the period with "last 30 days" and still showed a summary and downloads | An invalid period (reversed, same day, future end, bad format) is refused with no summary and no download. The API also refuses future ends | API 400s; the CSV filename equals the period. Journey 9 |
| 11 | bKash helper text inaccurate | Return pages said "Payment recorded" without sandbox context; pay text did not say that starting is not paying | Return pages lead with Bangla, mark sandbox ("no real money moved"), say "bKash confirmed …" only after confirmation, and "Started is not paid" while pending. Pay text updated in English and Bangla | Source pins |
| 12 | Queue order differs from its stated rule | The order put held bills last but treated "verify payment first", committed and opted-out bills as live, so an opted-out retailer ranked first. Ranks were page positions | `lib/worklist.ts`: three groups (now / waiting / do not ask). Inside each: due date, then amount, then kept-all, then name, then number. The sentence on the page is the comparator's constant. Ranks are computed before search | Pure ordering test with ties; journey 9 group order |
| 13 | Settings and Practice AI status disagree | Practice had no status; Settings derived it inline | `aiAssistanceStatus()` used by both; states include "Authentication failed" | Both read the same function and the same state is asserted. Journey 9 compares both pages |

## 2. Other defects found and fixed

1. **A corrected phone number marked the retailer as opted out.** The phone-change trigger kept the retailer channel when turning permission off, so every screen read it as "the retailer asked not to be contacted", blocking visits and links too. Migration 0039 changes the trigger to mark `contact-change` ("no permission for the new number yet"). It relabels rows the trigger had turned off, matched exactly on the trigger's own timestamp; each relabel is logged in `consent_events`.
2. **The retailer page said "Overdue with nothing pending — follow up" while a bKash payment was in progress.**
3. **The follow-up page offered "Shop visit — record it" for an opted-out retailer,** and allowed starting a visit record outside contact hours. The server already refused it, but the button did not say so.
4. **Today listed opted-out retailers among "retailers to contact".**
5. **The retailer dispute route validated fields before ownership,** so another shop's invoice got a 400 instead of 404.
6. **Opt-out and dispute notices on the follow-up page were shown in the same yellow as advisory notes.** They are now red "stop" notices.

## 3. Redesign (text reduced, figures first)

A small kit, `app/dashboard/kit.tsx`, gives one look across pages:
- page header;
- stat tiles (value first, one-line hint, optional link);
- cards with a status chip;
- status chips (ok / warn / stop / info / muted);
- one-line notices;
- buttons that are disabled with a reason.

| Page | Before | After |
|---|---|---|
| Today | Seven-row money list with a definition under each line, plus a long checklist | Four tiles (outstanding, overdue, verified this month, commitments due); cards for needs action, retailers to contact, commitments this week and money position; a compact progress bar for setup |
| Retailers | Search plus a table with text statuses | Four tiles (owed, overdue, do not contact, phone to fix); filter chips with counts; status chips; next date; contact flags |
| Retailer page | Long single column of sections and sentences | Status chips and one notice per restriction; four money tiles (owed, overdue, pending — not counted, unallocated cash); cards for invoices, payments (bKash / unallocated / recorded), agreements, disputes and activity; contact and bill-link cards |
| Who to contact | One list with a long rule paragraph | Rule in one line; four tiles; grouped worklist with one chip and one button per row; restrictions explained once |
| Settings | Form, step list and a wide integrations table | Cards: business details, contact rules (editable), AI assistance (status + test), payments (bKash), setup, system |
| Payments | Long blocks | Four tiles (cash to verify, bKash in progress, unallocated cash, verified this month) linking to the blocks |
| Evidence | Summary then timeline | Adds a red "needs review" box when records do not add up, plus unallocated cash beside the invoice |

## 4. Files changed

- **New:**
  - `lib/contact-window.ts`, `lib/contact-status.ts`, `lib/worklist.ts`
  - `app/dashboard/kit.tsx`, `app/dashboard/settings/ContactRulesForm.tsx`
  - `app/api/workspace/contact-rules/route.ts`
  - migrations `0038`, `0039`
  - `tests/regressions-0260.test.ts`, `scripts/journeys-0260.mjs`
- **Changed:**
  - **Server and libraries:** `lib/groq.ts`, `lib/integrations.ts`, `lib/workspace.ts`, `lib/call.ts`, `lib/intelligence(-db).ts`, `lib/follow-up(-case).ts`, `lib/consent.ts`, `lib/shop-profile.ts`, `lib/evidence(-db).ts`, `lib/db.ts`, `lib/retailer-i18n.ts`
  - **API routes:** groq-test, asr, retailer dispute, SR visits, close-out, bKash callback
  - **Pages:** Today, Retailers, retailer page, queue, follow-up, settings, practice, settlement, evidence, close-out, receipt check, retailer bill page
  - **Components:** `RetailerLinkPanel`, `SettlementBlocks`, `FollowUpWorkflow`, `PolicyPanel`, `OnboardingChecklist`
  - **Other:** CI workflow, docs

## 5. Results

| Check | Passed | Failed | Blocked / not run |
|---|---|---|---|
| Full suite (1,322) | 1,321 | 1: SheetJS pin, environmental, also fails on `main` | — |
| Regression tests (14) | 14 | 0 | — |
| Typecheck | clean | — | — |
| ESLint | 0 errors | — | 428 warnings, same as `main` |
| Build | ok | — | — |
| Journeys 1–9 (119 checks) | 119 | 0 | — |
| cash-review | pass | — | — |
| browser-check-interactions | 20/20 | — | — |
| Visual QA, 3 widths | no overflow | — | — |
| Real Groq key test | — | — | Blocked: no network route to api.groq.com (stub server used) |
| bKash (sandbox or live) | — | — | Not run: no provider calls made |
| GitHub push / PR / CI / merge | merged via PR #53 (`eb504b5`) | — | CI green on `main` |
| Deployed version and live checks | v0.26.0 live | — | Not checked from the build sandbox; the live site refuses automated fetches |
| Post-merge blocker fix | opt-out survives phone correction (test 8b) | — | Live; adds one regression test to the suite counts above |

## 6. Remaining limitations

See [KNOWN-LIMITATIONS.md](KNOWN-LIMITATIONS.md). New this release:
- The contact window is whole hours only, within the table's 06–12 / 18–23 limits.
- SR visit recording respects the window.
- A corrected phone number needs the retailer's permission again — but a real opt-out is preserved across the correction, never relabelled as "no permission yet".
- Legacy over-recorded cash is flagged for the owner to reject; it is not repaired automatically.
