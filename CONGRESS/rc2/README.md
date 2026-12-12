# DueMate RC2 implementation report

**Decision on 12 December 2026: keep RC2 local for engineering review.** The financial story is reproducible on disposable data. Release sign-off remains open for the container, remote CI, outstanding financial and authorization races, and broader usability tests. The team has no verified buyer response, independent native-speaker study or signed-off presenter take.

## Revisions and migration impact

| Item | Revision or result |
|---|---|
| Main at start | `17f3d62e16c972d152ddae471f137e7fa418189b` |
| Preserved RC1 tag | `v0.20.0-rc.1`, commit `41d235e78a50e4b0b7fdf1aa24881c731a21701a` |
| Starting release head | `7f70a78f37971f8704df05e4c4af532bc050b3a9` |
| RC2 application code | `0ddaf10bbc9137a562c78866ccb48cb7de5935c7` |
| Date-independent test fixtures | `3926d201d7db4e6284576ea12cb0548868a2814b` |
| Measurement and caption tools | `684067eff46e182a1b9b32c0ec43f137bc0c6fb9` |
| Evidence delivery | Local branch `release/duemate-0.20.0-rc.2`. Use `git log -1 -- CONGRESS/rc2` for the packet commit. |

The read-only preview of the RC1 fixture found one excluded ৳15,000 Stripe simulation on settled INV-218, zero qualifying allocations and the preserved DM-1042 reference. A separate pre-0004 upgrade test supplies historical bKash and Stripe payments. Migration 0007 quarantines historical payments and separates accounting remainder, pending cash and collectible amount. Migration 0008 records contact corrections. Migration 0009 retains reversal follow-up and replacement allocation. The deployment notes cover preview, write suspension and recovery. [Preview](evidence/before-upgrade.json) · [Deployment and rollback](deployment.md)

## Verified results

| Check | Observation |
|---|---|
| Original release | Clean dependency install, typecheck and production build passed. Baseline test suite passed 799/799. |
| RC2 tests | 802/802 passed twice using fresh isolated fixtures. Zero failures, cancellations or skips. Runs took 67.672 and 56.450 seconds. Five historical test files now anchor their transcript clock to the Friday referenced by their fixtures. |
| Build and native tools | TypeScript check and Next production build passed. The suite exercised the actual OCR route using Tesseract and actual FFmpeg audio conversion. |
| Container and remote CI | No Docker, Podman, nerdctl or WSL installation available. The workflow includes release branches. The local candidate has no remote Actions run. |
| Clean bootstrap | Empty local database migrated through 0009. One bootstrap owner, zero shops, invoices, payments and contact permissions. |
| Browser money workflow | Chrome 158, 12 Dec Dhaka. INV-225 rejected the over-balance request with 400. STAGE-250 rejected the over-cap request with 409. The retailer confirmed ৳20,000. Lost response and retry returned payment #2 twice, and a new ৳5,000 declaration received #3. One allocation left ৳35,000 outstanding. Retailer decline persisted and blocked the next staff request with 409. |
| Owner historical review | Substantiating the synthetic bKash case recognized ৳1,000. Reversing returned the case to historical review with zero collectible and the original payment intact. |
| Independent logical restore | Restored 47 tables and their sequence positions into a new database after disconnecting from the source. Full content checksums matched, including the 32,197-byte delivery photo, permissions, receipts and two historical decisions. |
| Page measurements | Twelve warm sequential requests per route on the small stage fixture. Ledger used 20 database commands, median 34 ms, p95 45 ms. Settlement used 23, median 34.5 ms, p95 43 ms. The retailer invoice used seven, median 25 ms, p95 39 ms. These local numbers establish a regression baseline. |
| Responsive checks | 144 page/role/width combinations across 16 surfaces and nine widths from 320 to 1920 pixels. Zero measured horizontal overflows. Screenshots include the staff-denied admin page, expired/invalid retailer entry, invalid receipt and empty dispute queue. The small dashboard uses a native section selector. |
| Accessibility limitations | At 390 pixels some badges and secondary text remain small. The authenticated retailer invoice fits in the first viewport. Full screen-reader, contrast, default motion, 200% zoom, modal focus/escape, slow network and end-to-end keyboard coverage remain incomplete. |
| AI and presentation | 32/32 synthetic text examples classified correctly, including 6/6 exact proposals and 3/3 stops. The local automated browser journey took 15.251 seconds. The captioned MP4 records the interactions. This timing excludes a human pitch. |

