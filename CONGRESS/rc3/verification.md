# DueMate — final verification report (working session, 12 December 2026)

This report covers one working session against `main`. It separates what was **verified**, what was **changed**, and what is **still open**. Nothing here was pushed, deployed or merged.

## A. Repository state

| Item | Value |
|---|---|
| Original branch / commit | `main` @ `3d44995903aafdc4c8580faa0ce5508a8428e243` ("Merge pull request #2 … rc.2"). Fresh clone, no local changes. |
| Remote CI | GitHub Actions run #76 (id 48861910659), push to `main` @ `3d44995`, 11 Dec 2026, **success**. Read from the public Actions page on 12 Dec 2026. |
| Working branch | `improve/duemate-final-2026-12-14` (local only) |
| Final commit | see `git log -1` on the working branch (one local commit; also shipped as `duemate-changes.patch`) |
| Remote modified? | **No.** Nothing was pushed or published, and no PR was opened. |
| Environment | Linux sandbox, Node 22.23.5, PostgreSQL 16 (local, disposable `duemate_test` / `duemate_demo`), Google Chrome headless. No production database or credentials were used. Secrets for the local demo were freshly generated. |

## B. Implemented improvements

**Financial correctness (P0)**
- `migrations/0010_historical_reconciliation.js` (new, additive). Rebuilds the `invoice_financial_state` view so that investigation and reconciliation are separate stages, and adds the append-only `historical_reconciliations` table. It also makes `historical_decisions` append-only.
- `lib/historical-review.ts` adds `reconcileHistory`, an owner-only decision with an explicit lock order (cases → invoice), tenant check, dispute and hold guard, idempotency, and an `invoice_events` audit entry with before and after state. `decideHistory` now settles an OPEN invoice when a substantiation brings its verified remainder to exactly zero.
- `app/api/payments/history/reconcile/route.ts` (admin and CSRF, same guards as the existing history route).
- `app/HistoryReconcile.tsx` and `app/dashboard/settlement/page.tsx`: an owner form that states the financial effect of each choice before confirmation, with readable decision labels. `app/dashboard/ledger/page.tsx` adds stage-aware guidance.

**Accessibility and localisation**
- `app/retailer/page.tsx`: `<main lang="bn|en">` follows the retailer's language cookie. The root `<html lang="en">` is unchanged, which avoids any hydration risk.
- `app/dashboard/ui.tsx`: every dashboard page now has exactly one `h1`. Previously four staff routes had none.
- `lib/retailer-i18n.ts` and `app/retailer/RetailerActions.tsx`: `retailerError()`. Raw English API errors no longer reach the Bangla page (six call sites).
- `scripts/rehearse-rc2.mjs`: the overflow check is now strict (`content > width`, recording `overflowPx`). It previously allowed 1 px.

**AI reliability**
- `scripts/evaluate-heldout.mjs` is a held-out evaluator. It refuses sets without provenance or an independence flag and reports per-class outcomes, including `unsafe_acceptance`, `incorrect_amount`, `incorrect_date` and `missed_proposal`. No held-out set exists yet; the team must commission one.

**Business readiness and documentation**
- `CONGRESS/rc3/economics-sources.csv` and `economics-calculator.md`. The Whisper price comes from Groq's own pricing page. The GPT-OSS token prices are **conflicting** in third-party sources (one reports an increase on 1 Dec 2026) and are marked as such. Hosting, support and onboarding costs are left blank as missing.
- `CONGRESS/rc2/market.md` addendum. KarbarX already advertises Bangla automated calls, keypress promise dates and a staff task centre for dues and promises, at ৳1,500 or ৳3,000 per month. TallyKhata is added. DueMate's novelty claims must be narrowed accordingly.
- `distributor-interview-template.md`, `pilot-metrics.md` and `bangla-review-checklist.md` are blank templates. No responses were invented.
- `README.md` heading corrected to rc.2. Post-merge addenda were added to `CONGRESS/rc2/README.md` and `CONGRESS/rc2/evidence/checks.json`; the original text is unchanged. `CHANGELOG.md` gained an Unreleased entry.

