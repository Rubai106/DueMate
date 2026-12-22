# Final product audit — v0.27.2 to v0.28.0

22 December 2026. All pictures show synthetic data on a disposable local database. No live screen that needs a sign-in is included.

## What was checked

- **45 page states** (public, owner, accountant, staff, SR, platform admin, retailer in Bangla and English, invite, forced password change) at **six widths**: 1920, 1440, 1280, 820, 390 and 360 pixels. 270 captures: no sideways scrolling, no page errors, no failed requests ([report-after.json](report-after.json), [report-before.json](report-before.json)).
- Each picture below shows v0.27.2 on the left and v0.28.0 on the right. Two states have no "before": the open invitation and the forced password change.
- The same script can be run again: `scripts/capture-audit-0280.mjs`.

These checks measure layout. They do not replace a review by real distributors and retailers, which has not happened, and the Bangla wording has not been reviewed by a professional.

## Screen problems found and corrected

| Where | Severity | Problem in v0.27.2 | Correction |
|---|---|---|---|
| Every date field | high | Plain text boxes; no calendar | One date field everywhere: type a date or pick it from a calendar (mouse, touch or keyboard, Bangla on the retailer page). Values are still sent as `YYYY-MM-DD` |
| Close-out | high | The period had to be typed | Two calendar fields with quick ranges (last 7 days, last 30 days, this month, last month) |
| Phone menu | high | Agreements, Money and Settings were off the edge | All six are visible |
| Phone header | medium | Banner, name and counters filled a third of the screen | Shorter; the banner still says the data is not real money |
| Payments | high | About 7,000 words, most of them inside bill pickers | Work first, search instead of long lists |
| Disputes | high | Every open case expanded on one page | A list; one case opens at a time |
| Practice | medium | About 3,700 words | About 530 |
| Settings | high | Mixed settings, status and help | Labelled rows for what the owner decides; status kept apart |
| Contact hours | medium | Showed 06:00 and 18:00 as saved when nothing was set | Shows "Choose" until a value is saved |
| Sign-in | medium | A "You are signed in" page before every visit | Opens the dashboard directly |
| Landing, docs, legal | medium | Large empty margins | Full use of the page width, readable line length |
| SR phone app | medium | 7,200 pixels long on a phone | 2,900; one shop opens at a time |
| Platform console | medium | Page error in the browser: dates depended on the device's time zone | Dates always use Dhaka time |
| Kept commitments | medium | "Kept" was offered when the server would refuse it | Disabled, and says how much verified money is missing |

## Records, money and security problems found and corrected

Each one was reproduced before it was fixed, and has a regression test in `tests/promise-money-0280.test.ts`, `tests/operations-0280.test.ts` or `tests/security-0280.test.ts` (T1 is a test-setup fault). 51 entries; some describe the same fault found from two directions.

