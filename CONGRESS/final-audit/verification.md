# Verification — v0.21.2 (final audit)

**Environment:** cloud VM, 2 vCPU Intel Xeon 2.1 GHz, 7.8 GB RAM; Node v22.23.5; PostgreSQL 16.15 (local, disposable `duemate_test` and `duemate_demo` databases); Google Chrome for Testing 158 (headless, via playwright-core 1.57). Outbound network is restricted: api.groq.com, translate.google.com, fonts.googleapis.com and github.com APIs are unreachable. No production database or credential was used.

| Check | Command | Result | Baseline (`f2bdd77`) |
|---|---|---|---|
| Typecheck | `npx tsc --noEmit` | clean | clean |
| Unit / integration / route tests | `DATABASE_URL=…/duemate_test npm test` | **875 tests: 873 pass, 2 fail, 0 skipped, 0 cancelled** (109 s) | 858: 856 pass, 2 fail |
| — the 2 failures | `preflight: admin route…`, `preflight: the CLI script…` | Both need network access to api.groq.com; reproducible; **identical on the untouched baseline** | same |
| Production build | `npm run build` | clean (no network needed; fonts self-hosted) | clean |
| Browser journeys | `BASE=http://localhost:3432 ADMIN_PW=… OUT=CONGRESS/final-audit/evidence node scripts/browser-check.mjs` against `npm start` on a freshly seeded demo DB | **69/69** — see `evidence/browser-check.json` | 58/58 (RC4 script) |
| Security headers | `curl -sI http://localhost:3432/retailer` | CSP frame-ancestors 'none', XFO DENY, nosniff, Referrer-Policy no-referrer, Permissions-Policy, HSTS | none |
| Deterministic regression | `node scripts/evaluate-negotiation.mjs` | 32/32 exact, 0 unsafe | 32/32 |
| Synthetic stress (AI-written, not independent) | `node scripts/evaluate-synthetic.mjs` | 60 cases: 0 unsafe acceptance, 0 missed stop, 0 incorrect amount/date/dispute/escalation, 6 missed proposals (asks again), 1 conservative false stop — `evidence/synthetic-eval.json` | 0 unsafe (B2/B3 found by new probes) |
| Independent held-out | — | **Not available** (no independent set exists) | — |
| Real-speech ASR, provider latency, provider cost | — | **Not measured** (no consented recordings; provider unreachable) | — |
| Large-ledger performance (local) | `evidence/large-ledger-timings.json` | 2,026 shops / 10,010 invoices: every page < 0.4 s median; queue 4.69 s → 0.40 s | queue 4.69 s, 13.6 MB |
| Concurrency and idempotency | `tests/financial-invariants-0211`, `platform-admin-0211`, `postgres-concurrency-0180`, `historical-reconciliation-0210` (in the suite) | pass | pass |
| Migrations from prior schemas | `historical-reconciliation-0210` (pre-0004 → all), `platform-admin-0211` (0011 → 0012 with multiple admins), `fin_invariants` (pre-0004 → all) | pass | pass |
| Pilot KPI script | `node scripts/pilot-kpis.mjs 1 2025-01-01 2026-12-31` | refuses the disposable demo DB (exit 3); runs on a non-disposable copy | n/a |
| CI | GitHub Actions | Run #90 on `main` was reported green by the team; **not re-checked** — this session has no GitHub access, and the branch could not be pushed | — |

## Browser journeys covered (69 checks)
Landing at 9 widths (strict 0-px overflow), sections present, keyboard focus visible; registration at 390 px; onboarding checklist; shop and invoice (number shared with another workspace); 21st shop refused with nothing written; AI negotiation locked before approval; staff invite → accept in a second context → reuse refused → staff sees only own workspace; platform approval with a verification record; approval lifts the lock; suspension ends the owner's session; unsuspend; decision history; retailer link → language semantics, touch targets, 360-px overflow, language toggle, balance visible, decline and human help visible, confirm, proposal with read-back (weekday, date, "not a payment"); queue has no dead phone controls; ledger search; **real khata photo → OCR → rows flagged → save blocked → corrected → saved**; /privacy and /terms at 320 and 1280 px; register links both; 7 staff routes at 320 and 1920 px with one `<h1>`.

## Not verified
Hosted deployment; off-host backup restore; screen readers; 200% zoom on a device; Bangla wording by a native reviewer; contact correction and capacity invitation across two browser sessions in this cycle (covered at handler level by existing tests); live bKash; anything requiring the network.
