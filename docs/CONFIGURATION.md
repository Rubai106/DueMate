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
| `DUEMATE_ADMIN_PASSWORD` | First owner account (`admin`), used once by `npm run bootstrap` (the server also runs it at start) | No owner account is created |
| `DUEMATE_BUSINESS_NAME` | Optional: the name of the first account's own business, read once on an empty database | "My business"; change it in Settings |
| `DUEMATE_SUPPORT_CONTACT` | Optional: phone number or email shown to customers on the home page and Help | No contact is shown |
| `NEXT_PUBLIC_APP_URL` | Production only: the public `https://` address used in links | Production warns; a non-https value refuses to start |
| `DUEMATE_TRUSTED_PROXY_HOPS` | Production only: proxies in front of the app, for login rate limiting | Production warns |

## Contact hours

Staff may start a call, a visit or a bill link only inside the contact window. One value, used by every button and every server check:

1. the workspace's own setting — **Settings → Contact rules** (owner; opens 06:00–12:00, closes 18:00–23:00; every change is logged), else
2. `CALL_HOURS_START` / `CALL_HOURS_END` on the server (`HH:MM`, Bangladesh time; equal values such as `00:00`/`00:00` mean no daily limit — used by the test suite and CI), else
3. 09:00–20:00 Bangladesh time.

## Optional integrations

Nothing optional is needed for retailers, invoices, follow-up or payment verification. Settings shows each one honestly:

| State | Meaning |
|---|---|
| Not connected | Not set up; the feature is off |
| Connected, not tested | Credentials are set, but there is no record of it working yet |
| Test mode | Test payments; no real money |
| Active | There is recorded evidence it worked (a successful AI request in the last 30 days, or a verified live bKash payment) |
| Disabled | Deliberately off |
| Needs attention | Misconfigured, or its last request failed (the reason is named: rate limit, provider error, timeout, network) |
| Authentication failed | The provider rejected the key (HTTP 401/403) — replace the key and restart |

| Integration | Variables | Notes |
|---|---|---|
| AI assistance (Groq) | `GROQ_API_KEY` | Practice conversation, speech-to-text, and khata photos when staff press **Read with AI** (`GROQ_VISION_MODEL` overrides the model). Free tier at console.groq.com; paid use needs the owner's approval. Settings → AI assistance → **Test connection** sends one fixed ping. An invalid or expired key shows **Authentication failed** with the fix: add a fresh `GROQ_API_KEY` in Render → your service → Environment, then redeploy or restart, then **Retry test**. Rate limits (429), Groq outages (5xx), timeouts and network errors are named separately. Practice shows the same status |
| AI call to a test phone (off by default) | `AI_CALL_STATION_SECRET` | Sample workspaces only. 32+ characters, the same on the calling computer. Empty or shorter: the feature does not exist. See [Calling](CALLING-AND-CONFIRMATION.md#ai-call-sample-workspaces-only). |
| bKash | `BKASH_USERNAME`, `BKASH_PASSWORD`, `BKASH_APP_KEY`, `BKASH_APP_SECRET`, `BKASH_SANDBOX` | All four or none (half-configured refuses to start). Sandbox by default; live needs a merchant contract and one tested payment |
| Partner webhooks | `DUEMATE_PARTNER_SECRET_KEY` | 32-byte key that encrypts webhook secrets; without it, registration is refused |
| Phone calls | — | DueMate places none. `DUEMATE_ALLOW_REAL_DISPATCH` (frozen Twilio code) must stay off |

## Sample data only

`DUEMATE_DEMO_DATASET=true` and `DUEMATE_SEED_DEMO_STAFF=true` load sample data and sample logins. In production the server refuses to start with them unless the database name ends in `_demo`. Sample data shows a full-width "Sample data" banner on every screen.

## Errors at startup

In production the server checks the environment at boot (`lib/env-check.ts`). On an error it refuses to start, naming the variable and the fix, never the value, and points to this guide and `npm run doctor`. Outside production it only warns, so development and tests still run.
