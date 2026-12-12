# Evidence-based scorecard — v0.21.1 (12 December 2026)

> **Historical document (RC4, written 12 Dec 2026 before merge).** Its "based on 0d5273d / not pushed / no CI run" statements describe the branch at that time. RC4 was later merged to `main` as `f2bdd77` (PR #6) and GitHub Actions run #90 was reported green by the team. The current state, score and verification are in [`../final-audit/`](../final-audit/README.md).

## Which rubric this is

The official International AI Builders Congress numerical rubric **could not be verified**. The public event pages (millionxbangladesh.org, cloudcampbd.com) publish no judging weights. The authenticated portal was not accessible from this work. The six-category 20/20/20/20/10/10 sheet used in earlier packets appears in the published policy of **a different event (The Infinity AI BuildFest)**. It is used below **only as an internal proxy** so that scores are comparable with RC2 and RC3. **The team leader must check the portal and replace this proxy if the Congress publishes its own rubric.**

## Starting point recalculated (not copied)

RC3's 67/100 was assessed before v0.21.0. v0.21.0 (`main` 0d5273d) added self-service registration, which is a real adoption path. It also brought a critical privilege escalation (S1), a cross-tenant invoice-number leak (S4), a signup race (S2), a spoofable rate limit (S3) and an ungated paid AI route (S5), all found in this work. Re-assessed v0.21.0 baseline: **66/100**.

## Criterion matrix

| Criterion (proxy weight) | v0.21.0 baseline | Now | Evidence available | Changes implemented | New verification | Remaining deductions | External human evidence required |
|---|---:|---:|---|---|---|---|---|
| Innovation /20 | 17 | **17** | Retailer-set limit, consent-based sharing, promise ≠ payment, append-only historical correction | Competitor matrix shows Bangla calls, promise dates and a customer portal already exist (KarbarX). The claim is narrowed to the promise-to-payment layer. | Sourced matrix (`competitor-matrix.md`) | −3: differentiation is plausible but untested with buyers. No hands-on competitor comparison. | Distributor walkthrough comparing DueMate against their current tool |
| Technical execution /20 | 16 | **18** | 837 → 858 tests; strict-overflow browser run; concurrency tests on separate connections | Fixed S1–S8; migrations 0012, 0013; atomic signup admission; trusted-proxy IP; per-workspace invoice numbers; offline-reproducible build (self-hosted fonts) | 856/858 tests pass (the same 2 network-dependent preflight tests that failed on the baseline, 835/837); 58/58 browser checks; local load profile with DB-verified idempotency | −2: no CI run on this branch; no container or hosted verification; real-image OCR and contact correction across two browser sessions not re-run in this cycle | None (engineering-owned) |
| Business / global readiness /20 | 9 | **10** | Self-service trial with server-enforced limits; honest trial terms on the site | Sourced competitor matrix; cost-per-resolution calculator from attributable prices (typed negotiation = US$0 provider cost; voice ≈ US$0.003–0.008); validation packet | Prices sourced and dated; missing inputs left blank | −10: **no distributor interview, no price response, no pilot, no paying customer.** Templates earn nothing. | ≥5 distributor interviews with §2 price answers; 1 written pilot commitment |
| Impact / ethical AI /20 | 12 | **13** | Refusal stops collection; model never authorises money or dates | 60-case synthetic stress set found and fixed 3 unsafe acceptances, a ৳5 misread and 9 missed dispute/escalation turns. Refusal precedence over pressure wording. Unverified-contact model. | `synthetic-eval-before/after-fixes.json`; safety pins in `tests/synthetic-eval-0211.test.ts` | −7: no independent held-out set; no native-speaker review; no real-speech ASR measurement; no field outcomes | Independent Bangla reviewer: held-out set (≥150) + reply review |
| Scalability / NRB /10 | 5 | **6** | Indexed queries (RC2); isolated tenants | Local load profile: 226 rps ledger reads at concurrency 25, p95 151 ms, 0 errors; 20 concurrent same-key retries → 1 row | `evidence/load-profile.json` | −4: single host, no sustained soak, no pagination audit; **no NRB contribution** | One attributable NRB/mentor contribution that changes the product (§5 record) |
| Presentation /10 | 7 | **8** | Six-slide deck; time-coded 3-minute script; correct rubric labelling | New RC4 deck from real screenshots; script that fits 3:00 and avoids unsupported claims | Deck built from verified screens | −2: video not recorded, script not rehearsed aloud, portal format not re-verified | Recorded ≤3:00 video with a human presenter; three timed rehearsals |
| **Total** | **66** | **72/100** | | | | **13 points short of 85** | |

## Why this is not 85

Of the remaining 13 points, about 11 depend on people, not code:

1. **Business (+4 to +6):** five or more dated distributor interviews with numeric price answers. One written pilot commitment adds roughly +2 more.
2. **Impact (+2 to +3):** an independent Bangla reviewer's held-out set and a reply-quality review.
3. **NRB (+1 to +2):** one attributable contribution with consent and a resulting change.
4. **Presentation (+1):** a recorded, rehearsed ≤3:00 video.
5. **Technical (+1):** a green CI run on the branch and a container or staging verification (engineering).

Any score above 72 claimed without these would be unsupported.