**Not changed:** Twilio and phone transport (frozen), the landing page, the deck and video, performance, and dependencies (none added).

## C. Financial defect resolution

- **Reproduced** on the untouched commit (`evidence/repro-before-fix.log`). Fixture: a pre-0004 settled invoice for ৳8,000 whose only payment was a ৳8,000 Stripe simulation. After the owner decided the case was `nonoperational`, the view showed `HISTORICAL_REVIEW`, `historical_hold=true`, a remainder of 8,000 and collectible 0. All four other decisions returned 409 "Reverse the previous decision…". The only exit was a reversal, which returns the case to pending. **The invoice was permanently trapped.**
- **Root cause.** `historical_hold` included `stored SETTLED AND allocated<face AND h.cases>0`. That term never becomes false once a case exists, and no transition reset it.
- **Invariant chosen.** A completed investigation does not decide whether money is owed, so neither outcome happens automatically. Any held invoice is either `investigating` (some case is pending or referred for correction) or `reconciliation` (all cases decided; the owner must choose one of two options):
  - **Reopen.** The invoice goes back to OPEN. The collectible amount is the verified remainder, `balance_version` bumps so the retailer must re-confirm or dispute, and the face value is unchanged.
  - **Write off.** The invoice is SETTLED and the remainder is recorded in `written_off`. It is never added to `allocated_total` or the paid total.

  A reconciliation is bound to the latest `historical_decisions.id` for the invoice. Any later case decision re-imposes the hold. "Insufficient evidence" also routes to reconciliation instead of holding the invoice for ever.
- **Evidence preserved.** Original payments, cases and decisions are never edited. Decisions and reconciliations reject UPDATE and DELETE at trigger level.
- **Regression tests.** `tests/historical-reconciliation-0210.test.ts`, 16 tests, passed in 3 consecutive runs plus the full suite. They map to prompt items 1–11, 14–16, 18, 20–24, and include concurrency on separate pooled connections (pool max 6).
- **Remaining risks**
  - Matrix items 12, 13, 17 and 19 rely on pre-existing tests (`rc2-upgrade.test.ts`) rather than new ones.
  - The retailer is not actively notified of a reopen. They see the new balance and must re-confirm, because the stale confirmation is invalidated.
  - Write-off has no second-person approval. Add one if the distributor's policy requires it.
  - The rollback note in `CONGRESS/rc2/deployment.md` needs a line for 0010. The migration's `down` deliberately throws.

## D. Automated verification

| Check | Result |
|---|---|
| Baseline at `3d44995` (this sandbox) | 802 tests: 800 pass, **2 fail** (preflight: api.groq.com unreachable from the sandbox), 0 skipped |
| Final, run 1 / run 2 | **822 tests: 820 pass, 2 fail** (the same two preflight tests, environmental), 0 skipped, 0 cancelled |
| New tests | 20 (16 historical matrix, 2 i18n errors, 2 evaluator) |
| `tsc --noEmit` | pass |
| `next build` | **pass with Google Fonts mocked** (`NEXT_FONT_GOOGLE_MOCKED_RESPONSES`). The sandbox cannot reach fonts.googleapis.com, so a real-network build is **unverified here**; run #76 covers it for the pre-change code. |
| Browser (Chrome headless, production build) | Owner decides the case → reconcile form shows its effect text → write-off recorded → form disappears. Staff POST returns 403. DB: SETTLED, collectible 0, allocated 0, written-off equals face, one audit event, original payment kept. (`evidence/browser-check.json`, `browser-db-state.txt`, `screens/`) |
| Concurrency | Conflicting simultaneous reconciliations: exactly one recorded. Simultaneous case decision and reconciliation: no deadlock, and the hold matches the latest-decision binding. |
| Accessibility | One `h1` on 5/5 staff routes (browser). Retailer `lang` is code-level only and was **not** browser-checked. No screen-reader, zoom or contrast audit was done. |
| Responsive | Staff routes at 320 px: scrollWidth 320 (no overflow) with **substitute fonts**, so the RC2 321 px reading could not be reproduced. Re-measure with real fonts using the now-strict script. Settlement at 360 px: no overflow. The full 9-width matrix was **not** rerun. |