| ID | Severity | What was wrong | What changed |
|---|---|---|---|
| FIN-1 | critical | One cash receipt can be allocated twice after a split line is reversed and re-applied in owner review | The review knows a line came from a cash receipt: it links the new entry to the receipt and refuses more than the receipt has left. |
| F1 | critical | One staff toggle overwrites a retailer's own opt-out and reopens links and visits | Same fix as AUTH-1. |
| FIN-2 | high | Closing a human-help case leaves the bill in RETAILER_HOLD, and payments on it are refused | Closing the case releases the bill (or moves it to payment review). Bills already stuck are listed on Disputes with **Release hold**. |
| FIN-3 | high | Deciding a dispute after the commitment date has passed parks the bill in DELIVERY_REVIEW, and cash is refused | The bill reopens after the decision; only a real delivery case holds it. Bills already stuck can be released the same way. |
| FIN-4 | high | The same money marks two promises KEPT | One rule, `lib/promise-coverage.ts`: each verified taka backs one promise. |
| FIN-5 | high | A fully paid new commitment is not kept, and later turns BROKEN, because an older expired one blocks the loop | An uncovered older promise no longer stops the newer one from being kept. |
| AUTH-1 | high | Any staff member can cancel a retailer's own opt-out with one switch tap (or an 'attested' grant) | Staff cannot lift a retailer's own opt-out. Only the retailer can, or the owner recording what the retailer said. |
| AUTH-2 | high | Login lockout is bypassed by sending guesses in parallel | Each attempt is reserved before the password is checked, so parallel guesses count. |
| F2 | high | Resolving a human-help request leaves the bill stuck in RETAILER_HOLD while saying it is no longer paused | Same fix as FIN-2. |
| F3 | high | Deciding a dispute after the promise date strands the bill in DELIVERY_REVIEW | Same fix as FIN-3. |
| F6 | high | The same verified payment keeps two promises on one bill | Same fix as FIN-4. |
| F8 | high | Any staff user can mark an unpaid promise KEPT and issue a valid receipt | "Kept" needs verified money behind the promise; the button says how much is missing. |
| F9 | high | A late delivery cannot be recorded once the expiry sweep has marked the promise broken | A late delivery can be recorded after the date passed; the date moves and the promise returns if the new date is ahead. |
| FIN-6 | medium | Owner reconciliation 'apply' and 'close with note' can both succeed on the same bKash money | Apply and close-with-note lock the same attempt; only one can succeed. |
| FIN-7 | medium | Close-out expected closing is overstated by rejected and reversed cash when the end date has no snapshot | Rejected and reversed cash no longer enters the expected closing figure. |
| FIN-8 | medium | Reversed cash cannot be moved to the correct bill and disappears from unallocated cash | The review asks what happened to an unused amount. Kept cash returns to unallocated cash with its original date. |
| FIN-9 | medium | Settling a bill by credit note marks an expired promise KEPT and issues a 'settled by verified payment' receipt | A credit note settles the bill but keeps no promise and issues no kept receipt. |
| FIN-10 | medium | Cash reported without a bill is missing from Today and the owner's action list | Cash reported without a bill counts on Today and in the owner's list. |
| FIN-11 | medium | Owner-reviewed allocations lose the original payment date and use the UTC date | The original payment date is carried over; the database default is the Dhaka date. |
| FIN-12 | medium | A promise stays KEPT with an un-amended receipt after the payment behind it is reversed | Reversing the money re-checks the promise; the receipt then reads as changed, with the original facts kept. |
| AUTH-3 | medium | Adding a shop reveals whether another distributor has that retailer, and the warning text is false | The answer no longer reveals another distributor's retailers. |
| AUTH-4 | medium | Platform-wide admin endpoints are open to every self-registered workspace owner | Preflight and retention are for the platform admin only. |
| AUTH-5 | medium | Attested-consent evidence is required and then thrown away | What the retailer said is stored on the consent event (migration 0042). |
| AUTH-6 | medium | A recorded delivery photo can be silently replaced by any staff member, even after the promise is closed | A photo already on record cannot be replaced. |
| AUTH-7 | medium | Staff account created with an 880... mobile as username can never sign in | Numbers are stored in the form sign-in uses. |
| OPS-1 | medium | FOR UPDATE on shops deadlocks with foreign-key inserts: a credit note or cash allocation racing a retailer promise on the same bill returns HTTP 500 | Locks no longer conflict with foreign-key inserts, so the race answers normally. |
| OPS-2 | medium | bKash reconciliation: Apply and Resolve-with-note can both succeed, so money recorded as refunded is also counted as paid and settles the bill | Same fix as FIN-6. |
| OPS-3 | medium | payments.paid_at uses the UTC CURRENT_DATE default in two owner-review inserts, so money reviewed between 00:00 and 06:00 Dhaka is dated yesterday | Same fix as FIN-11. |
| OPS-4 | medium | Startup maintenance never runs in the real app, so sample accounts with published passwords stay active on an upgraded database | Startup switches off sample accounts with published passwords on a real deployment. |
| OPS-5 | medium | npm run doctor reports 'all migrations applied' and 'Result: ready' (exit 0) on an empty, never-migrated database | Doctor reports a never-migrated database as not ready. |
| F7 | medium | Cash handed over before a promise was made keeps that later promise when verified afterwards | Money paid before a promise was made does not keep it. |
| F11 | medium | Reversing the payment leaves the promise KEPT with a receipt that verifies as kept | Same fix as FIN-12. |
| F13 | medium | Shop switched off by staff: screens say visit or send a link, but the server refuses both as an explicit no-contact instruction | Screens and server now give the same reason and the same next step. |
| F10 | medium | The missed-commitments action disappears from Today once the promises are actually marked missed | Missed commitments stay on Today after they are marked missed. |
| F14 | medium | A dropped connection leaves login, SR and retailer buttons stuck in their busy state with no error | Every form recovers and says the server could not be reached; an SR's unanswered cash entry keeps its key across a reload. |
| F4 | medium | A contact note of 201-300 characters returns an unhandled 500 | The database limit is 300 characters, like the form. |
| F5 | medium | A staff account created with an 8801... mobile number can never sign in | Same fix as AUTH-7. |
| FIN-13 | low | A BROKEN promise can receive a KEPT receipt when marked broken while cash is being confirmed | Closing and paying take the same lock, so one outcome wins. |
| FIN-14 | low | Double-clicking 'create credit note' can return a server error for a note that was saved | The repeat returns the note already saved. |
| AUTH-8 | low | GET /api/snapshots gives general staff the office totals that ageing and close-out refuse them | Snapshots are for owner and accountant. |
| AUTH-9 | low | Suspending a workspace leaves retailer links and sessions intact, so they work again after unsuspend | Suspension ends retailer links and sessions. |
| AUTH-10 | low | The public receipt-check rate limit is avoided by sending a made-up X-Forwarded-For | The limit uses the trusted proxy address. |
| AUTH-11 | low | GET /api/disputes/<non-numeric> returns some other dispute instead of 404 | A non-numeric id answers 404. |
| OPS-6 | low | The paged invoice list computes the balance view for the whole workspace before returning one page | Balances are computed for the requested page only. |
| OPS-7 | low | pilot-kpis.mjs buckets timestamps by the database server's timezone, not Asia/Dhaka | KPI days are Dhaka days. |
| F15 | low | The hint for unblocking calls links to a section that does not exist | The hint links to the page that exists. |
| F12 | low | Rescheduling our own commitment to an impossible date returns 500 | An impossible date is refused with a reason. |
| F16 | low | Events between midnight and 06:00 Bangladesh time are shown with the previous day's date | All dates on screens are Dhaka dates. |
| F17 | low | SR visit accepts a proposed date in the past and an amount far above the bill | Past dates and amounts above the bill are refused. |
| F18 | low | Double-tapping can create duplicate SR visits and use up two of the retailer's weekly bill links | Visits carry a request key; repeats return the first record. |
| T1 | low | text-fallback-0130 fails here because of the test environment, not the product | Tests no longer read provider keys from the machine. |

