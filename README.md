# DueMate

**Trade-credit follow-up for FMCG distributors in Bangladesh, with Bangla-enabled retailer negotiation.** A distributor records retailers and unpaid invoices, sees who needs attention, phones or visits them, and records what happened. The retailer confirms any agreed terms on a private Bangla/English link — or, on a visit, staff record the retailer's answer in person with the retailer present (staff-attested), and every payment is verified before it counts. The retailer journey is Bangla with an English toggle. The staff dashboard is primarily English, and its Bangla copy is a draft that has not been independently reviewed.

**Release v0.28.0, 22 December 2026 — product readiness.** Migrations 0001–0042. Every page redesigned on one frame, calendar date fields everywhere, and corrections to promises, cash allocation, consent and sign-in found in a full audit. Report with before/after pictures: [evidence/final-product-audit](evidence/final-product-audit/README.md). Changes: [CHANGELOG.md](CHANGELOG.md).

**Release v0.27.0, 22 December 2026 — UI/UX refresh.** Presentation only: a light, consistent design system (tiles, cards, chips, icons, sentence-case labels that keep Bangla shaping intact) across the landing page, dashboard, retailer page and SR app, with no change to APIs, data, rules or permissions. Report: [docs/UIUX-REPORT-0270.md](docs/UIUX-REPORT-0270.md).

**Release v0.26.0, 20 December 2026.** Migrations 0001–0040. Full audit and redesign: the 13 reported defects are fixed and pinned by regression tests (honest Groq errors, opt-out enforced everywhere, review-and-confirm disputes, agreement receipts kept apart from dispute decisions, visible pending bKash, one contact window enforced on every contact route, reconciled allocations, invalid phones, copy-link confirmation, close-out periods, bKash wording, the queue order, one AI status), plus bugs found on the way (a corrected phone number no longer reads as an opt-out). Pages now lead with figures, status chips and cards instead of paragraphs. Merged to `main` via PR #53 (`eb504b5`) and live at the address below; CI is green. A post-merge blocker fix keeps a real retailer opt-out intact when staff correct the phone number (migration 0039 preserves the withdrawal instead of relabelling it). History: [CHANGELOG.md](CHANGELOG.md).

