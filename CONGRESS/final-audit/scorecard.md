# Final scorecard — 90-point working rubric (presentation excluded)

**Rubric status.** The International AI Builders Congress has not published numerical judging weights on its public pages (millionxbangladesh.org event page; cloudcampbd.com renders no public content), checked 12 Dec 2026. The authenticated portal was not accessible to this work. The rubric below is the **team-specified 90-point working rubric**, not an official Congress sheet. The older 20/20/20/20/10/10 sheet in `CONGRESS/rc2–rc4` came from The Infinity AI BuildFest and is not used here.

**Evidence hierarchy applied:** working software > reproducible tests > browser-verified journeys > independent data > interviews > numeric WTP > written pilot > pilot outcome > paying customer > attributable NRB contribution. Synthetic results earn no "accuracy" credit.

## Summary

| Category | Max | Baseline (`f2bdd77`) | Final | Change |
|---|---:|---:|---:|---:|
| A. Innovation and AI-native design | 20 | 14 | **15** | +1 |
| B. Technical execution | 20 | 13 | **17** | +4 |
| C. Business model and global readiness | 20 | 7 | **9** | +2 |
| D. Real-world impact and responsible AI | 20 | 12 | **15** | +3 |
| E. Scalability and NRB collaboration | 10 | 4 | **5** | +1 |
| **Total** | **90** | **50** | **61** | **+11** |

**61/90 is below the 85 target.** About 20 of the missing 29 points need people, not code (section F).

## A. Innovation and AI-native design — 15/20

| Area | Max | Score | Evidence | Deduction and recovery |
|---|---:|---:|---|---|
| Problem, users, Bangladesh context | 4 | 3 | Three roles, khata import, Bangla-first retailer page, bKash | −1: the problem's size and cost are asserted, not measured. Recover with interview data on hours spent and dispute frequency. |
| AI useful and appropriate | 4 | 3 | AI phrases clarifications and transcribes voice; deterministic rules decide money and dates (a deliberate safety design) | −1: the AI's role is narrow; voice is unmeasured on real speech. Recover with a measured voice evaluation (needs consented recordings). |
| Defensible differentiation | 5 | 3 | Sourced matrix; the claim is narrowed to the promise-to-payment layer; KarbarX overlap stated openly | −2: not tested with buyers; no hands-on competitor comparison. Recover with interviews that compare against the tool the distributor uses today. |
| Originality and depth end to end | 4 | 4 | Retailer-set limit shared by consent and hidden from staff; promise / pending cash / verified allocation separation; append-only historical reconciliation; disputes and refusals that pause collection — all implemented and tested | — |
| Research and prior art | 3 | 2 | Vendor pages, provider prices with dates | −1: no buyer research. |

## B. Technical execution — 17/20

