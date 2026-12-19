# Dependency security audit — v0.22.5 (13 December 2026; still current for v0.23.11)

Current release v0.24.0 (product overhaul on v0.23.17; suite 1,180 tests; the live demo serves the last deployed release, which may lag v0.24.0 until deployed and verified). This audit record itself was not re-run for v0.24.0. The dependency set has not changed since the v0.22.2 audit below — `package-lock.json` is unchanged through v0.23.2 and only the version field in `package.json` moved (checked 14 December 2026) — so its findings stand for that lockfile; if v0.24.0 (or any later release) changes any dependency, re-run the audit before relying on it. the OSV check itself was last run for v0.22.2/v0.22.5, so re-run it before any dependency change. A free demo deployment is live (Render + external Neon); no external security assessment has been done.

**Important scope note:** this is a dependency advisory review, not an independent application penetration test. The external application-security assessment remains outstanding; its proposed [scope and acceptance criteria](../CONGRESS/evidence-closure/EXTERNAL-SECURITY-ASSESSMENT.md) are documented separately.

Scope: every package in `package-lock.json` (production and dev), checked
by exact name+version against the [OSV database](https://osv.dev)
(`POST https://api.osv.dev/v1/querybatch`, re-run 13 Dec 2026 for v0.22.2). `npm audit`
could not be used as the evidence source in the restricted local
environment (the registry audit endpoint is blocked there), and a green
build/test suite is not treated as security evidence anywhere in this
document. Re-run both `npm audit` and an OSV scan in CI before any
production deployment; scanner behaviour for the SheetJS tarball is
documented below so a false positive is not mistaken for a finding, or
vice versa.

## Result

| Tree | Packages checked | Packages with known advisories |
|---|---|---|
| v0.22.0 (`main` `1333148`) | 211 (106 production) | 2 — `xlsx@0.18.5`, `postcss@8.4.31` |
| v0.22.1 (`main` `ba06be8`, PR #10) | 202 (98 production) | 1 scanner hit — `xlsx@0.20.3`, a documented false positive (below); 0 actually-vulnerable packages |
| v0.22.2 (this change, OSV re-run 13 Dec 2026) | 202 (98 production) | Same single documented false positive; no new advisories; 0 actually-vulnerable packages |

The tree shrank because SheetJS 0.20.3 has **zero runtime
dependencies**; the old transitive set (`adler-32`, `cfb`, `codepage`,
`crc-32`, `frac`, `ssf`, `wmf`, `word`) is gone.

## Findings

### 1. `xlsx@0.18.5` — FIXED by replacing the distribution

| | |
|---|---|
| Advisories | CVE-2023-30533 / GHSA-4r6h-8v6p-xvw6 (prototype pollution reading crafted files; affected ≤ 0.19.2, **fixed 0.19.3**); CVE-2024-22363 / GHSA-5pgg-2g8v-p4x9 (ReDoS; affected ≤ 0.20.1, **fixed 0.20.2**) |
| Exposure in DueMate | Real: `app/ImportPanel.tsx` parses a user-selected workbook in the browser. This is exactly the crafted-file path both advisories describe. |
| Why not `npm update` | The npm registry copy of `xlsx` is frozen at 0.18.5 (2022); no patched release exists there, so `npm audit fix` has nothing to install. SheetJS publishes patched Community Edition builds only from its own CDN. |
| Fix | `package.json` pins the exact official tarball `https://cdn.sheetjs.com/xlsx-0.20.3/xlsx-0.20.3.tgz` (SheetJS CE 0.20.3, Apache-2.0, later than both fix versions). `package-lock.json` records `resolved` + sha512 `integrity`
`sha512-oLDq3jw7AcLqKWH2AhCpVTZl8mf6X2YReP+Neh0SJUzV/BdZYjth94tG5toiMB1PPrYtxOCfaoUCkvtuH+3AJA==`, and `npm ci` verifies the downloaded bytes against it (verified in this change). Same package name and `XLSX.read` API, so `.xlsx`/`.xls` import behaviour is preserved. |
| Alternatives considered | ExcelJS 4.4.0 — rejected: dormant since 2023, no `.xls` reading, and carries its own unpatched parser CVEs. `read-excel-file` — actively maintained, no known advisories, but `.xlsx`-only and a rewrite; noted as a future option, not the CVE fix. Unofficial npm republishes/forks of SheetJS — rejected on provenance. |
| Defence in depth | `lib/spreadsheetGuard.ts` bounds input before parsing: 5 MB file cap (CSV too), zip entry-count (512) and uncompressed-size (64 MB) caps from the `.xlsx` central directory, 10,000-row / 32-column caps, `sheetRows` parser bound, and only real `.xlsx` (zip) / `.xls` (OLE) containers reach the parser. v0.22.2 adds the server-side confirmation gate in `lib/importConfirmValidation.ts`: streamed 16 MiB body cap before JSON parsing, 10,000-row cap, strict field/type/length validation before any database write. Regression tests: `tests/spreadsheet-security-0221.test.ts` and `tests/import-confirm-security-0222.test.ts`. |
| Remaining risk | (a) The tarball resolves outside npm: no registry provenance; trust is HTTPS to the vendor CDN on first fetch, pinned thereafter by the lockfile hash. Vendoring the tarball into the repo is the stronger option if deploy egress to `cdn.sheetjs.com` is ever a concern. (b) SheetJS CE is in slow maintenance (0.20.3, July 2024, is the latest CE release); future fixes will again arrive via CDN with no Dependabot signal — **updates are manual**: watch the SheetJS tags and re-pin deliberately. Never let `npm audit fix --force` rewrite this back to a registry range. (c) Parsing is synchronous in the tab; there is no parse timeout because `XLSX.read` cannot be interrupted on the same thread — the size/dimension bounds are the isolation. |

**Scanner false positive (expected):** OSV still reports
GHSA-4r6h-8v6p-xvw6 and GHSA-5pgg-2g8v-p4x9 against `xlsx@0.20.3`
because the OSV records are npm-registry-scoped with an open-ended
range (`introduced: 0`, no `fixed` event; `last_known_affected_version_range: < 0.19.3`).
The installed 0.20.3 is past both upstream fix versions (0.19.3 /
0.20.2; SheetJS advisories at
`https://cdn.sheetjs.com/advisories/CVE-2023-30533` and
`https://cdn.sheetjs.com/advisories/CVE-2024-22363`). If a scanner
flags it, suppress **only** these two IDs for `xlsx` with this
justification linked — do not suppress the package wholesale.

### 2. `postcss@8.4.31` (transitive, via `next`) — FIXED by override

| | |
|---|---|
| Advisories | GHSA-qx2v-qp2m-jg93 (XSS via unescaped `</style>`, fixed 8.5.10); GHSA-6g55-p6wh-862q (arbitrary file read via `sourceMappingURL`, fixed 8.5.12); GHSA-r28c-9q8g-f849 (path traversal in source-map auto-loading, fixed 8.5.18); GHSA-fxqj-rqcc-2cmp (incomplete fix of the file-read, fixed 8.5.23) |
| Exposure in DueMate | Low: build-time only, processing DueMate's own CSS; no user-supplied CSS or source maps are parsed. Still removed rather than argued away. |
| Fix | Direct `postcss` devDependency raised to `^8.5.23` and an npm `overrides` entry (`"postcss": "$postcss"`) forces Next's bundled copy to the same patched line. Installed: `postcss@8.5.35` everywhere (`npm ls postcss` shows one deduped copy). Build and full suite re-verified with the override. |
| Remaining risk | A future Next release may expect its pinned PostCSS behaviour; the override is one line in `package.json` and should be re-checked (and dropped if Next ships ≥ 8.5.23 itself) on every Next upgrade. |

## Direct production dependencies (v0.22.2, exact installed versions)

| Package | Version | Known advisories at audit date |
|---|---|---|
| `next` | 15.5.29 | none (its bundled `postcss` was finding 2, above) |
| `react` / `react-dom` | 19.3.1 | none |
| `pg` | 8.23.1 | none |
| `qrcode` | 1.5.4 | none |
| `ws` | 8.23.1 | none |
| `xlsx` | 0.20.3 (SheetJS CDN tarball) | two OSV false positives, documented above; no actually-applicable advisory |

All other production and dev packages in the lockfile (202 total) were
checked the same way; none had an OSV advisory at audit date. "No
known advisory" is not proof of safety — it is the state of public
records on 13 Dec 2026, and the check should be re-run in CI on every
dependency change.

## Not covered by this audit

- Application-level security (see `CONGRESS/production-readiness/SECURITY-AUDIT.md`).
- The vendored browser asset `public/three.min.js` (three.js r149) and
  the Python vendor tree used for TTS — separate inventories, not in
  `package-lock.json`.
- Runtime/host hardening and secret rotation, which remain owner
  actions before deployment (see the deployment runbook).
