# DueMate

[![CI](https://github.com/Rubai106/DueMate/actions/workflows/ci.yml/badge.svg)](https://github.com/Rubai106/DueMate/actions/workflows/ci.yml)

**Trade-credit follow-up for FMCG distributors in Bangladesh, with Bangla-enabled retailer negotiation.** DueMate shows a distributor who owes what, who to contact today and why, and keeps one record that the owner, the sales representative (SR) and the shop all see.

**Live product:** https://duemate-5gbr.onrender.com

[User guide](docs/USER-GUIDE.md) · [Architecture](docs/ARCHITECTURE.md) · [CHANGELOG.md](CHANGELOG.md)

> The live site runs on free hosting and sleeps when idle. The first visit can take a minute; if you see an error page, wait and reload. All of its data is sample data.

![Today: what is owed, the next job, and the dates shops agreed to](docs/screenshots/today.png)

## The idea: reported is not received

An SR writes down cash at the counter. The shop sees that entry on its own private link straight away, but the balance does not move until the owner confirms the money. If the shop disagrees, the bill is paused and both accounts stand side by side.

| The shop, on its own phone | The owner, before confirming |
|---|---|
| ![The shop's bill showing reported cash](docs/evidence/reported-cash/2a-shop-sees-reported-cash.png) | ![Both accounts on the payment screen](docs/evidence/reported-cash/3a-owner-both-accounts.png) |

## What it does

| Part | What a person does there |
|---|---|
| **Today** | Sees the money owed, the first job to do, and the dates shops agreed to |
| **Retailers** | Finds a shop, opens its history, adds or imports shops and bills (Excel, CSV or a khata photo) |
| **Follow-up** | Sees who to contact in an explained order, records what happened, and reads the call history |
| **Agreements** | Follows proposals, agreed dates and disputes |
| **Money** | Confirms and records payments, credit notes, late bills, daily totals and exports |
| **Settings** | Business details, contact hours, team and connections |

SRs get a separate phone screen for their route. Shops need no account: they answer on a private link in Bangla or English.

## Rules the software enforces

- **Promise Lock.** A commitment must fit the balance, the retailer's limit and the dates. It comes only from the retailer's answer on their own link, or an in-person answer recorded by staff with the retailer present (staff-attested: DueMate cannot verify who typed, so the retailer's own link is the stronger proof).
- **Only the owner verifies cash**, and a disputed bill is not asked for.
- **Retries are safe.** Repeated payments and commitments are saved once; financial and change logs are append-only.
- **Limits stay private.** There is no capacity-dependent offer list; a proposal is answered yes/no, with the reason if refused.
- **No credit scores.** AI never decides anything financial.
- **Separate workspaces**, signed retailer links, contact hours and opt-outs, all checked on the server.

## Run locally

You need **Node.js 22+** and **PostgreSQL 16**.

```bash
npm ci
cp .env.example .env     # required: DATABASE_URL, RETAILER_LINK_SECRET, RECEIPT_HMAC_SECRET, DUEMATE_ADMIN_PASSWORD
npm run bootstrap        # creates the tables and the first account
npm run doctor           # checks the configuration; never prints a secret
npm run build && npm start   # http://localhost:3000, sign in as "admin"
```

`npm ci` downloads SheetJS from `cdn.sheetjs.com`. More: [configuration](docs/CONFIGURATION.md) and [deployment](docs/DEPLOYMENT.md).

## Technology

- **Application:** Next.js 15 (App Router), React 19, TypeScript, Tailwind CSS. Money rules live in `lib/`, screens and routes in `app/`.
- **Data:** PostgreSQL 16 through `pg`, with versioned migrations 0001–0044.
- **Optional AI:** Groq is off unless `GROQ_API_KEY` is set, and is used for the practice conversation and for reading khata photos when staff press “Read with AI”. Voice clips go to Groq (US) for transcription. The chat model receives amounts, dates and scrubbed text, never a shop name, invoice number or phone number.
- **Import:** a handwritten khata page is copied by a vision model on Groq's free plan; plain code checks every row's sum and the page total, and a person confirms before anything is saved. Without a key, Tesseract reads the photo on the server; Excel and CSV files are read with SheetJS.

## Testing

```bash
DATABASE_URL=postgres://…/duemate_test npm test   # the database must be named duemate_test
npm run lint && npx tsc --noEmit && npm run build
node scripts/journeys-0260.mjs                    # browser journeys against a running sample instance
```

Every pull request to `main` runs lint, types, migrations on an empty database, more than 1,500 tests, the build, browser checks and a backup drill. Details: [docs/TESTING.md](docs/TESTING.md).

## Documentation

| | |
|---|---|
| **Using it** | [User guide](docs/USER-GUIDE.md) · [Role guides](docs/guides/) · [Calling and confirmation](docs/CALLING-AND-CONFIRMATION.md) |
| **Building on it** | [Architecture](docs/ARCHITECTURE.md) · [API](docs/API.md) · [Database](docs/DATABASE.md) · [Security](docs/SECURITY.md) · [Scaling](docs/SCALING.md) |
| **For judges** | [Technical proof](docs/JUDGE-TECHNICAL-PROOF.md) · [Impact and ethics](docs/IMPACT-AND-ETHICS.md) · [Business model](docs/BUSINESS-MODEL.md) · [Compared with others](RESEARCH/COMPETITOR-AND-PRIOR-ART.md#side-by-side) · [One-page summary](CONGRESS/one-page-summary.md) |

## Status and limits

Current release: v0.28.0. There is **no real-customer pilot** and no independent security assessment yet. bKash is sandbox only. The staff dashboard is primarily English, and its Bangla has not been reviewed outside the team. Staff call from their own phones; the AI call works only as a demonstration, on sample data, to our own test phone ([how it works](labs/ai-call/README.md), [watch a recording](https://duemate-5gbr.onrender.com/docs#ai-call)). Full list: [known limitations](docs/KNOWN-LIMITATIONS.md).

Private project. No license is granted; all rights are reserved.