| Area | Max | Score | Evidence | Deduction and recovery |
|---|---:|---:|---|---|
| Functional completeness and correctness | 5 | 5 | Every visible control works or is hidden when the release disables it (B7); OCR gate (B6); 69/69 browser checks incl. real-image OCR, registration → approval → suspension, retailer read-back | — |
| Architecture, database, financial invariants | 4 | 4 | SQL-derived money state; append-only decisions; per-workspace numbering; invariant tests incl. strip = ledger; concurrency tests on separate connections | — |
| Security, privacy, tenant isolation | 4 | 3 | B9–B13 fixed with tests; platform-admin audit (RC4); headers verified live | −1: no script-src CSP (R4); username lock can be triggered by anyone (R1); no external penetration test. |
| AI engineering, evaluation, failure handling | 4 | 2 | Deterministic boundary; refusal > dispute > decline > proposal precedence; 60-case synthetic set (0 unsafe), 32/32 regression, 16 audit pins | −2: **no independent held-out evaluation**, no real-speech ASR measurement, no provider latency or cost measurement. Needs a qualified Bangla reviewer. |
| Testing, deployment, reliability, accessibility, performance | 3 | 3 | 875 automated tests (873 pass; 2 need network egress); CI on `main` (run #90 reported green by the team; not re-checked from this session — no GitHub access); strict overflow at 9 widths; large-ledger timings after B19/B20; self-hosted fonts for offline builds | — (hosted verification is counted under E) |

## C. Business model and global readiness — 9/20

| Area | Max | Score | Evidence | Deduction and recovery |
|---|---:|---:|---|---|
| Buyer, user, value proposition | 4 | 3 | Clear payer and users; honest landing page and terms | −1: value is not quantified by any buyer. |
| Monetisation, pricing, unit economics | 4 | 1 | Cost calculator with sourced provider and hosting prices; typed turns cost nothing in AI fees | −3: **no price, no support or onboarding cost**. Needs numeric WTP and pilot time logs. |
| Competitors, market, positioning | 4 | 3 | Dated, sourced matrix; no false "unique" claims | −1: no market sizing from a reliable source; no hands-on comparison. |
| Adoption, onboarding, go-to-market | 3 | 2 | Self-service trial, approval with verification, onboarding checklist, pilot protocol, KPI script | −1: no distribution channel tested. |
| Actual market validation | 5 | 0 | None | −5: interviews, WTP, written pilot, paying customer. Cannot be engineered. |

## D. Real-world impact and responsible AI — 15/20

| Area | Max | Score | Evidence | Deduction and recovery |
|---|---:|---:|---|---|
| Measurable impact and KPIs | 4 | 2 | KPIs defined; `scripts/pilot-kpis.mjs` computes them from the ledger and refuses demo data | −2: nothing measured in the field. Needs a pilot. |
| Retailer autonomy, consent, refusal, disputes, human help | 5 | 5 | One-tap confirm, dispute, decline and human help; refusal overrides offers (B3); dispute overrides offers (B2); read-back with weekday and "not a payment" (B5); limit hidden from staff; collection pauses | — |
| Bangla localisation and language quality | 4 | 2 | Bangla-default retailer page with correct `lang`; Bangla digits and number words; Bangla read-back | −2: **no native-speaker review, no independent evaluation**. |
| Privacy, fairness, data governance, harm prevention | 4 | 3 | Published privacy and terms matching the code (B1); retention; local OCR with deletion; no credit scoring; OCR uncertainty cannot become a debt (B6) | −1: not lawyer-reviewed; cross-border processing relies on provider terms. |
| Explainability, transparency, provenance | 3 | 3 | What the AI does and does not decide is stated in the queue, the privacy page and the README; synthetic vs independent evidence separated; AI provenance updated | — |

## E. Scalability and NRB collaboration — 5/10

| Area | Max | Score | Evidence | Deduction and recovery |
|---|---:|---:|---|---|
| Architecture and technical scalability | 3 | 3 | Indexed SQL, batched page queries (B14, B19), JIT fix (B20): every page < 0.4 s at 2,000 shops / 10,000 invoices locally | — |
| Reliability, operations, cost, portability | 2 | 1 | Migrations with audited upgrades, statement timeout, Docker/Render configs, local restore evidence (RC2) | −1: no hosted run, no off-host backup restore verified. Needs an owner-approved staging deploy. |
| NRB / mentor contribution | 3 | 0 | None | −3: needs a real, consented contribution. |
| Expansion strategy | 2 | 1 | Currency-agnostic ledger; Bangla/English parser | −1: no second-market input. |

## F. What separates 61 from 85

| Source | Points available | Engineering-fixable? |
|---|---:|---|
| Market validation (interviews, WTP, written pilot) | 5 + 3 + 1 + 1 | No |
| Independent Bangla held-out + reviewer | 2 (B) + 2 (D) | No — needs a qualified reviewer |
| Field KPIs from a pilot | 2 | No |
| NRB contribution | 3 | No |
| Buyer-tested differentiation, research, problem evidence | 2 + 1 + 1 | No |
| Hosted deployment verification | 1 | Needs owner approval to deploy |
| script-src CSP, login throttling, second market, lawyer review | ~4 | Partly (CSP: yes, a careful change; others no) |

With every engineering item done, the defensible ceiling without human evidence is about **63–64/90**. Reaching 85 requires the human activities in [business-and-validation-gaps.md](business-and-validation-gaps.md).
