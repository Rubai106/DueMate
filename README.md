# DueMate — real build (v0.11.1) — all seven pitch acts real, plus a LIVE AI voice call

v0.11.1 (2026-11-30): partial bKash payments are installment-aware, exactly like cash. `settleBkashPaymentAtomic` records the payment and settles the invoice only when matched payments now cover it in full (same `cashOutcome` rule as the cash path) — a ৳15,000 bKash payment on a ৳20,000 invoice is recorded, verified, and leaves the invoice OPEN with ৳5,000 remaining; a later payment covering the rest settles it. The callback returns success with `settled: false`, the payment, the remaining balance and the invoice still OPEN (never an error, never a settle); amounts above the remaining balance are still refused, and duplicate callbacks still produce exactly one payment row. The bKash button takes an amount (defaults to the outstanding balance, minimum ৳1, same as cash); the home page shows what is left on partially-paid invoices and the outstanding totals count remaining balances, not full invoice amounts. Strict query-only verification, the conditional verified transition and the single-transaction atomicity are unchanged. Tests: 187 total (one existing test updated — it had encoded the bug).

v0.11.0 (2026-11-29): everything from the independent code review (overall 31/100, "not ready for live use", reviewed against v0.10.0) fixed step by step, 184 tests. (Phase 1, P0) Staff home page requires sign-in (unauthenticated visitors redirect to /login); cash payments record the signed-in staff member instead of a typed-in name; simulated settlement returns 403 in production (dev/demo keeps it, labelled); retailers no longer use a phone number as the key — staff mint a signed one-time link per shop (HMAC, 24h expiry, single-use, retailer session cookie bound to that shop; the old ?phone= page shows nothing); no published default admin password — the first admin is created only from DUEMATE_ADMIN_PASSWORD at seed time, and /login explains when no admin exists yet; bKash callback settles ONLY from the query response (no fallback to execute data), currency checked as BDT, and payment + settle + verify happen in one atomic transaction with a UNIQUE bkash_payment_id and the attempt id stored on the payment. (Phase 2, P1) Promise Lock is genuinely weekly (ISO week of the promised_date; next week's promise consumes none of this week's cap), phone numbers canonicalised at write time (+880/880/017 are one shop), cap check + insert atomic; TwiML requires a valid CallSid belonging to the invoice (no fallback to the latest live call); media bridge accepts only its configured path, 64 KiB max message, 10 concurrent streams, token still the proof; calls are default-deny (a shop with no permission record cannot be called; permission records now carry who granted it, when, and scope; seed grants the demo shops); delay is derived from a confirmed delivery record (actual vs agreed delivery date) instead of a typed-in number of days; cash payments are idempotent (Idempotency-Key header or body, repeat returns the original result, insert + balance + settle in one transaction); Render is now a Dockerfile (Node 22, Tesseract + Bengali data, ffmpeg, python3) with the app and bridge in one service on a paid 1 GB disk, seed respects DATABASE_FILE. (Phase 3, P2) Receipts use HMAC-SHA256 with RECEIPT_HMAC_SECRET (legacy plain-SHA receipts like DM-1042 still verify, labelled legacy) and random DM-XXXXXX codes issued atomically; AI voice endpoints have per-session rate limits (30/10 min) and size caps (10 MB audio, 64 KB JSON); payment matching uses exact delimited tokens (INV-2210 no longer matches INV-221); CSV import is a real RFC4180 parser (multiline quoted fields) with honest per-row confidence (a heuristic, not a probability); shops.distributor_id has its foreign key (getDb ensures the distributors first); README stale "browser-mic demo" line removed; CI workflow added (.github/workflows/ci.yml). (Phase 4) Regression tests, one per review finding (184 tests total). (Phase 5) Postgres migration plan only — docs/POSTGRES_MIGRATION_PLAN.md, not implemented. **BREAKING:** retailer phone lookup is gone (signed links only); no default admin (set DUEMATE_ADMIN_PASSWORD); delay endpoint takes deliveryId, not days; simulate is off in production; calls need explicit permission; receipt codes are random. Known limits: on Render the media-stream bridge is not publicly reachable (single public port — Gather calls work, live-stream mode needs another host); old databases do not gain the distributor FK (re-seed for it); Docker image and CI runs are unverified until a machine with Docker / the first push.