### Found by the review before the merge

A second, independent pass over the finished change tried to break it, and then tried to disprove its own findings. Ten were confirmed and corrected; each fix except UPG-1 and the SR screen has an automated test.

| ID | Severity | What was wrong | What changed |
|---|---|---|---|
| MP-1 | medium | Closing a human-help case dropped a promise that was already part-paid | What is paid counts, so the promise stands |
| MP-2 | medium | A bill paid in full could leave its promise missed when part was a credit note or earlier cash | Once a bill is fully paid, a promise needs only what was still payable |
| MP-3 | medium | Two confirmations at the same moment could give a promise a kept time before its money | The time is taken after the wait |
| MP-4 | low | A promise that lost its money to a reversal could not be kept again on time | Real money keeps it again |
| MP-5 | low | Cash moved to another bill after a reversal could count twice in a past close-out without snapshots | It counts when it was put on the bill |
| CONSENT-1 | medium | An opt-out that staff had switched on before v0.28.0 stayed ignored after the upgrade | The retailer's own last word decides |
| CONSENT-2 | low | The in-person answer used an older opt-out check | The same rule as everywhere else |
| UPG-1 | low | The upgrade could collide with a request on the old version and stop the start | Short waits and automatic retry; checked by hand against four traffic patterns |
| CI-1 | low | The ledger check in CI could not fail | `--strict` fails on a finding |
| SCREENS-1 | medium | After a lost reply, an SR's second real collection of the same amount could be dropped with a success message | The app says it was already recorded and to enter a second collection again |

A second, narrower review of those ten corrections found six more problems, all corrected with automated tests.

