# Changelog

## v0.25.1 — bKash sandbox checkout in the demo workspace (20 Dec)

Migration `0034_demo_workspace_bkash` is additive: `distributors.is_demo` marks the seeded demo workspaces, so sandbox bKash checkout can create, settle and count there on the operational live database. Operational workspaces refuse sandbox payments with a clear reason; live payments never run in the demo workspace. Regression tests `tests/bkash-demo-workspace-0251.test.ts` (6).


The full history is in [../CHANGELOG.md](../CHANGELOG.md). Latest releases:

## v0.25.0 — Second overhaul: simplification and workflow reliability (19 Dec)

**Branch `overhaul/second-overhaul`, based on `main` at `a9267c3` (v0.24.0).** Migration `0033_follow_up_initiator_shop_changes` is additive. Audit: [docs/SIMPLIFICATION-AUDIT.md](SIMPLIFICATION-AUDIT.md).

- **Navigation.** 16 sidebar items became six destinations: Today, Retailers, Follow-up, Agreements, Money, Settings.
  - Related pages sit under each destination as tabs.
  - Each role sees only what it can use: staff 4, accountant 5, owner 6.
  - Old URLs redirect.
- **Today** replaces the Overview. It shows two things:
  - a money position in which every figure has a one-line definition and a link;
  - what needs a person today.
  
  The chart and repeated statistic cards are gone. A single definition (`lib/money.ts`) is shared with Retailers and the profile.
- **Retailers** replaces the Ledger: one table, with server search by name, phone or invoice. The **retailer profile** is the hub: actions, next step, invoices, agreements, disputes, payments, history and contact editing.
- **One follow-up workflow.** The queue went from 29,000 px to about 4,500 px at 260 cases, with one status and one action per row.
  - Each bill has a follow-up page: a brief, then each blocked reason named separately (no usable number, no permission, permission withdrawn, disputed, on hold, waiting for verification, contact policy, workspace restricted).
  - **Call retailer** (`tel:`) opens your own dialler. A short Bangla/English guide follows, then eight outcomes.
  - Shop visit and "They contacted us" are separate tabs.
- **Server-side contact rules.** These are now enforced on the server:
  - A call we start needs the retailer's permission.
  - A retailer who asked not to be contacted is not contacted, unless they start the conversation.
  - "Stop" is recorded as the retailer's own withdrawal.
- **In-person retailer answer (staff-attested).** The staff member hands over the device; terms are shown in Bangla and the amount must be typed to confirm or decline. This goes through the same decision function as their link, but DueMate cannot verify who typed — it is recorded under the staff member's name and is weaker evidence than the retailer's own link. The AI read-back was removed.
- **Practice.** The AI browser conversation and sample script moved to Follow-up → Practice (demo). On real data it can no longer create a commitment.
- **Payments page** reordered: verify first, then record against a bill, then cash with no bill. The self-linking card was removed.
- **Commitments page:**
  - proposals waiting, confirmed, missed, what we promised, deliveries, instalment plans, receipt history;
  - the staff proposal panel was removed (proposals come from a recorded conversation).
- **Retailer page.** Total owed comes first, then up to four labelled choices per bill. Four bills at 360 px went from 5,618 px to 2,849 px. The false "automated assistant calls you" wording was replaced with "DueMate never calls you".
- **Onboarding** has four steps: business details, retailers and invoices, team (optional), first contact. Team management moved into Settings.
- **Configuration.**
  - `.env.example` is split into required / optional / demo-only / advanced.
  - `npm run doctor` never prints values.
  - Settings shows each integration as not configured, configured but untested, sandbox, active (only with evidence), disabled, or needs attention.
- **Fixes found along the way:**
  - cash recorded against a bill was missing from the retailer profile's payments list;
  - an empty owner's name blocked saving business details;
  - the queue's collection-policy verdict was restored on the new pages.
- **CI.** Runs on every push. Migrations are checked twice on fresh PG16. A new job runs the 8 browser journeys (`scripts/journeys-0250.mjs`) against a built server.
- **Docs.** README rewritten. New CONFIGURATION, CALLING-AND-CONFIRMATION and SIMPLIFICATION-AUDIT. 16 outdated documents were archived to `docs/archive/`.
- **Removed UI:** PriorityQueue, ConversationReview, AutoCallLive, PhoneCallButton, LedgerCards, ContactCorrection and CopyHashButton. No table, record, audit rule or API route was removed.

## v0.24.0 — Complete product overhaul (19 Dec)

**Merged to `main` via PR #42 (`a9267c3`, with maintainer fix commits). On 19 December 2026 the public demo reported version 0.24.0 at `/api/health/ready`.** Migration `0032_commitments_disputes_contact` is additive.

- **Commitment lifecycle.**
  - The stages are discussion → proposal → retailer confirmation → confirmed → due → kept or missed.
  - Staff (dashboard, Call Companion, instalment plans) now record *proposals*. Every Promise Lock rule is checked first, but nothing is locked.
  - A commitment needs the retailer's answer: on their link, or staff-attested in person with the retailer present. A database guard refuses any other source.
  - Staff may withdraw a proposal; there is no staff confirm action and trying returns 403. (The in-person answer above is staff-attested, not proof of who typed.)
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