## E. Performance and recovery

Not measured in this session. No load test, no restore rehearsal. RC2 figures stand as a small-fixture baseline only.

## F. Product evidence

`CONGRESS/rc3/evidence/`: `repro-before-fix.log`, `historical-matrix.log`, `test-baseline-3d44995.log`, `test-final-run1.log`, `test-final-run2.log`, `browser-check.json`, `browser-db-state.txt`, `screens/reconcile-form-1280.png`, `screens/settlement-after-reconcile-1280.png`, `screens/settlement-360.png`. Browser script: `scripts/browser-check-rc3.mjs`.

## G. Competition scorecard (internal working rubric — official Congress rubric not verified)

| Criterion | Prev | Now | Why |
|---|---:|---:|---|
| Innovation | 17 | **15** | KarbarX publicly offers Bangla automated calls, keypress promise dates and dues/promise task assignment. The remaining claim is the combination: retailer-typed terms with read-back and refusal, voluntary shared capacity, separate commitment and payment evidence, and auditable reversal and reconciliation. That combination is not yet shown side by side. |
| Technical execution | 16 | **17** | A real P0 trap was reproduced and fixed with additive, append-only design, concurrency tests and a browser pass. Deductions remain for the unverified real-network build, no container, and the uncovered OCR, contact, capacity and delivery browser journeys. |
| Business & global readiness | 8 | **9** | Attributable AI prices and a local competitor price anchor, plus templates. Still zero buyer conversations, prices or pilot data. |
| Real-world impact & ethical AI | 12 | **12** | Better Bangla error handling and evaluator infrastructure, but no held-out or real-speech results and no native review. |
| Scalability & NRB | 6 | **6** | Nothing measured; no NRB contribution recorded. |
| Presentation | 8 | **8** | Deck and video not updated this session. |
| **Total** | **67** | **67** | Engineering gains are offset by the honest innovation deduction. Reaching 85+ requires human evidence: buyer interviews with price responses, a pilot, a native-speaker review, a held-out evaluation set, and a timed pitch. |

## H. Outstanding work

- **Critical blockers:** none known in the financial core after this fix. Confirm the real-network `next build` and CI on the branch before merge.
- **Medium:**
  - Browser journeys not run: OCR import with a real image, two-browser contact correction, capacity invite/accept/expire, delivery-correction races, dispute assign/resolve.
  - A 9-width responsive rerun with real fonts.
  - A deployment.md note for 0010.
  - Optional second approver for write-off.
- **Cosmetic:** the submit button contrast on the reconcile form looks low in the screenshot and should be checked against WCAG; decision labels elsewhere are still raw.
- **Missing human validation:**
  - Bangla review (checklist ready).
  - A held-out negotiation set (evaluator ready).
  - Distributor interviews (template ready).
  - Screen-reader and zoom testing.
- **Unconfirmed competition requirements:** the exact submission cutoff (14 Dec internal vs "24 Dec 24:00 BDT" in the leader checklist), the official rubric, and upload format. The team leader must confirm these in the authenticated portal.
- **Future:** landing-page refinement, deck and video update for the reconciliation story, load testing.

## I. Recommendation

- **Internal submission review:** ready, once CI passes on the branch.
- **Controlled pilot:** **not yet**. It needs the open browser journeys, the Bangla review and a restore rehearsal on the pilot infrastructure.
- **Production deployment:** **not ready.**
