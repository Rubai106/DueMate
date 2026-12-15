# Current evidence position — v0.23.12 · 15 December 2026

**Code baseline:** `main` at `900ac1df46db2075174f2830b210cd46833a6457`. [GitHub Actions run #176](https://github.com/Rubai106/DueMate/actions/runs/49524926067) passed all 1,116 tests (0 failures, 0 skips); build/typecheck, browser-interactions and cash-review jobs passed.

**Human evidence remains open:** no distributor interviews or numeric willingness-to-pay responses; no written pilot or measured customer outcomes; no independent native-speaker Bangla evaluation; no independent external application-security assessment; and no NRB collaborator. The [evidence-closure plan](evidence-closure/README.md) contains the execution protocol for each gap. Creating those protocols does not count as completing the activities.

| Evidence gate | Current state | Required proof |
|---|---|---|
| Distributor discovery / WTP | Not started | At least five dated interviews, target 8–12; numeric answers, buyer role, source and limitations |
| Real-world pilot | Not started | Written approval, participant consent, baseline + pilot data, payment reconciliation, safety-event disclosure |
| Bangla evaluation | Not started | Independent reviewers, frozen held-out consented human speech set, adjudicated labels and metrics |
| External security | Not started | Independent scoped report, exact build/environment, remediation and retest |
| NRB contribution | Not started | Permissioned expert contribution linked to a real decision/change and attribution consent |

**Evidence integrity:** raw participant, retailer, invoice, audio, consent and security data must remain in a controlled private location, not this repository. Publish only reviewed, minimised, consented summaries. Do not treat synthetic tests, a demo, an informal conversation or a prepared document as field validation.

---

# Final audit / v0.21.2 · 12 December 2026 (newest)

Branch `claude/duemate-85plus-audit`, based on `main` `f2bdd77` (v0.21.1). Findings B1–B20, fixes, verification and the 90-point score: [final-audit/README.md](final-audit/README.md).

---

# RC4 / v0.21.1 · 12 December 2026 (historical)

Written on branch `improve/duemate-final-2026-12-14`, based on `main` 0d5273d (v0.21.0), before it was merged as `f2bdd77` (PR #6; CI run #90 passed). Full packet: [rc4/README.md](rc4/README.md).

| Claim | Evidence | Limitation |
|---|---|---|
| Platform-admin escalation from migration 0011 corrected | Migration 0012; upgrade test with two distributors and three admins (`tests/platform-admin-0211.test.ts`) | Deployments that intend another platform admin must set `DUEMATE_PLATFORM_ADMIN_USERNAMES` before migrating, or use `scripts/platform-admin.mjs` afterwards |
| Signup rate limit atomic; spoofed X-Forwarded-For ignored | Concurrency test (12 → exactly 5); the same test fails with the lock removed | Proxy hop count is a deployment assumption |
| Invoice numbers isolated per workspace | Migration 0013; route and import tests; browser journey | — |
| Speech routes behind approval gate | Route tests | — |
| Auditable approvals with verification record; number release for squatted, unverified workspaces | Tests; browser approval form | No OTP by owner decision; verification is manual |
| Financial invariants end to end | `tests/financial-invariants-0211.test.ts` + RC3 matrix | Local fixtures |
| Browser journeys | `rc4/evidence/browser-check-0211.json` (58/58) and screenshots | Local Chrome, demo seed |
| Local load profile | `rc4/evidence/load-profile.json` | Single host; not production load testing |
| Synthetic language stress | `rc4/evidence/synthetic-eval-*.json` | AI-written; not independent; post-fix scores optimistic |
| Competitors and prices | `rc4/competitor-matrix.md`, `rc4/economics-sources-rc4.csv` | Vendor pages only; no hands-on comparison |
| Internal score | `rc4/scorecard.md`: 72/100 on an **unverified proxy rubric** | 13 points depend on human evidence |

---

# DueMate release handoff · 11 December 2026

**Application commit** `41d235e78a50e4b0b7fdf1aa24881c731a21701a`, version 0.20.0-rc.1. The local evidence commit adds artifacts to this application revision. The internal decision threshold is 85. This build is a local candidate for review.

### Verification and reconciliation

| Claim | Environment, observation and artifact | Limitation or owner |
|---|---|---|
| Starting point | main at 17f3d62e16c972d152ddae471f137e7fa418189b, version 0.19.0, 460 tracked files. Team-supplied CI run 71 recorded 799 tests, 796 passing and three skips. The [original login screenshot](evidence/baseline-login.png) was taken on loopback. | [Full file inventory](evidence/tree-inventory.tsv) includes modes, byte sizes, blob IDs and changes across 484 tracked candidate files. Historical CI used npm install. The new revision has a local test record. |
| Build inputs | Node 22.24.0, PostgreSQL 16.16, Next.js 15.5.29, TypeScript 5.9.3. Baseline checkout lockfile SHA-256 D2A8A16E61AA9E2BAFD711C676AD8D9F122547DA180E5411380EF4CC01B775AB. RC checkout lockfile SHA-256 0B7FC70D2502E2BBA8FEAF634FCAD3BC5227AF0C01F34E84B7EF59456BC36772. | Windows host. Release-container native execution and externally hosted service remain unverified. |
| Normal suite | Two consecutive ordinary npm test runs each passed 799/799 with zero failures, cancellations or skips. Wall times were 72.0 and 70.5 seconds. TypeScript and the Next.js production build also exited successfully. The OCR route, ffmpeg conversion and guarded reset executed. [Test results](evidence/test-runs.json) | Local disposable PostgreSQL and host binaries. |
| Operational bootstrap | Zero shops, invoices, allocated money and demo data in the clean migrated database. [Clean ledger](evidence/clean-ledger.json) | Synthetic local install. |
| Historical upgrade | Old fixture had 5 invoices with ৳85,700 total face, ৳15,000 matched and one legacy receipt. Upgrade preserved invoice values, one historical receipt and settled state. The old STRIPE row of ৳15,000 has zero qualifying allocation and is listed for owner review. Equal contact numbers retain separate policies. [Upgrade preview](evidence/baseline-ledger.json) | Owner must preview actual legacy data before any compensating entry or rollout. |
| New disposable fixture | 5 shops, 6 invoices, ৳125,700 face, ৳15,000 fixture allocation and one seeded historical receipt before rehearsal. [Fixture preview](evidence/demo-ledger.json) | After the run the [ledger](evidence/rehearsed-ledger.json) had ৳20,000 allocated, two new typed receipts and no reconciliation discrepancies. Exclude the entire dataset from pilot results. |
| Shared capacity and obligations | Tests use separate database clients, two grants, one remaining ৳20,000 slot, stale/duplicate confirmations, a reversal, refusal and full-week delivery relief. [Acceptance tests](../tests/release-candidate.test.ts) | Software evidence. No measured affordability or field effectiveness. |
| Browser | Local Chrome ran separate staff, owner and retailer sessions. The invoice control returned 400, the capacity control 409, and the retailer confirmed ৳20,000. One ৳5,000 allocation left ৳35,000. Further staff collection was blocked after decline. Seven retailer viewports from 360 to 1440 px passed horizontal overflow checks. [Browser record](evidence/rehearsal.json) · [Screenshots](evidence/) | [Injected microphone denial and network failure](evidence/browser-recovery.json) preserved typed recovery. Physical microphone and assistive-technology validation require separate tests. |
| Negotiation | 32/32 synthetic text labels on the versioned fixture, including 6/6 exact proposal amounts and dates, 3/3 stops and zero unexpected proposals. [Machine results](evidence/negotiation.json) | Implementation-authored regression set. Independent held-out speech, ASR errors, model latency, language quality and paid usage remain unmeasured. |
| Query behavior | PostgreSQL EXPLAIN ANALYZE on 2,000 synthetic relationships, 20,000 invoices and 5,000 commitments. Scoped invoice lookup 0.102 ms and capacity aggregate 0.247 ms in one warm run. [Query plan and buffers](evidence/query-profile.json) | Two indexed queries on one host. These timings do not establish throughput or tail latency. |
| Operator controls | Explicit database/environment gates, read-only ledger preview, bounded schema cleanup, durable PostgreSQL attachments, periodic retention and rollback path. [Operations](../DEPLOY.md) | A [local snapshot restore](evidence/restore-check.json) reproduced five invoice rows, historical receipt checksums and 32,197 attachment bytes in a second database. Off-host backup restoration, key rotation and external monitoring await operational verification. |
| International fixture | An en-IN reader renders a stored BDT agreement alongside bn-BD. Its amount, absolute date and verification result remain stable. | Limited localization check. No INR processing, local policy validation or second-market pilot. |
| Physical and merchant providers | Frozen phone implementation. Default dispatch disabled. Payment provider behavior exercised with controlled adapters. | No live cellular call, merchant settlement, hardware test or external deployment. |
| Routes and interfaces | [58 route handlers and 12 pages](workflow-matrix.md). Browser, direct-handler, simulated and source-only evidence are identified separately. | Additional UI recovery, keyboard/screen-reader coverage, older broad reads and legacy contracts remain release limitations. |

### Conservative internal review

The starting team planning score was 57/100. These are three review perspectives applied internally, without independent human judges. Each final criterion uses the lowest supported judgment.

| Criterion | Baseline | Innovation/business | Software/AI | Product/ethics | Awarded | Deduction or evidence owner |
|---|---:|---:|---:|---:|---:|---|
| Innovation /20 | 15 | 17 | 18 | 17 | 17 | Linked refusal, reciprocal relief and typed agreement demonstrated. Independent comparison with competing products is pending. |
| Technical execution /20 | 14 | 17 | 17 | 17 | 17 | Transaction and browser evidence. Operations owner still needs container/restore and production workload validation. |
| Business/global /20 | 8 | 8 | 10 | 9 | 8 | Distributor lead needs a dated price offer, response, actual unit costs and local partner validation. |
| Impact/ethical AI /20 | 10 | 12 | 13 | 12 | 12 | Retailer controls and stop verified on fixtures. Research lead needs consented outcomes, native speech review and harm denominators. |
| Scalability/NRB /10 | 4 | 5 | 6 | 5 | 5 | Indexed measurements and isolated tenants. Team leader needs an attributable permissioned diaspora contribution. |
| Presentation /10 | 6 | 8 | 8 | 8 | 8 | Local browser rehearsal and offline materials. Presenter must time the spoken stage take and leader must verify portal format. |
| **Total** | **57** | | | | **67/100** | **18 points below threshold.** |

The first engineering review prioritized separating simulated money and phone identity. The transaction review then prioritized repeatable evidence over new features. The weakest remaining commercial evidence is the absence of a dated price response and observed cost per completed resolution. The worksheet is a collection instrument.

### Team handoff

Use the [1:47 local video](DueMate-local-preview.mp4), [the refusal runbook](lock-refusal-demo.md), [stage script](pitch-rehearsal.md), [offline deck](DueMate-stage.pptx), [pilot protocol](pilot.md), [cost worksheet](economics.csv), [AI provenance](AI-provenance.md) and [leader checklist](leader-checklist.md). The leader should verify the 8 December portal record before the recorded 15 December update cutoff. All retained release evidence is local. Submission, publication, real contact, payment activation and rollout remain owner decisions.


### Remaining acceptance work

- **Voice and language.** The local text controls and controlled adapter checks cover explicit proposals and refusals. A separately collected held-out set, native-speaker adjudication, interrupted speech and physical microphone tests remain open. Human-help and invoice-decline actions pause collection. A contact opt-out revokes consent.
- **Staff operations.** Scoped indexed lookups are measured. Full pagination, case ownership across every legacy screen, uniform request correlation and retries under a sustained load remain incomplete. The browser tests cover principal actions. The route matrix flags remaining source-only evidence.
- **Access and retention.** Verify end-to-end erasure across remote providers, production quiet hours and total contact pressure before real dispatch. Complete a keyboard and screen-reader audit on real phones. The local browser checked seven widths, injected permission denial and an interrupted request.
- **Historical money.** A pre-release receipt can support a reported fulfillment while its invoice has zero qualifying allocations. Owner review is required before correcting the historical account. Commercial bKash request binding when a query response omits its payment ID still needs authoritative provider confirmation. Uncertain results stay pending review.
- **Deployment.** The local database clone proves ledger and attachment read-back. Disaster recovery from an encrypted off-host backup, the Linux release container, provider availability and authorized public health checks remain separate gates.
- **People and competition.** The distributor, research, native-language and NRB reviewers need permissioned observations. The presenter must rehearse aloud and the leader must verify portal deadlines and eligibility. The score above is an internal judgment.

The separate RC2 packet records the 12 December local candidate, updated demonstration and outstanding gates. [RC2 implementation report](rc2/README.md)
