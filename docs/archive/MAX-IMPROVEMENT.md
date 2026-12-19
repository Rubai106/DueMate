## v0.23.0 — Maximum defensible improvement (merged via PR #21; live as part of v0.23.1, `main` `c834740`)
- Historical Receivables Intelligence: immutable daily snapshots (opportunistic/API/CLI, gaps honest), trend, ageing movement, collection quality, promise/dispute ageing, searchable history on ageing page.
- Commercial: configurable plans/entitlements (trial 30d/20/100/20 preserved, pricing not set), actual Groq usage metering + versioned rate cards (unknown cost never zero), unit-economics/ROI simulator (assumptions labelled), close-out logic, complete workspace export with SHA-256 manifest.
- Responsible collections: central policy engine (no-contact/dispute/quiet-hours/frequency/cooldown), contact history, AI decision traces, provider payload allowlist.
- Migration 0021 additive; down() refuses — rollback by restore from backup.

See goal report max-improvement-report.md for evidence, limits, score.