[Test outcomes and log fingerprints](evidence/checks.json) · [Run 1](evidence/candidate1.tsv) · [Run 2](evidence/candidate2.tsv) · [Bootstrap](evidence/bootstrap.json) · [Financial rehearsal](evidence/rehearsal.json) · [Owner review](evidence/history-browser.json) · [Restore](evidence/restore.json) · [Viewport matrix](evidence/route-matrix.json) · [Page timings](evidence/page-profile.json)

## Remaining deductions and owners

| Criterion | Team RC1 | Independent RC1 | RC2 planning score | Evidence and remaining deduction |
|---|---:|---:|---:|---|
| Innovation | 17/20 | 16/20 | 17/20 | Demonstrated private capacity refusal and separate commitment and payment evidence. Product lead needs comparative buyer walkthroughs. |
| Technical execution | 17/20 | 15/20 | 16/20 | Actual UI replay, old-money adjudication and partial reallocation passed local checks. Engineering still owes candidate container and CI, complete contact and delivery race coverage and end-to-end workflow acceptance. |
| Business and global readiness | 8/20 | 8/20 | 8/20 | Pilot protocol and cost worksheet are executable. Distributor and finance leads need dated price responses, measured cost per resolution and second-market input. |
| Impact and ethical AI | 12/20 | 12/20 | 12/20 | Persisted retailer stop and preserved audit history. Native-language and research leads need independent comprehension evidence, harm denominators and field outcomes. |
| Scalability and NRB | 5/10 | 5/10 | 6/10 | Measured full page reads and independent recovery. Engineering needs representative load and pagination. Market lead needs an attributable contribution that changes the product. |
| Presentation | 8/10 | 7/10 | 8/10 | Six-slide offline deck and captioned interaction footage. Presenter and native reviewer need a timed spoken take, pronunciation review and room test. |
| **Total** | **67** | **63** | **67/100** | Internal planning assessment. The conditional 85+ target is unearned. |

The financial reviewer retains deductions for cases lacking coordinated two-connection tests, invoice face-value adjustments and stage coverage beyond the tested records. The retailer reviewer retains deductions for inaccessible or unreviewed language and assistance paths. The business reviewer assigns zero incremental credit for uncollected prices, customer outcomes or NRB commitments.

Other open implementation work includes staff queue assignment and resolution, verification of contact correction from both browsers, complete OCR import interaction coverage, dispute and delivery correction races, and a shared protection command across portal and staff browser turns. The new matrix distinguishes observed behavior from inherited source inventory. Keep external customer records, commercial providers, publication and submission outside this local rehearsal. [Workflow matrix](workflow-matrix.md) · [Pilot](../pilot.md) · [Comparison](market.md)

## Congress materials

[One-page summary](one-page-summary.md) · [Six-slide deck](DueMate-RC2.pptx) · [Captioned local film](evidence/interaction.mp4) · [Rehearsal and AI provenance](pitch-and-provenance.md) · [Leader checks](leader-checklist.md)

## Addendum — 12 December 2026 (post-merge; original text above unchanged)

The text above describes the RC2 candidate as it stood **before** it was merged. Since then:

1. The candidate was merged to `main` through PR #2 (`3d44995`), and `package.json` reports `0.20.0-rc.2`.
2. GitHub Actions run #76 (id 48861910659) ran on the push of `3d44995` to `main` on 11 December 2026 and succeeded. This was read from the public Actions page on 12 December 2026. "Remote CI pending" in the table above is therefore out of date.
3. The viewport matrix used a 1 px tolerance. Five staff routes at 320 px measured 321 px of content and were recorded as `overflow: false`. That is a 1 px overflow, not zero. The rehearsal script is now strict. See `../rc3/verification.md`.
4. A historical-payment defect was reproduced after the merge, and it is fixed on the working branch `improve/duemate-final-2026-12-14`. A settled invoice whose historical payments were all reviewed stayed in `HISTORICAL_REVIEW` with no exit. See `../rc3/verification.md`.
