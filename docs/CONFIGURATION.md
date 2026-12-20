# Configuration

Configuration lives in environment variables (`.env` locally; your host's settings in production). [.env.example](../.env.example) lists every variable, grouped, with no values. Check a setup with:

```bash
npm run doctor
```

It validates every setting by name, connects to the database and counts unapplied migrations. It never prints a value, and makes no network call except to `DATABASE_URL`. It exits with 1 when a required item needs attention. The owner sees the same check in **Settings → Setup & integrations**.

## Required

| Variable | Purpose | If missing |
|---|---|---|
| `DATABASE_URL` | PostgreSQL 16 connection string | The app cannot start |
| `RETAILER_LINK_SECRET` | Signs retailers' one-time bill links (`openssl rand -hex 32`) | Production refuses to start; locally, links stop working on restart |
| `RECEIPT_HMAC_SECRET` | Signs receipts anyone can verify; must differ from the link secret | Same |
| `DUEMATE_ADMIN_PASSWORD` | First owner account (`admin`), used once by `npm run seed` | No owner account is created |
| `NEXT_PUBLIC_APP_URL` | Production only: the public `https://` address used in links | Production warns; a non-https value refuses to start |
| `DUEMATE_TRUSTED_PROXY_HOPS` | Production only: proxies in front of the app, for login rate limiting | Production warns |

## Optional integrations

Nothing optional is needed for retailers, invoices, follow-up or payment verification. Settings shows each one honestly:

| State | Meaning |
|---|---|
| Not configured | Not set up; the feature is off |
| Configured, untested | Credentials are set, but there is no record of it working yet |
| Sandbox | Test mode; no real money |
| Active | There is recorded evidence it worked (a successful AI request in the last 30 days, or a verified live bKash payment) |
| Disabled | Deliberately off |
| Needs attention | Misconfigured, or its last request failed |

| Integration | Variables | Notes |
|---|---|---|
| AI assistance (Groq) | `GROQ_API_KEY` | Practice conversation and speech-to-text only. Free tier at console.groq.com; paid use needs the owner's approval |
| bKash | `BKASH_USERNAME`, `BKASH_PASSWORD`, `BKASH_APP_KEY`, `BKASH_APP_SECRET`, `BKASH_SANDBOX` | All four or none (half-configured refuses to start). Sandbox by default; live needs a merchant contract and one tested payment |
| Partner webhooks | `DUEMATE_PARTNER_SECRET_KEY` | 32-byte key that encrypts webhook secrets; without it, registration is refused |
| Phone calls | — | DueMate places none. `DUEMATE_ALLOW_REAL_DISPATCH` (frozen Twilio code) must stay off |

## Sample data only

`DUEMATE_DEMO_DATASET=true` and `DUEMATE_SEED_DEMO_STAFF=true` load sample data and sample logins. In production the server refuses to start with them unless the database name ends in `_demo`. Sample data shows a full-width "Sample data" banner on every screen.

## Errors at startup

In production the server checks the environment at boot (`lib/env-check.ts`). On an error it refuses to start, naming the variable and the fix, never the value, and points to this guide and `npm run doctor`. Outside production it only warns, so development and tests still run.