v0.10.1 (2026-11-29): security fixes from an external audit — no behaviour change to the rules engine, seed data or UI copy. (1) Staff sign-in is now enforced on every state-changing route: shops, invoices, promises (create/close/delay, GET too), cash + simulated payments, disputes, import (OCR + confirm) and the browser live-call routes (respond/asr/tts) all answer 401 without a session and 403 for a session that still must change its password, reusing the existing guard. Stays public by design: Twilio webhooks (now protected by fix 2), the bKash callback, receipt verification, retailer confirm — and the retailer dispute flow moved to a new public `/api/retailer/dispute` that checks the shop's phone number first, so the retailer page keeps working while the generic `/api/disputes` is staff-only. `/api/call/audio` stays public on purpose: Twilio's `<Play>` fetches it with no session cookie, and its 16-hex content-hash id is the bearer token. (2) Twilio webhook signatures: a missing header no longer passes when Twilio is configured (it now fails); unconfigured local dev still skips the check. All three webhook routes already called the validator, so the fix takes effect there at once. (3) Login throttling: 5 consecutive failed sign-ins lock the account for 15 minutes (429 while locked), a successful sign-in clears the counter, expired locks clear lazily, failures never extend a lock, and unknown usernames are never counted. (4) The session cookie is `Secure` in production (plain http local dev still works). (5) Media Streams authentication: the spec's prescribed CallSid check was vacuous (the bridge loads the call BY the claimed CallSid, so it always matched) — instead each call row now mints a random 64-hex stream token at outbound time, `/api/call/media-twiml` hands it to Twilio as a `<Stream>` custom parameter, and the bridge verifies it with a timing-safe compare before accepting the stream, closing the socket on mismatch or a missing token; the token value is never logged. Regression tests: `tests/security.test.ts` (guards, public routes, Secure cookie, token emission) + lockout tests in `tests/auth.test.ts` (129 tests total).

v0.10.0 (2026-11-29): bKash sandbox payments + cross-distributor Promise Lock. (A) bKash Tokenized Checkout on the sandbox: `lib/bkash.ts` (grant → create → execute → query, plain fetch, no SDK), `payment_attempts` table, staff-guarded create + status routes and a public callback that settles ONLY after the query API reports `Completed` for the exact amount (idempotent on duplicate callbacks); a "Pay with bKash" button with a visible "Sandbox — test payment" badge, hidden entirely until the `BKASH_*` credentials are set. (B) Promise Lock is now cross-distributor: a `distributors` table, one weekly cap per retailer shared across distributors (retailer identity = shop phone number), distributor names in the offer labels, cap numbers still never shown. Seed now has 2 distributors, 5 shops, 5 invoices (Karim Traders appears under both distributors on the same phone). (C) Staff accounts + roles replace the shared PIN: `users` + `sessions` tables, scrypt password hashes, 8-hour sessions, admin/staff roles, a first admin account created only from `DUEMATE_ADMIN_PASSWORD` at seed time (forced to change its password on first sign-in) seeded by `npm run seed`, an admin-only `/admin` page to create and enable/disable accounts, and a `/login` page. SQLite stays — live payments still wait for Postgres + bKash merchant onboarding. **BREAKING: the shared DUEMATE_STAFF_PIN is gone — staff sign in with accounts now.** (D) Live-duplex phone calls via Twilio Media Streams: `server/media-bridge.mjs` (a separate process, `npm run ws`, port `MEDIA_BRIDGE_PORT`, default 8080) speaks the Media Streams protocol — mu-law in, Whisper transcription, the same call brain, gTTS reply transcoded to 8 kHz mu-law with ffmpeg (pure-JS mu-law codec + 8→16 kHz resampler in `server/media-audio.mjs`) — and `POST /api/call/outbound` takes `mode: "media-stream"` to hand Twilio a `<Stream>` (`/api/call/media-twiml`) instead of the Gather loop; same gates in the same order, 503 when `MEDIA_STREAM_URL` is unset. (E) Quirks + route tests: the receipt QR now encodes an absolute URL on any deployed host — `NEXT_PUBLIC_APP_URL` still wins when set, otherwise the base comes from the request's own host + protocol (`x-forwarded-proto` first, then the request URL's protocol, https by default off localhost) via the pure helper in `lib/urls.ts`, so the QR scans anywhere the page loads; `suggestedAmount` is capped at the invoice amount in every promises response (GET, 409 and the 201, which now returns it too) — the call model's room in `buildCallSystem` stays uncapped, it needs the true room; `tests/routes.test.ts` covers the promises (409/201/options/privacy), bKash (create/callback with stubbed fetch — Completed settles, failed/mismatched/forged settle nothing, duplicates never double-settle), receipt-verify, call-outbound guards and the auth gaps at the route level, handlers called directly under plain `node --test` (113 tests total).

