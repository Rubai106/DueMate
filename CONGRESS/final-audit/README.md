# DueMate — current state (v0.21.2, final audit, 12 December 2026)

Start here. Older packets (`CONGRESS/rc2`, `rc3`, `rc4`) are dated historical records.

| Document | Contents |
|---|---|
| [BASELINE.md](BASELINE.md) | Starting commit `f2bdd77`, architecture, findings with reproduction steps, initial score 50/90 |
| [ISSUES.md](ISSUES.md) | Every issue (B1–B21, R1–R5), severity, status, fix and test |
| [scorecard.md](scorecard.md) | Final 61/90 on the team's working rubric (not an official Congress sheet), with per-area deductions |
| [verification.md](verification.md) | Commands, counts, environment, browser and performance evidence, CI, limitations |
| [business-and-validation-gaps.md](business-and-validation-gaps.md) | What only interviews, a pilot, a Bangla reviewer and an NRB contributor can close |
| [release-notes.md](release-notes.md) | What changed and how it was verified |
| [evidence/](evidence/) | Browser run JSON and screenshots, large-ledger timings |

## What works today
Self-service trial workspace (30 days, 20 shops, 100 invoices, enforced on the server); platform approval with a recorded verification; staff invites; shops and invoices; khata import from CSV, XLSX or a photo (local OCR) with mandatory row checking; a retailer one-time link to confirm, dispute, decline, ask for a person, set a private weekly limit, or propose an amount and date with a read-back; owner-confirmed cash; bKash in sandbox with query-only verification; append-only historical reconciliation; follow-up queue; ledger search; pilot KPI report.

## What is off or simulated
Automated phone calls (code frozen; no call controls shown); live bKash merchant settlement (sandbox only); SMS/OTP (none — signup numbers are unverified until the DueMate team confirms them).

## What the AI does — and does not
- **Does:** phrase a clarifying reply in Bangla when DueMate's rules cannot read a typed turn; transcribe optional browser voice (Groq Whisper) for approved workspaces.
- **Does not:** decide any amount, date, refusal, dispute, commitment or payment. Those come from deterministic rules (`lib/browser-turns.ts`), the retailer's confirmation of the read-back, and PostgreSQL checks.

## Evidence classes
Deterministic regression (32/32) and the synthetic AI-written stress set (60 cases, 0 unsafe) are **not** accuracy figures. No independent held-out set, real-speech measurement, production latency, interviews, pilot or NRB contribution exists yet.
