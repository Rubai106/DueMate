# DueMate

**Trade-credit follow-up for FMCG distributors in Bangladesh, with Bangla-enabled retailer negotiation.** A distributor records retailers and unpaid invoices, sees who needs attention, phones or visits them, and records what happened. The retailer confirms any agreed terms on a private Bangla/English link — or, on a visit, staff record the retailer's answer in person with the retailer present (staff-attested), and every payment is verified before it counts. The retailer journey is Bangla with an English toggle. The staff dashboard is primarily English, and its Bangla copy is a draft that has not been independently reviewed.

**Reported is not received.** When a sales representative (SR) reports cash, the shop sees the same entry. The balance does not move until the owner confirms it. If the shop disagrees, the bill is paused and both accounts stand side by side.

| The shop sees what the SR reported | The owner sees both accounts |
|---|---|
| ![The shop's bill showing reported cash](docs/evidence/reported-cash/2a-shop-sees-reported-cash.png) | ![The owner's payment screen with both accounts](docs/evidence/reported-cash/3a-owner-both-accounts.png) |

**DueMate calls no real retailer. A free Bangla AI call works as a demonstration, on sample data, to our own test phone.** It asks again when an amount is unclear, instead of guessing.

**For judges:** [technical proof](docs/JUDGE-TECHNICAL-PROOF.md) · [impact and ethics](docs/IMPACT-AND-ETHICS.md) · [business and second country](docs/BUSINESS-MODEL.md) · [growing to 1,000 distributors](docs/SCALING.md) · [compared with others](RESEARCH/COMPETITOR-AND-PRIOR-ART.md#side-by-side) · [one-page summary](CONGRESS/one-page-summary.md)

Current release: v0.28.0, migrations 0001–0044. Changes: [CHANGELOG.md](CHANGELOG.md).

[![CI](https://github.com/Rubai106/DueMate/actions/workflows/ci.yml/badge.svg)](https://github.com/Rubai106/DueMate/actions/workflows/ci.yml)

**Live product:** https://duemate-5gbr.onrender.com. It runs on free-tier hosting, sleeps after about 15 minutes idle, and takes about a minute to wake. The first visit may show an error page; wait a minute and reload. All of its data is synthetic.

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

## What DueMate is not

- **No calls to real retailers.** Staff call from their own phone, and DueMate cannot see whether a call connected. The AI call is a demonstration only ([how it works](labs/ai-call/README.md)).
- **Not a payment processor.** It holds no money. "Reported" cash is never counted until the owner verifies it. bKash runs in sandbox unless a merchant contract exists.
- **No credit score.** The follow-up order is explained on every row. A staff click alone never confirms a retailer's commitment: the retailer answers on their own link, or staff record the answer in person with the retailer present (staff-attested, typed amount required to confirm or decline). AI never decides anything financial.
- **Limits stay private.** There is no capacity-dependent offer list. The retailer's weekly limit is shared across distributors only if the retailer agrees. Only the owner sees the figure; other staff do not. A proposal is answered yes/no, with the reason if it is refused.

Rules enforced on the server and in the database:
- **Promise Lock:** a commitment must fit the balance, the retailer's limit and the dates, and is created only from the retailer's answer on their own link or a staff-attested in-person answer with the retailer present.
- **Dispute-first:** a disputed bill is not asked for.
- **Verification:** only the owner verifies cash.
- **Idempotency:** retried payments and commitments are saved once.
- **Audit:** financial and change logs are append-only.
- **Tenant isolation**, signed single-use retailer links, and session/CSRF protection.

**Optional AI.** Groq is off unless `GROQ_API_KEY` is set, and is used only in Follow-up → Practice (a browser practice conversation, clearly marked as practice). The AI call demonstration uses Chrome's speech recognition instead, which sends the sound to Google. Audio starts off. When staff turn it on, voice clips go to Groq (US) for transcription. The chat model receives amounts, dates and scrubbed text only, never the shop name, invoice number or phone number.

## Run locally

Prerequisites: **Node.js 22+** and **PostgreSQL 16**.

```bash
npm ci
cp .env.example .env     # required: DATABASE_URL, RETAILER_LINK_SECRET, RECEIPT_HMAC_SECRET, DUEMATE_ADMIN_PASSWORD
npm run bootstrap        # creates the tables and the first account
npm run doctor           # checks configuration; never prints a secret
npm run build && npm start   # http://localhost:3000, sign in as "admin"
```

`npm ci` fetches SheetJS 0.20.3 from the official CDN tarball pinned in `package.json`, so the host must be able to reach `cdn.sheetjs.com`. Configuration: [docs/CONFIGURATION.md](docs/CONFIGURATION.md). Deployment and upgrades: [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md).

## Tech stack

- Next.js 15 (App Router), React 19, TypeScript and Tailwind CSS, as a modular monolith. Financial rules live in `lib/`, routes in `app/`.
- PostgreSQL 16 via `pg`, with versioned additive migrations in `migrations/` (0001–0044).
- Optional Groq for speech-to-text and the practice conversation; Tesseract for khata photo OCR.
- The landing coin uses vendored three.js r149 (`public/three.min.js`), served locally, never a CDN.
- Docker; a Render Blueprint (`render.yaml`); health at `/api/health/ready`.

## Testing

```bash
DATABASE_URL=postgres://…/duemate_test npm test   # unit and database-backed suite; the database must be named duemate_test
npm run lint && npx tsc --noEmit && npm run build
node scripts/journeys-0260.mjs                    # 9 end-to-end browser journeys against a running disposable sample instance
```

CI runs on every pull request to `main`: lint and types, migrations twice on an empty PostgreSQL 16, the full suite (over 1,500 tests), the AI call's voice rules, the build, and the browser checks. The badge above shows the result for `main`.

## Documentation

[User guide](docs/USER-GUIDE.md) · [Calling and confirmation](docs/CALLING-AND-CONFIRMATION.md) · [Configuration](docs/CONFIGURATION.md) · [Architecture](docs/ARCHITECTURE.md) · [Database](docs/DATABASE.md) · [Deployment](docs/DEPLOYMENT.md) · [API](docs/API.md) · [Security](docs/SECURITY.md) · [Testing](docs/TESTING.md) · [Known limitations](docs/KNOWN-LIMITATIONS.md) · [Simplification audit](docs/SIMPLIFICATION-AUDIT.md) · [Role guides](docs/guides/). Competition packet: [CONGRESS/](CONGRESS/one-page-summary.md). Older documents: [docs/archive/](docs/archive/README.md).

## Limitations

There is **no real-customer pilot**. There has been no independent external security assessment. Hosting is free-tier, not a production SLA. Bangla staff copy has not been reviewed. bKash is sandbox only. Real calls are made by people from their own phones. Full list: [docs/KNOWN-LIMITATIONS.md](docs/KNOWN-LIMITATIONS.md).

Private project: no license is granted, and all rights are reserved.