v0.9.0 (2026-11-29): small fixes — spreadsheet import (.xlsx/.xls, first sheet, same confirm gate as CSV), receipt QR codes + a public `/receipts/verify` page, Promise Lock offers (pay in full / partial / installments, tappable, cap never shown), over-cap error no longer mentions room. Repo flattened: the app is at the root, the old `duemate-app/` folder and the root `index.html` demo are gone; `render.yaml` is at the root so Render Blueprint auto-discovery works.

v0.8.0 (2026-11-29): real phone calls (Twilio TwiML loop — the same Bangla AI that runs the browser demo now rings a shop's real number; promises lock on the call, disputes open in the retailer's words, "stop calling" flips permission off; calls only 09:00–20:00 Dhaka; full call log in a new `calls` table) + deploy prep (`DEPLOY.md` click-by-click Render guide + `render.yaml` Blueprint reference). SQLite stays for now — see the deploy note: the free-host file is ephemeral, live payments wait for the Postgres move.

v0.7.0 (2026-11-29): retailer side (retailers look up their own invoices, confirm balances, report problems with structured reasons); receipts are verifiable (SHA-256 hash + check endpoint); Promise Lock replies no longer leak the retailer's cap or locked totals; promise and cash guards (no promise above the invoice amount, overpayments reported); simulated-Stripe settlements labelled honestly; staff PIN; delivery records + per-shop delivery rules; partial promises from the AI call; on-time payment history in prioritisation; CSV import; setup docs; fresh database.