[![CI](https://github.com/Rubai106/DueMate/actions/workflows/ci.yml/badge.svg)](https://github.com/Rubai106/DueMate/actions/workflows/ci.yml)

**Live product:** https://duemate-5gbr.onrender.com. It runs on free-tier hosting, sleeps after about 15 minutes idle, and takes about a minute to wake. All of its data is synthetic.

## How a distributor uses it

The app has six destinations. Staff see four, accountants five, and the owner all six.

| | |
|---|---|
| **Today** | Where the money stands, every number defined and linked, and what needs a person today |
| **Retailers** | Find a retailer and open their profile; add or import retailers and invoices |
| **Follow-up** | Who to contact, in an explained order; call or visit; record what happened |
| **Agreements** | Proposals waiting for retailers, confirmed commitments, what we promised, disputes |
| **Money** | Verify and record payments, credit notes, ageing, close-out and export |
| **Settings** | Business details, the four setup steps, honest integration status, team |

The main workflow:
1. Add retailers and invoices.
2. **Follow-up → Who to contact** shows who to contact and why.
3. **Call retailer** opens your phone's dialler (`tel:`). Alternatively, record a shop visit.
4. Choose what happened from eight plain outcomes.
5. If terms were agreed, they become a **proposal**. The retailer confirms or declines it on their own link. On a visit, staff can instead record the retailer's answer in person with the retailer present, typing the amount on the staff device — that path is staff-attested: DueMate cannot verify who typed, so the retailer's own link is the stronger proof.
6. Cash staff report counts only when the owner verifies it.

Full guide: [docs/USER-GUIDE.md](docs/USER-GUIDE.md).

## What DueMate is not

- **No telephony.** DueMate places no calls and cannot see whether a call connected. Automated outbound calling is not offered, and the old telephony code is frozen and switched off.
- **Not a payment processor.** It holds no money. "Reported" cash is never counted until the owner verifies it. bKash runs in sandbox unless a merchant contract exists.
- **No credit score.** The follow-up order is explained on every row. A staff click alone never confirms a retailer's commitment: the retailer answers on their own link, or staff record the answer in person with the retailer present (staff-attested, typed amount required to confirm or decline). AI never decides anything financial.
- **Limits stay private.** There is no capacity-dependent offer list. The retailer's weekly limit is shared across distributors, and no figures are shown. A proposal is answered yes/no, with the reason if it is refused.

Rules enforced on the server and in the database:
- **Promise Lock:** a commitment must fit the balance, the retailer's limit and the dates, and is created only from the retailer's answer on their own link or a staff-attested in-person answer with the retailer present.
- **Dispute-first:** a disputed bill is not asked for.
- **Verification:** only the owner verifies cash.
- **Idempotency:** retried payments and commitments are saved once.
- **Audit:** financial and change logs are append-only.
- **Tenant isolation**, signed single-use retailer links, and session/CSRF protection.

Details: [docs/CALLING-AND-CONFIRMATION.md](docs/CALLING-AND-CONFIRMATION.md), [docs/SECURITY.md](docs/SECURITY.md).

**Optional AI.** It is off unless `GROQ_API_KEY` is set, and is used only in Follow-up → Practice (a browser practice conversation, clearly marked as practice). Audio starts off. When staff turn it on, voice clips go to Groq (US) for transcription. The chat model receives amounts, dates and scrubbed text only, never the shop name, invoice number or phone number.

## Run locally

Prerequisites: **Node.js 22+** and **PostgreSQL 16**.

```bash
npm ci
cp .env.example .env     # required: DATABASE_URL, RETAILER_LINK_SECRET, RECEIPT_HMAC_SECRET, DUEMATE_ADMIN_PASSWORD
npm run migrate && npm run seed
npm run doctor           # checks configuration; never prints a secret
npm run build && npm start   # http://localhost:3000, sign in as "admin"
```

`npm ci` fetches SheetJS 0.20.3 from the official CDN tarball pinned in `package.json`, so the host must be able to reach `cdn.sheetjs.com`. Configuration: [docs/CONFIGURATION.md](docs/CONFIGURATION.md). Deployment and upgrades: [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md).

## Tech stack

- Next.js 15 (App Router), React 19, TypeScript and Tailwind CSS, as a modular monolith. Financial rules live in `lib/`, routes in `app/`.
- PostgreSQL 16 via `pg`, with versioned additive migrations in `migrations/` (0001–0042).
- Optional Groq for speech-to-text and the practice conversation; Tesseract for khata photo OCR.
- The landing coin uses vendored three.js r149 (`public/three.min.js`), served locally, never a CDN.
- Docker; a Render Blueprint (`render.yaml`); health at `/api/health/ready`.

## Testing

```bash
DATABASE_URL=postgres://…/duemate_test npm test   # unit and database-backed suite; the database must be named duemate_test
npm run lint && npx tsc --noEmit && npm run build
node scripts/journeys-0260.mjs                    # 9 end-to-end browser journeys (119 checks) against a running disposable sample instance
```

CI (`.github/workflows/ci.yml`) runs lint and typecheck; migrations twice on a fresh PostgreSQL 16, checking that they are idempotent; the full suite (1,322 tests at v0.26.0) and the build; and the nine browser journeys (119 checks), cash-review and interaction checks. CI is green on `main`; in the local build sandbox 1,321 of 1,322 pass — the one failure is the SheetJS 0.20.3 pin, which that sandbox cannot fetch (see [docs/TESTING.md](docs/TESTING.md)).

Results and their honest scope: [docs/TESTING.md](docs/TESTING.md).

## Documentation

[User guide](docs/USER-GUIDE.md) · [Calling and confirmation](docs/CALLING-AND-CONFIRMATION.md) · [Configuration](docs/CONFIGURATION.md) · [Architecture](docs/ARCHITECTURE.md) · [Database](docs/DATABASE.md) · [Deployment](docs/DEPLOYMENT.md) · [API](docs/API.md) · [Security](docs/SECURITY.md) · [Testing](docs/TESTING.md) · [Known limitations](docs/KNOWN-LIMITATIONS.md) · [Simplification audit](docs/SIMPLIFICATION-AUDIT.md) · [Role guides](docs/guides/). Competition packet: [CONGRESS/](CONGRESS/one-page-summary.md). Older documents: [docs/archive/](docs/archive/README.md).

## Limitations

There is **no real-customer pilot**. There has been no independent external security assessment. Hosting is free-tier, not a production SLA. Bangla staff copy has not been reviewed. bKash is sandbox only. Calling is the native dialler only. Full list: [docs/KNOWN-LIMITATIONS.md](docs/KNOWN-LIMITATIONS.md).

Private project: no license is granted, and all rights are reserved.
