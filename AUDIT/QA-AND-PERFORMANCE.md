# Branch validation • 18 December 2026

## Checks

Node 24.24.0, Next.js 15.5.29, TypeScript, local PostgreSQL 19.0 from an embedded beta distribution, Chromium 143.0.7499.0 via Playwright. Shared Linux sandbox with nine logical CPUs reported and about 9.7 GiB memory. Node dependencies reused from the same project version. No independent fresh-install or hosted Node 22 claim. Production site inspected in Chrome read-only. Every write below used a loopback disposable dataset.

| Check | Result |
|---|---|
| npm test | 1,149 pass, zero failed, skipped or cancelled. Final run 38.01 seconds. Local network guard and unavailable external speech helper, test doubles and local OCR assets. |
| npx tsc --noEmit and npm run build | Passed, 89 static pages generated. No standalone lint script configured. |
| Schema | Empty database applied 31 migrations. Repeat applied zero. Populated 0029 demo upgraded to 0030 with six invoices retained, then 0031 on populated disposable schema. No production clone or restore tested. |
| Safety | CSRF failure, unauthenticated access, wrong tenant, stale version, immutable records, parallel duplicate and conflicting keys, hold and withdrawal, role boundaries, existing financial and provider fixtures. No live traffic to phone or payment providers required. |
| Hygiene | Reviewed changed paths, text diff, whitespace, credentials and deletions. Synthetic fixtures only. Screenshots, test outputs and generated builds excluded. |

First run found a historical snapshot test with a fixed day. Later runs flagged component style contracts and transaction syntax. Corrected these without weakening the database trigger. The old rehearsal referenced a removed landing link and a superseded capacity flow. It now tests the earlier rejection and subsequent valid lock.

## A–H journeys

All eight scenario groups have passing local coverage. Several combine visible interactions, same-origin requests from a logged-in browser and SQL assertions. They are not eight manual click-throughs.

| Scenario | Evidence | Limits |
|---|---|---|
| A. Start | Register trial, set approval policy, create shop, confirm CSV rows via browser requests, view onboarding and imported ledger row | No file picker or physical khata |
| B. Retailer | One-time link, balance confirmation, error report and visible dispute reason | Synthetic identities |
| C. Agreement | Retailer proposal, explicit confirmation and receipt. Separate assisted path tests exact Bengali amount, yes, zero locks before staff save and one after. Over-cap action NONE, direct refusal 409. | No asynchronous owner counteroffer inbox |
| D. Payment | Staff cash submission replay, separate owner confirmation, remaining balance 40,000 → 35,000, verified receipt | Browser requests plus UI verification |
| E. Partial | Find two invoices among 2,000. Apply 4,000 and 3,500 of 10,000, leave 2,500. Reverse first via owner API, check 5,000 under review and 1,500 unaffected. | No bank transaction |
| F. Follow-up | Find across 110 bills, keyboard open, typed assisted review, delayed aborted request, retry, dispute hold | No external telephone, microphone or automatic retry |
| G. Dispute | Queue to dispute screen to decision, blocked state, reviewer and unchanged remainder verified | No arbitration or evidence attachment evaluation |
| H. Staff | Accountant preview lacks owner apply action, keyboard owner allocation, staff and owner sessions, role regression suite | No physical field route |

Widths 360, 390, 430, 768, 1024, 1280 and 1440 CSS pixels. Checked horizontal overflow on retailer, expanded queue form and allocation panel. Inspected rendered queue, capacity refusal and Bangla mobile bill screenshots. Empty queue and delayed failed submission covered. Screen reader usability, real low-end Android, long sessions, complete offline behavior, live provider interruptions and production data volumes remain unverified.

## Performance comparison

Identical script and seeded initial counts. Two workspaces, five shops and six bills. Twenty distinct authenticated users, 480 reads across dashboard, queue, ledger, settlement, promises and API surfaces, 20 verified shop inserts. Read and write latency in ms. Write p99 is sample maximum under nearest-rank convention with only 20 observations.

