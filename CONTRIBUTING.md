# Contributing to DueMate

DueMate is a receivables ledger for FMCG distributors (Bangladesh
first: BDT, Asia/Dhaka, Bangla + English). Money correctness and
honest product claims outrank feature count.

## Ground rules

- **Never fake it.** No sample data presented as real, no simulated
  integrations presented as live, no invented metrics, interviews, or
  partners. If something is not wired, the UI and docs say so.
- **The ledger is append-only in spirit.** Payments are verified by
  the owner, cash counts once confirmed, credit notes are not
  payments, and historical records keep immutable originals. Partner
  API keys are read-only and webhooks are outbound notifications —
  neither may write or control the ledger (see
  `docs/PARTNER-INTEGRATION.md`).
- **Tenant isolation everywhere.** Every staff/partner read scopes to
  one distributor. Another tenant's id answers 404 (or the same 401),
  never a hint that the row exists.
- **Money is integer + currency.** Ledger amounts are whole-taka
  integers; partner/API amounts are integer minor units (paisa) with
  an explicit currency (`lib/market.ts`). No floats for money, no FX
  conversion, no cross-currency totals. Only the BD market is
  enabled; other markets stay defined-but-disabled until a real
  ledger-currency story exists.
- **No secrets in the repo or in chat.** Keys are stored hashed,
  webhook secrets encrypted (`DUEMATE_PARTNER_SECRET_KEY`), sessions
  hashed. `.env` values never get committed, printed, or pasted.
- **Migrations are additive.** New tables/columns only; `down()`
  refuses for history-bearing migrations (rollback = restore from
  backup). Check the latest migration's format before adding one.

## Working on the code

- Stack: Next.js (App Router) + Postgres (`pg`), migrations via
  node-pg-migrate in `migrations/`, tests with the built-in node test
  runner in `tests/`.
- Tests need a dedicated local Postgres database named `duemate_test`
  (the harness refuses anything else) and run in isolated schemas:

  ```sh
  DATABASE_URL=postgresql://duemate@127.0.0.1:55432/duemate_test npm test
  npx tsc --noEmit
  ```

- Add tests with the change, named after the release/feature
  (e.g. `tests/partner-market-0231.test.ts`). Route handlers are
  imported directly under `node --test` via `tests/auth-hooks.mjs`.
- Keep diffs scoped: one concern per change, no drive-by refactors of
  the ledger paths, and update the relevant doc in `docs/` when
  behaviour or an integration contract changes.
- Bangla copy changes need a native-speaker read before they ship as
  final; flag unreviewed strings in the PR description.

## Pull requests

Describe what changed, what was tested (exact commands and results),
and what was **not** verified (e.g. "no live sender yet", "not tested
on a real phone"). A green claim must come from actually reading the
CI/test output, not from assuming it.
