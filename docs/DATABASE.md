# Database

PostgreSQL 16 (the version CI and the local suite run against; the live deployment uses Neon PostgreSQL). Access is through `pg` with parameterised SQL only; schema changes are versioned migrations in `migrations/` run by node-pg-migrate (`npm run migrate`, or at server start). Every migration is additive. **Never run `down()` against real data** — rollback is a restore from backup ([DEPLOYMENT.md](DEPLOYMENT.md#rollback)). Most migrations refuse `down()` outright. Eight older ones still have a working `down()` meant only for throwaway development databases: `0001`–`0003`, `0024`, `0025` and `0027`–`0029` (`0024`'s would remove snapshot immutability). The inventory test pins that list, so a new migration with a destructive `down()` fails the suite.

`tests/migration-inventory-0240.test.ts` fails if a migration file is missing from the table below, so this list cannot silently drift from `migrations/`. CI also applies every migration to an empty database twice (the second run must be a no-op) and checks that the number applied equals the number of files.

## Migration inventory

| Migration | Release | What it adds |
|---|---|---|
| `0001_initial_schema` | v0.18.0 | The full schema translated from the earlier SQLite design: shops, invoices, payments, promises, disputes, permissions, calls, receipts, users, sessions and more. |
| `0002_seed_distributors` | v0.18.0 | The two sample distributors that must exist before any shop (foreign key). Idempotent. |
| `0003_consent` | v0.19.0 | Strict, recorded retailer consent (version and timestamp) as the only authority for calls. |
| `0004_release_boundaries` | v0.20 | Retailer proposals, provider postings, payment environments, simulation previews, delivery photos, confirmation sources. Expansion only. |
| `0005_review_history` | v0.20 | Browser-negotiation confirmation state, allocation reversals, work-queue and open-dispute indexes. |
| `0006_fixture_and_audit` | v0.20 | Contact assignment and dataset settings; one active non-historical promise per invoice (unique index). |
| `0007_historical_review` | v0.20 | Historical cases, decisions and provider claims for legacy-payment review. |
| `0008_contact_corrections` | v0.20 | Corrections to a shop's contact details, kept as history. |
| `0009_reversal_followup` | v0.20 | Allocation reviews after a reversal. |
| `0010_historical_reconciliation` | v0.21.0 | Historical reconciliation (the "trapped settled invoice" fix). |
| `0011_registration_workspaces` | v0.21.0 | Self-serve registration: workspaces, trial limits, approval state. |
| `0012_platform_admin_and_identity` | v0.21.1 | Narrowed platform-admin grants with an append-only audit; unverified contact model; the shared `duemate_refuse_audit_change()` trigger. |
| `0013_invoice_number_per_workspace` | v0.21.1 | Invoice numbers unique per workspace. |
| `0014_login_attempts_per_client_ip` | v0.21.3 | Login lockout per (username, client IP). |
| `0015_invoice_adjustments` | v0.22.0 | Credit notes with approval workflow, append-only events, `credited_total` kept equal to approved notes at commit. |
| `0016_roles_routes_visits_imports` | v0.22.0 | Accountant and SR roles, routes, field visits, import batches. |
| `0017_shop_credit_limit` | v0.22.0 | Advisory per-shop credit limit. |
| `0018_pending_cash_index` | v0.22.0 | Index for the pending-cash lookup in the balance view (50k-invoice ageing from ~50 s to <1 s). |
| `0019_cash_assignments` | v0.22.x | Explicit owner assignment of cash to invoices; no backfill. |
| `0020_cash_split_allocations` | v0.22.3 | One confirmed cash receipt split across invoices, with remainder. |
| `0021_max_defensible_improvement` | v0.23.0 | Receivables snapshots, collection policy, plans and usage, close-out, workspace export. |
| `0022_partner_integrations` | v0.23.1 | Read-only partner API keys, signed webhook deliveries, onboarding funnel. |
| `0023_dispute_resolved_at` | v0.23.2 | Dispute resolution timestamp. |
| `0024_snapshot_immutability` | v0.23.x | Snapshots cannot be rewritten or deleted. |
| `0025_ai_usage_reservations` | v0.23.4 | Atomic AI-usage reservations against the monthly cap. |
| `0026_whole_workflow` | v0.23.5 | Held remainder in snapshots and other whole-workflow fixes. |
| `0027_snapshot_today_refresh` | v0.23.8 | Today's snapshot refreshes intraday; past days stay immutable. |
| `0028_scalability_indexes` | v0.23.12 | Hot-path indexes (sessions by token hash and others). |
| `0029_docs_settings` | v0.23.16 | `/docs` visibility and schedule. |
| `0030_follow_up` | v0.23.17 | Staff follow-up reports (`follow_up_reviews`), append-only. |
| `0031_dispute_decisions` | v0.23.17 | Permanent dispute decisions (`dispute_decisions`). |
| `0032_commitments_disputes_contact` | v0.24.0 | Commitment proposals (confirmed only by the retailer), distributor commitments with events, dispute reference / disputed amount / reviewer / opened-by / reopen link, dispute events and evidence, decision outcome and linked credit note, identity-first follow-up outcomes, contact preference. |
| `0033_follow_up_initiator_shop_changes` | v0.25.0 | `follow_up_reviews.initiated_by` (us / retailer — a conversation the retailer started needs no call permission); append-only `shop_changes` (retailer name and contact preference edits) and `workspace_changes` (business name and owner name edits). Additive; `down()` refuses. |
| `0034_demo_workspace_bkash` | v0.25.1 | `distributors.is_demo` (seeded sample workspaces only); sandbox bKash create/settle/count scoped to the sample workspace or a disposable dataset; attempt environment carried onto payments; `allocated_payments` view rescoped. Additive; `down()` refuses. |
| `0035_bkash_checkout_reuse` | v0.25.2 | `payment_attempts.bkash_url` (hosted-checkout URL stored on the attempt; an identical Pay retry returns the same open checkout instead of refusing on its own reservation). Additive; `down()` refuses. |
| `0036_sample_workspace_names` | v0.25.3 | Renames the seeded sample distributors to business-facing sample names (only the exact seeded names; owner-renamed workspaces untouched). Additive; `down()` refuses. |
| `0037_shop_change_route` | v0.25.8 | `shop_changes` route-move events for the complete shop record. Additive; `down()` refuses. |
| `0038_contact_window_and_ai_errors` | v0.26.0 | `workspace_changes` may record `contact_window` edits (owner-set contact hours, append-only); `provider_usage_events.error_kind` records why an AI request failed (auth, rate_limit, server, network, timeout, bad_response, not_configured) so Settings and Practice show the same state. Additive; `down()` refuses. |
| `0039_phone_change_is_not_opt_out` | v0.26.0 | The phone-change trigger now ends call permission as `contact-change` ("no permission for the new number yet") instead of keeping the retailer channel, which every screen read as "the retailer asked not to be contacted". Rows the trigger had already turned off are relabelled — matched exactly by `withdrawn_at` = the previous contact assignment's `valid_until`; each relabel is recorded in `consent_events`. A real retailer withdrawal is preserved, never relabelled: the trigger leaves an opted-out retailer (`calls_allowed=false` on a retailer channel) opted out across a phone correction, and the backfill skips any shop whose consent history shows a retailer refusal before the trigger's timestamp. `down()` refuses. |

| `0040_visit_outcome_discussed` | v0.26.2 | `field_visits` outcome check widened with `discussed` (talked, no amount or date) so Routes shows that label instead of "Other". Additive; `down()` refuses. |
| `0041_promise_money_links` | v0.28.0 | `promises.kept_at` (when verified money closed the promise; the coverage calculation replays which money kept which promise); `allocation_reviews.remainder_choice` / `remainder_payment` (what the owner said about reversed cash not re-applied, and the unallocated receipt an explicit "received" created); `payments.paid_at` defaults to the Dhaka business date instead of the UTC date. No existing row is rewritten; `down()` refuses. |
| `0042_consent_evidence_and_visit_keys` | v0.28.0 | `consent_events.evidence` keeps what staff wrote when they recorded that a retailer agreed (`record_consent_event()` reads it from the transaction setting `duemate.consent_evidence`); an index for the last thing a retailer said; `shops.contact_note` may hold 300 characters, the limit the forms already used; `field_visits.request_key` (unique per workspace and recorder) so a retried SR visit is not saved twice. No existing row is rewritten; `down()` refuses. |
| `0043_ai_calls` | unreleased | One new table, `ai_calls`: each automated test call, its status, what was heard and the staff decision. One active call per retailer (unique index). A guard trigger refuses deletion, a second result, a changed decision and dialling again. Additive; `down()` refuses. |
| `0044_password_reset_links` | unreleased | One new table, `password_reset_links`: who made a new-password link, for which account, why, and when it was used. Only the hash of the link is stored. One open link per account; a guard trigger refuses deletion and reuse. Additive; `down()` refuses. |
| `0045_shop_address` | unreleased | One nullable column, `shops.address`; `shop_changes` also accepts `address`. |

## Core model

- **Balances are derived, never typed.** `invoice_financial_state` (a view) computes, per invoice: face value, verified allocations (`allocated_payments`), approved credit notes (`credited_total`), pending cash, pending credit notes, written-off and the collectible remainder. Status decides what is collectible: only `OPEN` invoices are collectible; `DISPUTED`, held and review states are reported separately.
- **History is append-only.** Payments, allocations and reversals, credit-note events, dispute events, evidence and decisions, follow-up reports, distributor-commitment events, field visits, import batches, snapshots, platform-admin audit: `UPDATE`/`DELETE` are refused by triggers. Records that do change state (commitment proposals, distributor commitments, credit notes) have guard triggers that freeze their terms and allow each decision once.
- **Tenant key:** `distributor_id` on shops, invoices and every newer table; every query filters by it. Same-workspace triggers protect cross-table links (routes and their SR, shops and their route).
- **Promise Lock in the database:** one active non-historical promise per invoice (unique index); a commitment proposal can only become `confirmed` with a promise and a retailer confirmation source (`retailer-link` or `retailer-in-person`) — enforced by `commitment_proposal_guard`.
- **Identity first:** `follow_up_identity_first` refuses an account-specific follow-up outcome recorded without a verified identity.

## Backup and restore

See [DEPLOYMENT.md](DEPLOYMENT.md#backup-and-restore) and `npm run drill:backup` (disposable local databases only).
