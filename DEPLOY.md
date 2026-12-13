# DueMate local release and operations · v0.22.4

Current deployment instructions: [docs/PRODUCTION-DEPLOYMENT.md](docs/PRODUCTION-DEPLOYMENT.md) and the [deployment runbook](CONGRESS/production-readiness/DEPLOYMENT-RUNBOOK.md). Historical packets: [RC2 report](CONGRESS/rc2/README.md) · [RC2 deployment notes](CONGRESS/rc2/deployment.md)

**Status on 13 December 2026.** Current release: v0.22.4 on `main` (`bb2923e`, PR #14, GitHub CI run #129: 966 tests passed, 0 failed, 0 skipped, hosted cash-allocation browser journey passed). **Deploy v0.22.4 or later, never v0.22.3 or earlier** — earlier builds reopen the legacy-allocation double-count hole. **Staging and production deployment have not yet been completed** and no authorized live URL has been verified. History: v0.22.1 security/deployment gate (PR #10, CI run #109, 941 tests); v0.22.2 server-side import-confirmation bounds (streamed body cap, 10,000-row cap, strict field validation before any database write); v0.22.3 split cash allocation (migration `0020_cash_split_allocations`, additive; apply migrations before exposing the updated Settlement UI) and hosted cash-review CI (PR #13, CI run #123, 962 tests); v0.22.4 closes the legacy-allocation double-count hole. Use [the release evidence](CONGRESS/evidence-register.md) for test dates and gaps.

### Separate the three databases

1. Install Node 22, PostgreSQL 16 and locked dependencies with `npm ci`. Supply `DATABASE_URL`, strong independent `RETAILER_LINK_SECRET` and `RECEIPT_HMAC_SECRET`, and the initial `DUEMATE_ADMIN_PASSWORD` in the environment. Use a secret manager for any future operational deployment. A password change is required on first administrator login.
2. Operational bootstrap uses `node --env-file-if-exists=.env scripts/bootstrap.mjs`. It migrates and provisions the administrator. Keep demo flags unset. `npm run migrate` also loads local .env. Platform-injected variables take precedence. Start with `npm run build` and `npm start` or the packaged server entry. Verify `/api/health/ready` returns 200 with `pendingMigrations: 0` before routing traffic (a failed boot migration is logged and the process keeps serving; readiness is the gate), then `/api/health`.
3. Tests require a dedicated local database named `duemate_test` and a role permitted to create the isolated test databases and schemas. Set the test process DATABASE_URL explicitly. Run `npm test` twice, `npx tsc --noEmit`, then `npm run build`. Install ffmpeg, Tesseract with ben/eng data, and Python for native checks.
4. A fresh local rehearsal database must end in `_demo`. Only for that owned database set `DUEMATE_DEMO_DATASET=true` and `DUEMATE_SEED_DEMO_STAFF=true`. Run `npm run seed`. After the database is marked disposable, `node scripts/reset-demo.mjs` rebuilds it. Demo staff credentials are demo-staff-d1/demo-d1-staff and demo-staff-d2/demo-d2-staff. Keep real provider credentials out of this process.
5. Start the built app on loopback port 3420. Open `/login`; sign in and choose Go to the dashboard. Run `npm run rehearse` in a second shell inheriting the demo environment. Set `DUEMATE_BROWSER` to an installed Chrome executable and `DUEMATE_REHEARSAL_URL` if the port differs. Reset before a new run. The rehearsal generates a temporary distributor-2 owner and disables it when finished. Run `node scripts/preflight.mjs` for configuration checks.

### Cap privacy and evidence

The response carries no capacity-dependent offer list. Rate limits constrain repeated probing. A yes/no answer still discloses whether a particular proposal fits. Model prompts and staff reports should never include another distributor’s commitments. Disabling new links uses `DUEMATE_DISABLE_LINKING=true`. The public verifier accepts `DM-` + 16 random characters for current references and preserves legacy formats. Keep signing keys stable and securely backed up. Historical verification after a key rotation requires retaining the applicable key or a separately reviewed migration.

### Operations and rollback

- Take an encrypted database backup and archive legacy private delivery attachments before any operational migration. Restore into an isolated database and compare invoice count, face value, allocations, historical receipt count, attachment bytes and verification results. New photo bytes live in PostgreSQL. Keep legacy files private until migrated and verified.
- Run `npm run audit:ledger` before approving a write rollout. It is a read-only impact preview. STRIPE_SIM rows stay visible for review and excluded from paid totals. A historic SETTLED record may need review. Preserve original postings. An authorized owner can reverse a qualifying allocation with a reason, then review the invoice and issue a corrected transaction.
- For an incident, stop accepting financial commands, freeze dispatch, checkpoint and retain the database and audit events. Turn off new linking and interactive simulation. The previous application can use unsafe pre-release ledger semantics, so restore **application and matching database snapshot** to a separate isolated instance before considering cutover. Reconcile post-snapshot events with the owner first. Never drop additive migrations to recover a live ledger.
- Retention records last success and counts in maintenance_runs. Check overdue cleanup, unmatched verification age, blocked contacts, failed commands, worker heartbeat and attachment retrieval. Agent speech, microphone, merchant settlement, container recovery, commercial carriers and an externally reachable deployment require independent checks. Keep real dispatch disabled pending authorization.

Historical local release candidate `41d235e78a50e4b0b7fdf1aa24881c731a21701a` (superseded; the v0.22.1 release on `main` is `ba06be8`, and v0.22.2 is the import-protection follow-up).


### Platform administration and signup controls (v0.21.1)

- **Before upgrading a database that already ran migration 0011:** 0011 made every existing `admin` a platform admin. Migration 0012 narrows that to the bootstrap account `admin` plus usernames in `DUEMATE_PLATFORM_ADMIN_USERNAMES` (read when the migration runs), and writes every retained or revoked flag to the append-only `platform_admin_audit`. Set the variable first if your platform operator is not `admin`.
- Grant or revoke later only with `node --env-file-if-exists=.env scripts/platform-admin.mjs grant|revoke <username> "<reason>"` (audited, refuses to remove the last platform admin). `list` shows the current holders.
- Approving a workspace requires a verification record (phone call-back, in person or trade document, plus a note). Signup numbers are unverified until then. A never-approved, unverified workspace's number can be released from the console so the real holder can register.
- Set `DUEMATE_TRUSTED_PROXY_HOPS` to the number of proxies in front of the app (1 for Render alone). With the wrong value the per-address signup limit keys on the proxy. `DUEMATE_SIGNUP_GLOBAL_HOURLY_CAP` (default 60) bounds total signups per hour.
- Migration 0013 makes invoice numbers unique per workspace, so two distributors can both use `INV-001`. It back-fills `invoices.distributor_id` from shops and cannot fail on existing data, because the old numbers were globally unique.
- Fonts are self-hosted from `app/fonts` (SIL OFL): `npm run build` no longer needs network access to Google Fonts.


### v0.21.2 operational notes

- Application connections run with `jit=off` and `statement_timeout=30000` (set in `lib/db.ts`). Do not re-enable JIT for the app: the ledger views' cost estimates cross the JIT threshold at a few thousand invoices and every read then pays ~0.5 s of compilation.
- Security headers come from `next.config.mjs`. If DueMate is ever embedded in another site, `frame-ancestors` must be changed deliberately.
- Phone-call controls appear only when `DUEMATE_ALLOW_REAL_DISPATCH=true` on a non-demo dataset — the same rule the middleware enforces.
- Pilot measurement: `node --env-file-if-exists=.env scripts/pilot-kpis.mjs <workspaceId> <from> <to>` (read-only; refuses a disposable demo dataset).
