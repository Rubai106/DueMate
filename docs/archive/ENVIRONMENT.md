# Environment variables

`lib/env-check.ts` validates these at boot. **Error** means a production boot is refused; **warning** means it is logged only. Messages name the variable and never print its value.

| Variable | Required | Checked at boot | Notes |
|---|---|---|---|
| `DATABASE_URL` | yes | error if missing, not a URL, or not `postgres://`/`postgresql://`; warning if a remote host has no `sslmode=require` | Use TLS to a remote database. |
| `RETAILER_LINK_SECRET` | yes in production | error if missing, under 32 characters, or equal to `RECEIPT_HMAC_SECRET` | Signs one-time retailer links. Use `openssl rand -hex 32`. |
| `RECEIPT_HMAC_SECRET` | yes in production | same | Signs receipts. When rotating, put the old value in `RECEIPT_PREVIOUS_KEYS` so old receipts still verify. |
| `RECEIPT_PREVIOUS_KEYS` | no | — | Comma-separated previous receipt secrets. |
| `DUEMATE_ADMIN_PASSWORD` | first boot only | — | Creates user `admin`, who must change the password on first sign-in. |
| `NEXT_PUBLIC_APP_URL` | recommended | error if set but not `https://` in production; warning if unset | Public address. |
| `DUEMATE_TRUSTED_PROXY_HOPS` | recommended | error if not a whole number; warning if unset in production | `0` with nothing in front of the app, `1` behind one proxy (e.g. Render). Login and signup rate limits key on the client address this produces. |
| `DUEMATE_SIGNUP_GLOBAL_HOURLY_CAP` | no | — | Default 60 signups per hour. |
| `DUEMATE_PLATFORM_ADMIN_USERNAMES` | no | — | Read by migration 0012 only. |
| `DUEMATE_DEMO_DATASET`, `DUEMATE_SEED_DEMO_STAFF` | **never in a real deployment** | error in production unless the database name ends in `_demo` (then a warning) | For disposable rehearsal databases only. |
| `DUEMATE_ALLOW_REAL_DISPATCH` | leave off | warning when on | Enables the frozen telephony. Needs the operator's explicit approval. |
| `DUEMATE_PG_POOL_MAX` | no | error if not a whole number | Default 10 connections per process. |
| `CALL_HOURS_START`, `CALL_HOURS_END` | no | error if not `HH:MM` | Telephony only. |
| `BKASH_USERNAME`, `BKASH_PASSWORD`, `BKASH_APP_KEY`, `BKASH_APP_SECRET` | optional | error if only some are set | Set all four or none. |
| `BKASH_SANDBOX` | no | warning when `false` with bKash configured | Defaults to sandbox. **Live bKash has not been demonstrated.** |
| `BKASH_CALLBACK_URL`, `BKASH_BASE_URL` | no | — | |
| `GROQ_API_KEY` | optional | — | Without it the AI line answers 502. The deterministic interpreter still decides every action. |
| `TWILIO_*`, `MEDIA_STREAM_URL`, `MEDIA_BRIDGE_PORT`, `AUTO_CALL_TICK_SECRET` | not used in this release | — | Telephony is frozen. Do not configure. |

Never commit a real `.env`, and never paste production values into issues, logs or chats. If a value has been exposed, rotate it.
