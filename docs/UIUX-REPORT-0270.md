# DueMate v0.27.0 — UI/UX refresh: design, functionality-preservation and test report

> Superseded by v0.28.0: [final product audit](../evidence/final-product-audit/README.md). Kept as the record of v0.27.0.

Branch `design/uiux-refresh-0270`, based on `main` at `35fb607` (v0.26.2 + "Docs footer link", PR #57) — the latest `main` when this work started (22 December 2026, read-only clone). Open pull requests could **not** be listed: the GitHub API refused this session (see "GitHub and deployment" below).

**Scope kept:** presentation only. No API route, server action, migration, schema, permission, contact rule, consent rule, payment/allocation rule, calculation, integration, environment setting or route path changed. No dependency was added. The only file outside `app/`, `tailwind.config.ts` and docs/tests/scripts that changed is `lib/ui.ts`, and only its class strings (see §4).

---

## 1. Design system (shared, every page)

| Piece | Before (v0.26.2) | After (v0.27.0) |
|---|---|---|
| Palette (`tailwind.config.ts`, `app/globals.css`) | Warm paper `#f7f4ec` page, cream `#fffdf8` cards, accent `#17603c` | Light neutral page `#f4f6f5`, white cards, one restrained teal-green accent `#136a4f`, ink `#14201a`. Token **names** unchanged, so every existing class follows. Muted text measured at 6.38:1 (cards) and 5.87:1 (page) — AA, asserted in `tests/focus-rings-targets-0160` from the config itself. |
| Elevation | Borders only | Borders plus one soft `shadow-card` token on cards and tiles (no blur, no glow). |
| Labels / eyebrows | About 75 labels in forced UPPERCASE with 0.08–0.3em letter-spacing (mono 10–11px) | Sentence case, no letter-spacing, readable size. Letter-spacing breaks Bangla shaping, so it is gone from every label that can carry Bangla. |
| Icons | None | `app/dashboard/icons.tsx`: 25 inline SVG icons, no library. Always next to a text label and `aria-hidden`, so they never carry meaning alone. |
| Kit (`app/dashboard/kit.tsx`) | PageHeader, StatTile, Card, Chip, Notice, ActionLink, Facts, Empty | Same components, refined: StatTile takes an optional icon badge tinted by tone; Chip has a leading mark whose **shape** differs by tone (dot, diamond, bar, ring), so status never relies on colour alone; Card gets the shared elevation. New: `Disclosure` (secondary explanation, collapsed, text stays on the page), `SectionLabel`, shared table classes (`tableCls`, `thCls`, `tdCls`, `moneyCls` — right-aligned tabular figures). |
| Shared atoms (`lib/ui.ts`) | `cardCls` 16px radius; buttons without fixed height | `cardCls` 12px radius + shared elevation (same as kit Card); primary button `inline-flex min-h-10`, semibold; ghost button on a white surface. Focus ring and grey-disabled rules unchanged. |
| Wordmark | Text "DueMate" in six different sizes | `app/Wordmark.tsx`: the "D" mark + Due·Mate, used on sign-in, register, invite, receipts, legal pages, 404; the same mark in the sidebar, landing, retailer page and SR app. |
| Shell | Sidebar of six text links; counts on the same line (clipped "1 human review"); tall top bar | Sidebar with an icon per destination, the count on its own line under the label, active state as a tinted pill, workspace/setup as a small card with a progress bar. Top bar on white; "Assigned to you (N)" and "Human review (N)" as pills (human review in the stop tone, not the brand colour); avatar initial beside the signed-in name. Sample-data banner is still full width on every screen, one line shorter. Section tabs keep their routes, with the active tab in the accent colour. |

## 2. Pages redesigned and where text was reduced

| Area | What changed (presentation only) |
|---|---|
| **Landing** (`app/page.tsx`) | Two-column hero: the one-sentence proposition, two actions (Create your workspace, Sign in) and the who-pays line; beside it a card with the **four money states DueMate keeps apart** (Proposed → Confirmed commitment → Reported cash → Verified payment). Who-uses, how-it-works and essentials are icon cards (shortened copy, same claims). Trust section: two cards with ✓ / × lists. Capability status: rows with worded chips (Open during the trial / Practice only… / After approval; sandbox only / Not offered / Not yet available) — every limitation kept word for word. Trial terms as four tiles plus four notes; the pricing statement moved inside that card. Final CTA as one dark band. **Removed duplicates:** the hero's third button "See how it works" (the nav has "How it works") and the footer's "Create your workspace" (the nav, hero and final band have it). No logos, testimonials, prices or numbers were invented; the only record shown is still the real demo-seed receipt, on demo data only. |
| **Sign in / Register / Invite / 404 / Legal / Receipt check** | Shared wordmark; register's trial terms as three chips with the two limitations kept in words. |
| **Today** | Four tiles with icons (Outstanding, Overdue, Verified in month, Commitments due); Needs-action rows with a status mark; cards no longer stretch to equal height (no large empty areas). Same figures, same links. |
| **Retailers / Who to contact** | Tile icons. Queue list gets column headings on wide screens; group headings stronger; same grouping, order, ranks and rule text. |
| **Retailer profile** | Shop avatar + name; tile icons; **jump links** (Invoices · Payments · Agreements · Disputes · Activity · Contact) to the existing sections — anchors only, no new behaviour; invoice table tighter on phones so the status chip is not clipped. Restriction notices unchanged and still above the figures. |
| **Follow-up workflow** | Header shows the bill's open amount; the "for you" brief as label/value tiles (same facts, same order); the four separate actions as a numbered step strip (same words); contact tabs as a segmented control (same `role="tab"`/`aria-selected`); guide card restyled. Every validation, action and the native-dialler wording unchanged. |
| **Commitments** | New page header and four count tiles (waiting for the retailer, confirmed, missed, what we promised) linking to their sections; the long intro (Lock privacy, owner-only limit) moved into a "How commitments and the weekly limit work" disclosure — text unchanged; every section is a card. |
| **Disputes** | Inherits the system (cards, chips, sentence-case labels); decision form and confirmation steps unchanged. |
| **Money · Payments** | Tile icons; "Confirmed cash awaiting allocation" with an *Unallocated — reduces no bill* chip and rows showing shop / receipt / unallocated amount; the reported→verified rule as a one-line chip flow; bKash sandbox as a chip; bKash reconciliation, payments on record and simulated payments as cards; payment state as kit chips (Recorded / Confirmed / Matched / Settled / Reversed); the state legend in a disclosure. Block titles are real headings; the three block explanations cut to one sentence each (the "note only, never marks anything paid" and "owner must confirm" statements kept). |
| **Credit notes / Ageing / Close-out / Balance explanation / Impact / Plan / Partner / Routes / Add records / Settings / Team / Practice** | Same system through the shared tokens, kit, labels and cards. Credit-note figures as tiles; ageing's long counting rules moved to a "What is counted where" disclosure with a one-line summary above it. |
| **Retailer page (Bangla-first)** | One column, one width (sections no longer alternate between two widths); identity and language toggle on one row; total owed as a tile; bill status as a readable chip instead of 10px text; the toggle, forms, dispute and promise steps unchanged. Bangla renders without letter-spacing. |
| **SR field app** | Wordmark; the "cash is not counted until the owner confirms" rule as a chip; shop rows with icon, days-late line in the stop colour, amount and a chevron (same button, same `aria-expanded`). |

## 3. Responsive and accessibility

* Captured and reviewed at 1440, 1280, 820, 390 and 360 px: 39 page states × 5 widths = 195 screenshots (plus 196 before). **No horizontal overflow on any page at any width**, before or after (automated check in the screenshot run and in `scripts/uiux-check-0270.mjs`).
* Fixed while reviewing: sidebar counts overlapping their labels at desktop width; Today cards stretching into empty space; shop invoice status chip clipped at 390 px; retailer page sections at two different widths.
* Status never depends on colour alone (chip shapes + words); icons are decorative and hidden from assistive tech; headings: one `h1` per page (Commitments now renders its own `h1` and hides the TopBar's sr-only one); tap targets kept at 44px where tests pin them; muted-text contrast measured from the tokens.

## 4. Functionality preservation

**How it was verified**

1. **Inventory diff, `main` vs branch** (`/home/claude/tools/inventory27.py`, run over all 88 tracked UI files): every `onClick/onSubmit/onChange/…` handler, `fetch()` target, form `action`/`method`, input `name`, ARIA `role`, `type` and `disabled={…}` condition is **identical** in all 88 files. Link targets differ only by: (a) new in-page anchors (`#invoices`… on the shop page, `#proposals/#confirmed/#ours` on Commitments tiles); (b) the home link on sign-in/register/invite/legal/404 now rendered by the shared `Wordmark` (still `href="/"`); (c) the two duplicate landing links listed in §2.
2. **Non-UI diff audit:** `git diff main -- lib app/api migrations server middleware.ts instrumentation.ts prisma gateway next.config.mjs package.json(dependencies) render.yaml Dockerfile .github` → only `lib/ui.ts` class strings and the package `version` field (0.26.2 → 0.27.0, lockfile root aligned). `app/retailer/link/route.ts` was deliberately left unchanged (see `UIUX_FOLLOW_UP_ISSUES.md` #1).
3. **Behavioural runs** — the existing suites below, plus a new interaction check `scripts/uiux-check-0270.mjs` for the controls that moved or were restyled.

**Interactions verified in a browser (branch build, disposable `_demo` data)**

| Interaction | How |
|---|---|
| Landing CTAs, footer links | uiux-check: hrefs read from the page |
| Sidebar destinations + section tabs | uiux-check: six destinations and routes; Money → Payments; tab → Credit notes |
| Disclosures keep their text | uiux-check: "How allocation works", payment-state legend |
| Shop jump links | uiux-check: six links, each with exactly one target |
| Queue → follow-up | uiux-check: Follow up opens that bill |
| Follow-up tabs, call link, outcome, save | uiux-check: 3 tabs, `aria-selected` switches, `tel:` link (not followed), Save disabled → enabled → POST `/api/follow-up` 201 |
| Retailer link + language toggle | uiux-check: link opens, Bangla default, English toggle |
| Search/filters, proposals, retailer confirm/dispute, opt-out, contact hours, queue order, close-out refusal, copy-link, cash recording | `journeys-0260.mjs` (109 checks) |
| Cash allocation (accountant preview, owner keyboard allocation, split with remainder, reversal), seven widths | `cash-review.mjs` |
| Role pages, plan administration, no page errors | `browser-check-interactions.mjs` (20) and `browser-check-hardening.mjs` (40) |

**Not verified / disclosed**

* The journeys' call-only checks were skipped in both runs (night-time Dhaka window — `UIUX_FOLLOW_UP_ISSUES.md` #3); the call UI path was verified by `uiux-check-0270.mjs` instead.
* Platform-admin console (`/admin` → Workspace console) and invite acceptance were not exercised in a browser; their markup changed only by the global label pass (uppercase/tracking removed) and the shared wordmark on `/invite`.
* No production or live check: the deployed site was not touched or fetched.

## 5. Test results (exact)

All runs local, against disposable PostgreSQL 16 databases with synthetic data.

| Check | `main` 35fb607 (baseline) | Branch (v0.27.0) |
|---|---|---|
| `npm test` | 1,340 tests: 1,339 pass, 1 fail, 0 skipped | 1,340 tests: **1,339 pass, 1 fail**, 0 skipped |
| — the one failure | SheetJS 0.20.3 CDN pin (sandbox cannot fetch cdn.sheetjs.com; environmental) | same, unchanged |
| `npx tsc --noEmit` | pass | **pass** |
| `npm run lint` | 0 errors, 428 warnings | **0 errors, 428 warnings** |
| `npm run build` | pass | **pass** |
| `scripts/journeys-0260.mjs` | 109 checks, 0 failed (1 time-gated skip) | **109 checks, 0 failed** (same skip) |
| `scripts/cash-review.mjs` | pass (3 journeys) | **pass** (3 journeys) |
| `scripts/browser-check-interactions.mjs` | 20/20 | **20/20** |
| `scripts/browser-check-hardening.mjs` (after first-run password change) | 40/40 | **40/40** |
| `scripts/uiux-check-0270.mjs` (new) | — | **26/26** |
| `scripts/journeys-0250.mjs` (superseded) | 3 checks, 1 failed (pre-existing) | same, unchanged |
| Screenshot run (39 states × 5 widths) | 195 × 200/404-as-designed, 0 overflow | 195 × 200/404-as-designed, **0 overflow** |

Tests changed (intent kept, each commented "v0.27.0"): `focus-rings-targets-0160` (ring offset is the new page colour; contrast now **measured from the config tokens** instead of hard-coded hexes, with an added page-background check), `visual-vault-0160` (card radius 12px and only the shared soft elevation allowed; body background is the new page colour), `e2e-fixes-0262-wording` (package version 0.27.0; the v0.26.2 changelog assertions unchanged). One journey check was re-anchored: `journeys-0260` journey 9 matched the queue's group headings by their CSS-uppercased text; it now reads the list's own group headings (exact labels, same order and membership assertions — stricter than before, since the summary tiles above use the same words). No test was deleted, skipped or weakened.

## 6. GitHub and deployment

* **Branch:** `design/uiux-refresh-0270` (local). **PR / CI / merge / deploy: not done — blocked.** This session's GitHub access is read-only: `add_repo` with push access answered "link your GitHub account … https://claude.ai/customize/connectors/integration-github", and the GitHub REST API refused the repository. No production database, Render setting or live page was touched.
* To publish: apply the bundle, push, open a PR and let CI run before merging (commands in the delivery message).
