# Changelog

The full history is in [../CHANGELOG.md](../CHANGELOG.md). Latest release:

## v0.24.0 — Complete product overhaul (19 Dec)

**Branch `claude/duemate-complete-overhaul`, not merged and not deployed.** Migration `0032_commitments_disputes_contact` is additive.

- **Commitment lifecycle.**
  - The stages are discussion → proposal → retailer confirmation → confirmed → due → kept or missed.
  - Staff (dashboard, Call Companion, instalment plans) now record *proposals*. Every Promise Lock rule is checked first, but nothing is locked.
  - Only the retailer confirms: on their link, or through the in-person read-back where they type their own yes. A database guard refuses any other path.
  - Staff may withdraw a proposal but never confirm one; trying returns 403.
  - New terms supersede the old proposal. Stale proposals expire.
- **Two-way commitments.** The distributor's own commitments (corrected invoice, credit note, replacement, collect returns, call-back, visit, statement) have an owner, a due date, a status and a reason to cancel or reschedule. They have an append-only history and are shown to the retailer.
- **Call Companion** replaces the conversation brief.
  - The flow is how → who → willing → disclose → outcome.
  - "On my phone" opens the user's own dialler (`tel:` +880). DueMate places no calls.
  - In-person and visit modes work without a phone number.
  - No account detail is shown or recorded before identity is verified. This is enforced in the UI, the server and a DB constraint.
  - There are 13 structured outcomes, including proposed, accepted, payment reported, contact preference changed and declined.
  - Pre-v0.24 "proposal" entries are labelled "Terms discussed … not a proposal".
- **Disputes as cases.**
  - References (DSP-000123); dispute types; full or partial amount, reported correctly in ageing and export.
  - Evidence from staff and retailer: notes and PNG/JPEG photos up to 2 MB.
  - An assigned reviewer. Decisions are made only by the owner or an accountant; if a reviewer is assigned, by that reviewer or the owner.
  - The outcome (upheld / partly upheld / not upheld / withdrawn) comes with a reason the retailer sees and can link a credit note.
  - Permanent event history. A reopened dispute links to the earlier case. Past decisions are listed on the page.
  - The disputes page is paged, and its policy panel is bounded.
- **Retailer profile** (`/dashboard/shops/:id`).
  - Contact status and preference.
  - Money split by certainty: verified, pending, credited, disputed, overdue, agreed.
  - Invoices, next steps, our commitments, and a timeline of every record on both sides.
- **Retailer page.** Bangla-first sections for answering proposals, for what the distributor has committed, and for the retailer's disputes, with decision, reason and an evidence form. Only retailer-safe fields are sent to the browser.
- **Engineering.**
  - ESLint 9 with `npm run lint`: 0 errors. It found a real NaN retry delay in speech synthesis, now fixed.
  - CI runs on pull requests to `main` and on pushes to `main`: lint, typecheck, migrations applied twice to a fresh DB, tests and build.
  - Migration inventory documented and tested ([DATABASE.md](DATABASE.md)).
  - Speech audio ids are HMAC-keyed with a private cache.
  - Interleaved before/after performance measurement (`scripts/perf-compare.mjs`).
  - 7 scripted browser journeys (`scripts/journeys-0240.mjs`).
- **Docs.** `docs/` now has PRODUCT-OVERVIEW, USER-GUIDE, ARCHITECTURE, DATABASE, API, SECURITY, TESTING, DEPLOYMENT, BUSINESS-MODEL, RESEARCH-AND-VALIDATION, CHANGELOG and KNOWN-LIMITATIONS.