| Version | Seconds | Requests/s | Read p50 / p95 / p99 | Write p50 / p95 / p99 | Errors |
|---|---:|---:|---|---|---:|
| 0029 baseline | 4.5 | 111.1 | 214.7 / 349.1 / 518.3 | 136.8 / 387.4 / 387.4 | 0 |
| 0031 pre-final | 5.0 | 100.0 | 232.9 / 410.8 / 460.2 | 154.9 / 294.9 / 294.9 | 0 |
| 0031 final | 5.4 | 92.6 | 249.2 / 494.8 / 643.7 | 147.2 / 307.3 / 307.3 | 0 |

Final read p95 rose about 42%, write p95 fell about 21% and throughput fell about 17%. Shared-host variation and single short runs cannot isolate causation. Treat read latency as a regression signal. No production capacity or general speedup claim. Repeat interleaved runs with warmed caches and route-level timings before rollout. Capture query plans, pool waits, event-loop lag, peak import RSS and external timeouts. No peak memory, sustained workload or speech concurrency measurement was obtained.

## Reproduce safely

1. Use an isolated PostgreSQL instance. Set DATABASE_URL to a fresh loopback duemate_test for automated tests, with local Tesseract languages and network fixtures. Run npm ci, npm test, npx tsc --noEmit and npm run build. The review used an existing dependency tree. See [installation](../docs/archive/INSTALL.md).
2. For browser checks point both server and runner to a separate blank loopback duemate_demo. Use ephemeral secrets per [environment](../docs/archive/ENVIRONMENT.md), DUEMATE_DEMO_DATASET=true and DUEMATE_SEED_DEMO_STAFF=true. Run npm run seed. Never enable demo flags on operational data. Do not configure real provider credentials.
3. Start the built app on 127.0.0.1 port 3220. The assisted test used CALL_HOURS_START=00:00 and CALL_HOURS_END=23:59 only in this isolated environment. Set BASE_URL and DUEMATE_REHEARSAL_URL to that local origin, DUEMATE_BROWSER and CHROMIUM_PATH to a Chromium binary, and DUEMATE_EVIDENCE_OUTPUT to a private temporary directory. Set DUEMATE_LOAD_TEST_DISPOSABLE=true for the load script.
4. Run node scripts/load-20-users.mjs, node scripts/rehearse.mjs, then node scripts/review-browser.mjs. Serve the same build on loopback port 3218 for node scripts/cash-review.mjs. Use a fresh disposable dataset for another run. The scripts create synthetic records. Discard the instance and local evidence securely.

## Scale and operations

- Small distributor. Keep one web process and PostgreSQL. The default pool maximum is ten per process. Use indexes and batched lookups before adding infrastructure. Monitor readiness and reconcile pending money at close-out.
- Medium. Queue rendering is bounded but ranking, shop history and training selectors still materialize broad tenant data. Profile per-route SQL, move ranking and search into indexed queries with stable tie-breaks, and paginate selectors. Measure OCR and spreadsheet peak memory under simultaneous uploads. Use bounded background work with idempotent retries, operator-visible failures and an age alarm for undelivered webhooks.
- Large. Budget all pools below the database limit with a reserve for migration and recovery. Share rate limits across instances, cap per-tenant provider concurrency, add cancellation deadlines and worker leases, then scale horizontally. Limit caching to static lookups or versioned summaries. Keep authorization, consent, available capacity and financial checks on the primary. Consider replicas for stale-tolerant reporting only after measuring contention.

The repository describes a free Render service and external Neon database. Sleep and cold starts interrupt in-process timers. The actual provider console, backup history, region, quotas, scheduler and recovery objectives were not verified. A paid always-on instance would reduce wake delay. The [illustrative cost model](../BUSINESS/PRICING-AND-UNIT-ECONOMICS.md) is no infrastructure change. Require a monitored scheduler, alert on queue age, test restoration to a separate database and check deployment secrets before any pilot.
