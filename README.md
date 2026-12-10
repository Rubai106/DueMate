# DueMate — real build (v0.19.0)

AI-powered trade-credit resolution for Bangladesh. Team SCREWERS · FinSphere · AI Builders Congress 2026.

**The proposition:** unpaid wholesale invoices become dated promises your retailers set themselves — confirmed by a Bangla AI call, verified by receipt. Distributors pay the subscription. Retailers pay nothing.

## What it does

Seven acts, all wired to the real database — Overview (one money strip: outstanding to chase, overdue, disputed-no-ask, promised, collected, needing attention), Add Records (khata photo → Tesseract OCR → human-confirmed rows, plus CSV), Call Queue (rules-engine ranking with reasons, Bangla AI call in the browser or on a real phone via Twilio, auto-call server with per-distributor windows), Ledger, Settlement (cash, bKash sandbox, simulated Stripe — labelled honestly, real payments only in the totals), Promises (Promise Lock, instalment plans, receipt history), Disputes (Dispute-First Gate: a dispute blocks calls and frees the weekly cap until resolved).

The rules are the product: **Promise Lock** (one weekly cap per retailer, shared across distributors, never shown as a number), **two-way promises** (a delivery delay moves the invoice and the promise date together), **Dispute-First Gate**, exact-amount payment matching, explainable prioritisation. Retailer identity is the canonical phone number: two shops sharing one number share one weekly cap, and a reassigned number inherits the old retailer's locked promises — creating a shop with a number another shop already uses shows a warning, never a block. Honest limit of the Lock: no response ever carries the cap, the locked total, or the remaining room as a number — but which options appear (pay in full / partial / instalments) depends on the room, so a distributor staging invoices of varying amounts could infer the room by presence or absence, including room consumed by another distributor's locks. The lock decision itself stays server-side and atomic; see DEPLOY.md, "Cap privacy". The AI talks; deterministic code decides — a promise locks only on the server, under the Lock, after a Bangla repeat-back and an unambiguous yes. Calls are default-deny: a shop with no call-permission record cannot be called. Retailers never sign in — they open their bills through a signed one-time link and confirm in Bangla (or English) on their own page. Every kept promise mints a PromiseProof receipt (`DM-` + 16 random characters, HMAC-SHA256) verifiable at `/receipts/verify`.

## Run it

```bash
npm install
# DATABASE_URL must point at a Postgres database first (see .env.example;
# `docker compose up -d` starts a local Postgres 16 for dev).
npm run migrate  # create the schema (also runs at server start)
npm run seed     # insert the labelled demo dataset
npm run build
npm run start    # http://localhost:3000
```

Demo checklist — the app runs without these, but each one silently fails on a fresh machine:

| Need | What to do | If missing |
| --- | --- | --- |
| Node ≥ 22 | `node --version` | `npm test` fails on Node 20 |
| Groq API key | Free key at console.groq.com → copy `.env.example` to `.env`, set `GROQ_API_KEY` | Live call returns 502 |
| Tesseract OCR | `apt-get install -y tesseract-ocr tesseract-ocr-ben` (Debian/Ubuntu) or `brew install tesseract tesseract-lang` (macOS) | Khata import returns 502 |
| Python 3 | `python3 --version` — the vendored gTTS runs through the interpreter | Voice replies have no audio |
| Staff accounts | Sign in at `/login` as the admin created from `DUEMATE_ADMIN_PASSWORD` at seed time (no default password — set the variable before the first seed) and change the password immediately; admins manage accounts at `/admin`. Demo staff (`demo-staff-d1` / `demo-staff-d2`) exist only when `DUEMATE_SEED_DEMO_STAFF=true` — demo databases only, never real ones. | Staff routes answer 401 until someone signs in |
| Twilio (real phone calls) | Twilio account → rent a number → set `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, `TWILIO_PHONE_NUMBER` (see DEPLOY.md) | "Call by phone" returns 503; the browser call still works |
| Public URL (real phone calls) | Deploy first (DEPLOY.md), then set `NEXT_PUBLIC_APP_URL` | Twilio cannot fetch call instructions or audio from localhost |

## Test it

```bash
npm test         # Promise Lock, two-way shift, dispute gate, matching, prioritisation, receipt hash, delivery rules, money guards, payment history, TwiML, phone-call gates, call log
```

## Deploy

See [DEPLOY.md](DEPLOY.md) — click-by-click Render deployment (one web service, one managed Postgres database, two processes), plus a `render.yaml` Blueprint. **Live payments wait for bKash merchant onboarding** — bKash is sandbox-only and Stripe is a labelled simulation. The Postgres move is done (v0.18.0). The live Render demo is currently suspended (503); see DEPLOY.md "Current status" before presenting any URL as live.

## Stack

Next.js 15 + TypeScript + Tailwind. Postgres via `pg` (`lib/db.ts` + `migrations/` — the schema lives in versioned migrations, applied by `npm run migrate`, the seed, and once at server start). Rules engine in `lib/rules.ts`. Groq Whisper (Bangla STT) + openai/gpt-oss-120b (conversation) + gTTS (Bangla voice, vendored under `vendor/`, run through the Python interpreter). Tesseract OCR for khata import. Twilio for real phone calls. three.js **r149, vendored at `public/three.min.js`** — never a CDN — for the one 3D job, the landing coin (WebGL with an inline-SVG fallback; it renders only on the landing page, never inside the dashboard).

## Honest gaps — read before demoing

- **No live deployment right now.** The Render demo is suspended (503); there is no live URL to verify against.
- **No real phone call has ever been placed.** The calling code is complete and tested, but Twilio, Vonage, Plivo and Sinch all failed signup from Bangladesh — the in-browser demo call is the only live voice path until a provider account exists.
- **No pilot, no real users, no measured impact.** Demo figures are seeded fixture data, labelled as such in the UI. Nothing in this repo is presented as real-user traction.
- **No gateway yet.** Live media-stream calls need the bridge on a host where its port is publicly reachable — unavailable on Render (Render routes only one public port); see DEPLOY.md. The Android-phone gateway integration waits on the owner-run phone proof of concept.
- **Bangla copy is unverified by a native speaker** (retailer page + AI disclosure wording) — every Bangla line is a draft until read by one.
- **Privacy:** voice and transcripts go to Groq (US); reply text goes to Google for speech. Service logs may be kept up to 30 days (per Groq's published docs; Zero Data Retention is not verified on the account). Call transcripts older than 90 days are scrubbed by the retention job; a retailer can delete their own sooner from their page.

## Docs

- [CHANGELOG.md](CHANGELOG.md) — version history, newest first.
- [DEPLOY.md](DEPLOY.md) — deployment, backup/restore, demo-day fallbacks.
- [docs/CALLING_API.md](docs/CALLING_API.md) — the calling endpoints, gates, and the honest gap.
- [docs/CALLING_DEMO_SCRIPT.md](docs/CALLING_DEMO_SCRIPT.md) — the demo call script.
- [CONGRESS/](CONGRESS/) — the Congress submission pack (one-page summary, demo video plan, lock-refusal demo, pitch rehearsal).
- [docs/POSTGRES_MIGRATION_PLAN.md](docs/POSTGRES_MIGRATION_PLAN.md) — the Postgres move, planned but not started (needs the owner's Neon account).