v0.6.1 (2026-11-29): full browser end-to-end pass, 11/11 flows green. Fixes from that pass: the Cash block has its own invoice selector (it silently reused the Stripe block's before); dropdown selections in Settlement, PromiseProof and Responsible-AI panels now fall back to the first valid option after a refresh, so no button can silently die when its invoice/promise settles or closes; gold-coin favicon added; dead duplicate component removed.

AI-Powered Trade Credit Resolution for Bangladesh. Team SCREWERS · FinSphere · AI Builders Congress 2026.

Next.js 15 + TypeScript + Tailwind. Real database (SQLite via Node's built-in
`node:sqlite`), deterministic rules engine, simulated Stripe sandbox with real
payment matching.

## Run it

```bash
npm install
npm run seed     # creates data/duemate.db with the labelled demo dataset
npm run build
npm run start    # http://localhost:3000
```

## To run the demo (setup checklist)

The app runs without these, but three features silently fail on a fresh
machine. Check each one before demoing:

| Need | What to do | If missing |
| --- | --- | --- |
| Node ≥ 22 | `node --version` (the test command needs Node's TypeScript type-stripping) | `npm test` fails on Node 20 |
| Groq API key | Free key at console.groq.com → copy `.env.example` to `.env`, set `GROQ_API_KEY` | Live call returns 502 |
| Tesseract OCR | `apt-get install -y tesseract-ocr tesseract-ocr-ben` (Debian/Ubuntu) or `brew install tesseract tesseract-lang` (macOS) | Khata import returns 502 |
| Python 3 | `python3 --version` (needs to be at `/usr/bin/python3` for the vendored gTTS) + network to Google TTS | Voice replies have no audio |
| Staff accounts | Sign in at `/login` as the admin created from `DUEMATE_ADMIN_PASSWORD` at seed time (no default password exists — set the variable before the first seed) and **change the admin password immediately after first deploy** — staff routes stay locked until the password is changed; admins manage accounts at `/admin` | Staff routes answer 401 until someone signs in |
| Twilio (real phone calls) | Twilio account → rent a number → set `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, `TWILIO_PHONE_NUMBER` in `.env` (see DEPLOY.md) | "Call by phone" returns 503; the browser call still works |
| Public URL (real phone calls) | Deploy first (DEPLOY.md), then set `NEXT_PUBLIC_APP_URL` to the Render URL | Twilio cannot fetch call instructions or audio from localhost |

## Deploy

See [DEPLOY.md](DEPLOY.md) — click-by-click Render deployment (Web Service at the repo root, free tier), plus a `render.yaml` Blueprint at the root.

**Read this before trusting a deploy:** the app stores everything in a SQLite file (`data/duemate.db`), and on Render's free tier that file is ephemeral — it can be lost on a redeploy or restart. Every deploy reseeds the labelled demo dataset, so the demo always works, but anything added through the UI can vanish. **Live payments must wait for the Postgres move** (hosted Postgres, e.g. Neon or Supabase) — the bKash sandbox is connected in v0.10.0, but live payments wait for the Postgres move plus bKash merchant onboarding.

## Test the rules engine

```bash
npm test         # unit tests: Promise Lock, two-way shift, dispute gate, matching, prioritisation, receipt hash, delivery rules, money guards, payment history, TwiML, phone-call gates, call log
```

## What's inside

- `app/page.tsx` — Coin Vault design: scroll-cinema acts over the 3D coin tower, ledger dashboard (reads the real DB), add shop / invoice forms
- `app/CoinTower.tsx` + `public/three.min.js` — the one 3D job: rotating gold coin tower, scroll = camera, WebGL fallback
- `app/SettlementBlocks.tsx` — the demo's Act 05 layout: Stripe block, unknown-payment block, cash block
- `app/LedgerCards.tsx` — demo-style tilt-card ledger grid, fed by the real DB
- `app/PromisePanel.tsx` — Promise Lock gauge + delivery-derived delay, both wired to real APIs
- `app/api/` — shops, invoices, payments/simulate, payments/cash (named confirmer required, installments), payments/bkash (sandbox bKash Tokenized Checkout: create/callback/status — settles only after the query API verifies `Completed` for the exact amount), promises (server-enforced Lock + Dispute-First Gate, now cross-distributor with distributor names in the offers), promises/delay (two-way date shift), promises/close (KEPT mints the PromiseProof receipt), disputes + disputes/resolve, permissions (per-shop do-not-call), escalations (human review), import/ocr + import/confirm, call/outbound + call/twiml + call/status + call/audio (real Twilio phone calls), calls (call log), auth (login/logout/me/change-password, session cookies) + users (admin-only staff accounts)
- Acts 01–07 all wired: ImportPanel (khata photo → Tesseract ben+eng OCR → human-confirmed rows; CSV import too), PriorityQueue (rules-engine ranking with reasons, now including on-time payment history), LedgerCards, CallPanel (scripted Bangla call; Gate + permission block for real), SettlementBlocks, PromisePanel, PolicyPanel
- Retailer side at `/retailer`: a shop opens its own invoices through a signed one-time link its distributor sends (staff generate it on the dashboard; each link works once and lasts 24 hours) — no phone number is ever a credential or appears in a URL — confirms a balance, or reports a missing payment / return / wrong charge with a structured reason. Receipts carry an HMAC-SHA256 fingerprint (receipts issued before v0.11.0 Phase 3 carry a plain SHA-256 fingerprint and still verify as "legacy") — check any receipt at `/api/receipts/verify?code=DM-1042`.
- Import confidence is a heuristic, not a calibrated probability: each imported CSV/spreadsheet row scores 25 points each for a shop name, an invoice number, a valid positive amount and a parseable due date (100 for a fully valid row). It measures only how complete and parseable a row is — never whether the row is true; the human confirm gate is what checks that. Rows below 60, or with any field missing or invalid, stay flagged uncertain for the human to fix.
- The AI call endpoints (`/api/call/respond`, `/api/call/asr`, `/api/call/tts`) are rate-limited per staff session — 30 requests per 10 minutes per endpoint — and capped by request size (10 MB audio uploads, 64 KB JSON bodies). Over the limit answers 429; oversized bodies answer 413. `/api/call/audio` stays public by design (Twilio fetches it with no session cookie; its 16-hex content-hash id is the bearer token).
- OCR needs Tesseract on the host: `apt-get install -y tesseract-ocr tesseract-ocr-ben`. A sample khata ships at public/sample-khata.png.
- Honest limits of this prototype: Promise Lock enforces one weekly cap per retailer, shared across distributors (matched by shop phone number, stored in canonical 01XXXXXXXXX form — +88017…, 88017… and 017… are the same retailer). **The weekly window is the ISO week (Monday–Sunday) of the promised date**: a promise consumes cap only in the ISO week of its promised_date, so a promise for next week consumes none of this week's cap; the cap check and the promise insert are one atomic transaction. **Lateness is derived, never typed**: the delay endpoint takes a delivery record and computes late days as actual delivery date minus the agreed delivery date, floored at 0 (early is never negative); the old caller-supplied `days` parameter is removed. **Calls are default-deny**: a shop with no permission record — or an explicit false — cannot be AI-called; permission grants record who granted them, when, and for what scope. **Cash is idempotent**: a repeat submission with the same idempotency key returns the original payment, never a second row. There is no shared registry beyond this app yet. bKash Tokenized Checkout is connected on the **sandbox only** (labelled in the UI) — no real money moves and live payments still wait for Postgres + bKash merchant onboarding. Digital "Stripe" payments are a simulated sandbox (labelled as such in the UI) — no real PSP is connected. The live call runs in the browser (mic → Groq → gTTS) and, with Twilio configured, on a real phone — see "Live AI voice call" and "Real phone calls" below.

## Live AI voice call (Act 04)

Real conversation, not a script: the retailer (you, at the demo) speaks into
the mic → Groq Whisper transcribes Bangla → an LLM (openai/gpt-oss-120b on
Groq) converses → gTTS speaks the reply in Bangla. If the retailer agrees a
date, the UI offers to lock that promise through the real Promise Lock; if
they raise a problem, it offers to raise a real dispute. The Dispute-First
Gate and do-not-call permissions block the call server-side before the
model is ever reached.

Setup: create a free key at console.groq.com and add ONE line to `.env`:

```
GROQ_API_KEY=your-key-here
```

(Verified live 2026-11-29: greeting, Friday→date conversion, dispute
detection, ASR and TTS all working. gTTS is vendored under `vendor/` so the
zip runs without a system install.)

## Real phone calls (Twilio, Act 04 on a real phone)

The same Bangla AI also rings a shop's real number. Click **📞 Call by
phone** on a row in the call queue: the server places a Twilio call, the
retailer hears the greeting, and the conversation runs turn by turn
(TwiML Gather → Groq → gTTS, same brain as the browser demo). A promise
the retailer agrees locks on the server; a problem opens a dispute in
their words; "stop calling" flips the shop's permission off. Calls only
run 09:00–20:00 Dhaka by default (`CALL_HOURS_START`/`CALL_HOURS_END`).
Every call is logged in the `calls` table. Setup is in DEPLOY.md —
Twilio account, verify your number (trial accounts only call verified
numbers), rent a caller-ID number (Twilio sells no Bangladesh numbers),
add funds ($0.06/min to Bangladesh). Without Twilio credentials the
button answers 503 and nothing is pretended. Live-duplex mode: pass
`mode: "media-stream"` to the same outbound route and Twilio streams
the audio both ways through the media bridge (`npm run ws`, see
DEPLOY.md) instead of the Gather loop — same brain, same rules, and
Media Streams adds $0.0044/min on top of voice.
- Deploy note: not deployed yet. Needs a host where the SQLite file persists (a VPS) or the db.ts → Postgres rewrite for Vercel + Supabase.
- `lib/rules.ts` — the rules engine: Promise Lock, day-for-day two-way shift,
  Dispute-First Gate, exact-amount + invoice-reference payment matching,
  explainable prioritisation
- `lib/db.ts` + `lib/schema.sql` — data layer (shops, invoices, promises,
  payments, disputes, receipts). Postgres/Supabase later = rewrite db.ts only.
- `prisma/seed.mjs` — demo seed (2 distributors, 5 shops, 5 invoices, receipt DM-1042)

Demo figures are seeded demo data and are labelled as such in the UI.