| ID | Severity | What was wrong | What changed |
|---|---|---|---|
| RV2-1 | medium | A wrong entry reversed earlier could make a kept promise read as "marked by staff" and stay kept after its real money was reversed | The check looks at the money on the bill when the promise was kept |
| RV2-2 | medium | A credit note could cost an on-time retailer the kept promise, though a late one got it | What is paid counts, and paying the bill in full still keeps the promise |
| RV2-3 | low | Closing a human-help case could do the same when earlier cash was on the bill | Same rule |
| RV2-4 | low | A promise kept again after a reversal showed the date of the reversed payment | The receipt shows the later date and says the first payment was reversed |
| OPS-A | low | The ledger listing flagged a correct kept promise on a credited bill | It uses the app's own rule |
| OPS-B | low | A restored opt-out showed the day staff switched calls on | It shows the day the retailer refused |

A last check of those six found three more, all corrected with automated tests.

| ID | Severity | What was wrong | What changed |
|---|---|---|---|
| RV3-1 | medium | An older set-aside or expired promise could take the money of the promise that replaced it | The newest agreement comes first |
| RV3-2 | low | A kept promise with no kept time on record (sample data only) stayed kept after its money was reversed | Its money is checked like any other |
| RV3-3 | low | The ledger listing stopped on a database not yet upgraded | It lists every candidate there |

