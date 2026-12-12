# DueMate RC4 · v0.21.1 · 12 December 2026

> **Historical document (RC4, written 12 Dec 2026 before merge).** Its "based on 0d5273d / not pushed / no CI run" statements describe the branch at that time. RC4 was later merged to `main` as `f2bdd77` (PR #6) and GitHub Actions run #90 was reported green by the team. The current state, score and verification are in [`../final-audit/`](../final-audit/README.md).

Local release packet. Based on `main` 0d5273d (v0.21.0). Branch `improve/duemate-final-2026-12-14`. **Not pushed, merged or deployed.**

| Document | Purpose |
|---|---|
| [scorecard.md](scorecard.md) | Criterion-by-criterion evidence matrix; 66 → 72 on an **unverified proxy rubric**, and what blocks 85 |
| [security-report.md](security-report.md) | Defects S1–S8 found and fixed, gate coverage, remaining risks |
| [accessibility-report.md](accessibility-report.md) | What was actually checked and what was not |
| [competitor-matrix.md](competitor-matrix.md) / [.csv](competitor-matrix.csv) | Sourced, dated comparison (KarbarX, TallyKhata, status quo) |
| [cost-per-resolution.md](cost-per-resolution.md) / [economics-sources-rc4.csv](economics-sources-rc4.csv) | Attributable prices, calculator, blanks kept blank |
| [validation-packet.md](validation-packet.md) | Interview form, pricing script, pilot sheet, Bangla review, NRB record, evidence ladder |
| [heldout-preparation-guide.md](heldout-preparation-guide.md) | AI evaluation plan and held-out protocol |
| [pitch-script-3min.md](pitch-script-3min.md) | Time-coded 3:00 script and recording checklist |
| [submission-checklist.md](submission-checklist.md) | What the team must do before the deadline |
| [DueMate-RC4.pptx](DueMate-RC4.pptx) ([build-deck.py](build-deck.py)) | Six-slide deck from verified screenshots |
| [evidence/](evidence/) | Browser run, load profile, synthetic evaluation before and after fixes, screenshots |

## Verification (local, 12 Dec 2026)

- Node 22.23.5, PostgreSQL 16, Chrome headless, 2 vCPU / 7.8 GB VM.
- `npm test`: see the final counts in the handoff. The two preflight tests that call api.groq.com fail without network egress, exactly as on the untouched baseline.
- `npx tsc --noEmit`: clean. `npm run build`: clean (fonts are now self-hosted, so the build needs no network).
- `node scripts/browser-check-0211.mjs`: 58/58.
- `node scripts/evaluate-synthetic.mjs`: 0 unsafe acceptances, 0 missed stops (synthetic).
- `node scripts/evaluate-negotiation.mjs`: 32/32 (v1 regression set).

## How to reproduce

```
createdb duemate_test && createdb duemate_demo     # local, disposable
DATABASE_URL=postgres://…/duemate_test npm test
DATABASE_URL=postgres://…/duemate_demo DUEMATE_DEMO_DATASET=true DUEMATE_SEED_DEMO_STAFF=true \
  DUEMATE_ADMIN_PASSWORD=<local> RETAILER_LINK_SECRET=<hex> RECEIPT_HMAC_SECRET=<hex> npm run seed
npm run build && npm start -- -p 3432
BASE=http://localhost:3432 ADMIN_PW=<local> OUT=/tmp/ev node scripts/browser-check-0211.mjs
BASE=http://localhost:3432 node scripts/load-profile-0211.mjs
```
Use `localhost`, not `127.0.0.1`: retailer links redirect to the configured host, and the session cookie must match it.