The final browser run also traced a React error (#418) to the home page: on an uneven connection it could be rebuilt while loading. It is now sent as one component, and `uiux-check-0280.mjs` checks that.

Fixes do not rewrite old records. `node scripts/ledger-review.mjs` lists, read-only, any existing rows an older version may have affected, for the owner to decide.

## Page by page

"Used width" is the share of the main area that the content fills. Word counts include text inside menus.

| Page state | Words 1440 before → after | Height 390 before → after | Used width 1440 before → after |
|---|---|---|---|
| [accountant-today](accountant-today-1440.jpg) · [phone](accountant-today-390.jpg) | 258 → 278 | 2307 px → 2307 px | 100% → 100% |
| [add-records](add-records-1440.jpg) · [phone](add-records-390.jpg) | 678 → 629 | 2062 px → 1747 px | 100% → 100% |
| [ageing](ageing-1440.jpg) · [phone](ageing-390.jpg) | 1173 → 1208 | 12691 px → 7018 px | 100% → 100% |
| [close-out](close-out-1440.jpg) · [phone](close-out-390.jpg) | 327 → 374 | 2286 px → 2473 px | 100% → 100% |
| [close-out-error](close-out-error-1440.jpg) · [phone](close-out-error-390.jpg) | 87 → 116 | 895 px → 988 px | 100% → 100% |
| [commitments](commitments-1440.jpg) · [phone](commitments-390.jpg) | 790 → 640 | 4280 px → 3620 px | 100% → 100% |
| [credit-notes](credit-notes-1440.jpg) · [phone](credit-notes-390.jpg) | 257 → 197 | 2123 px → 1432 px | 100% → 100% |
| [disputes](disputes-1440.jpg) · [phone](disputes-390.jpg) | 889 → 243 | 6494 px → 1808 px | 100% → 100% |
| [docs](docs-1440.jpg) · [phone](docs-390.jpg) | 2499 → 1964 | 14827 px → 11614 px | 97% → 100% |
| [evidence](evidence-1440.jpg) · [phone](evidence-390.jpg) | 245 → 191 | 1737 px → 1562 px | 100% → 100% |
| [follow-up](follow-up-1440.jpg) · [phone](follow-up-390.jpg) | 254 → 221 | 1710 px → 1382 px | 100% → 100% |
| [impact](impact-1440.jpg) · [phone](impact-390.jpg) | 305 → 161 | 1777 px → 1534 px | 100% → 100% |
| [invite](invite-1440.jpg) · [phone](invite-390.jpg) | 19 → 77 | 800 px → 800 px | 82% → 82% |
| [invite-open](invite-open-1440.jpg) · [phone](invite-open-390.jpg) | — → 89 | — → 1061 px | — → 82% |
| [landing](landing-1440.jpg) · [phone](landing-390.jpg) | 700 → 753 | 6865 px → 6361 px | 81% → 100% |
| [login](login-1440.jpg) · [phone](login-390.jpg) | 16 → 67 | 800 px → 905 px | 82% → 82% |
| [not-found](not-found-1440.jpg) · [phone](not-found-390.jpg) | 86 → 47 | 800 px → 800 px | 91% → 93% |
| [partner](partner-1440.jpg) · [phone](partner-390.jpg) | 223 → 194 | 1515 px → 1267 px | 100% → 100% |
| [password-change](password-change-1440.jpg) · [phone](password-change-390.jpg) | — → 99 | — → 1074 px | — → 82% |
| [payments](payments-1440.jpg) · [phone](payments-390.jpg) | 7068 → 1058 | 13164 px → 3987 px | 100% → 100% |
| [plan](plan-1440.jpg) · [phone](plan-390.jpg) | 217 → 225 | 1751 px → 2259 px | 100% → 100% |
| [platform-admin](platform-admin-1440.jpg) · [phone](platform-admin-390.jpg) | 793 → 610 | 5292 px → 4513 px | 94% → 96% |
| [practice](practice-1440.jpg) · [phone](practice-390.jpg) | 3705 → 533 | 1855 px → 1607 px | 100% → 100% |
| [privacy](privacy-1440.jpg) · [phone](privacy-390.jpg) | 833 → 833 | 4472 px → 4361 px | 94% → 100% |
| [queue](queue-1440.jpg) · [phone](queue-390.jpg) | 1387 → 1442 | 10082 px → 6467 px | 100% → 100% |
| [receipt-check](receipt-check-1440.jpg) · [phone](receipt-check-390.jpg) | 79 → 65 | 800 px → 800 px | 93% → 94% |
| [register](register-1440.jpg) · [phone](register-390.jpg) | 75 → 116 | 933 px → 1318 px | 91% → 82% |
| [retailer-bn](retailer-bn-1440.jpg) · [phone](retailer-bn-390.jpg) | 358 → 288 | 2939 px → 2462 px | 94% → 96% |
| [retailer-en](retailer-en-1440.jpg) · [phone](retailer-en-390.jpg) | 370 → 296 | 2961 px → 2588 px | 94% → 96% |
| [retailer-link-bad](retailer-link-bad-1440.jpg) · [phone](retailer-link-bad-390.jpg) | 69 → 89 | 800 px → 800 px | 100% → 93% |
| [retailer-link-landing](retailer-link-landing-1440.jpg) · [phone](retailer-link-landing-390.jpg) | 73 → 87 | 800 px → 800 px | 97% → 93% |
| [retailer-signed-out](retailer-signed-out-1440.jpg) · [phone](retailer-signed-out-390.jpg) | 136 → 135 | 803 px → 800 px | 93% → 94% |
| [retailers](retailers-1440.jpg) · [phone](retailers-390.jpg) | 759 → 841 | 4721 px → 4233 px | 100% → 100% |
| [routes](routes-1440.jpg) · [phone](routes-390.jpg) | 336 → 366 | 2816 px → 2869 px | 100% → 100% |
| [sample-evidence](sample-evidence-1440.jpg) · [phone](sample-evidence-390.jpg) | 661 → 463 | 3852 px → 3521 px | 100% → 100% |
| [sample-payments](sample-payments-1440.jpg) · [phone](sample-payments-390.jpg) | 493 → 302 | 3684 px → 2199 px | 100% → 100% |
| [sample-shop](sample-shop-1440.jpg) · [phone](sample-shop-390.jpg) | 349 → 329 | 3335 px → 3070 px | 100% → 100% |
| [settings](settings-1440.jpg) · [phone](settings-390.jpg) | 355 → 375 | 2595 px → 2567 px | 100% → 100% |
| [shop](shop-1440.jpg) · [phone](shop-390.jpg) | 313 → 346 | 3177 px → 3179 px | 100% → 100% |
| [sr](sr-1440.jpg) · [phone](sr-390.jpg) | 585 → 511 | 7209 px → 2939 px | 96% → 96% |
| [staff-settings-refused](staff-settings-refused-1440.jpg) · [phone](staff-settings-refused-390.jpg) | 44 → 44 | 800 px → 800 px | 100% → 100% |
| [staff-today](staff-today-1440.jpg) · [phone](staff-today-390.jpg) | 235 → 255 | 2128 px → 2160 px | 100% → 100% |
| [team](team-1440.jpg) · [phone](team-390.jpg) | 313 → 275 | 2343 px → 2346 px | 100% → 100% |
| [terms](terms-1440.jpg) · [phone](terms-390.jpg) | 533 → 533 | 2879 px → 2879 px | 94% → 100% |
| [today](today-1440.jpg) · [phone](today-390.jpg) | 269 → 288 | 2324 px → 2364 px | 100% → 100% |
