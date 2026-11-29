# DueMate — real build (v0.9.0) — all seven pitch acts real, plus a LIVE AI voice call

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
| Staff PIN (optional) | Set `DUEMATE_STAFF_PIN` in `.env` to lock dispute resolution, call permissions, escalations and delivery rules behind a PIN | Staff routes stay open (demo mode) with a server-log warning |
| Twilio (real phone calls) | Twilio account → rent a number → set `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, `TWILIO_PHONE_NUMBER` in `.env` (see DEPLOY.md) | "Call by phone" returns 503; the browser call still works |
| Public URL (real phone calls) | Deploy first (DEPLOY.md), then set `NEXT_PUBLIC_APP_URL` to the Render URL | Twilio cannot fetch call instructions or audio from localhost |

## Deploy

See [DEPLOY.md](DEPLOY.md) — click-by-click Render deployment (Web Service at the repo root, free tier), plus a `render.yaml` Blueprint at the root.

**Read this before trusting a deploy:** the app stores everything in a SQLite file (`data/duemate.db`), and on Render's free tier that file is ephemeral — it can be lost on a redeploy or restart. Every deploy reseeds the labelled demo dataset, so the demo always works, but anything added through the UI can vanish. **Live payments must wait for the Postgres move** (hosted Postgres, e.g. Neon or Supabase), which lands with the bKash payments build.

## Test the rules engine

```bash
npm test         # unit tests: Promise Lock, two-way shift, dispute gate, matching, prioritisation, receipt hash, delivery rules, money guards, payment history, TwiML, phone-call gates, call log
```

## What's inside

- `app/page.tsx` — Coin Vault design: scroll-cinema acts over the 3D coin tower, ledger dashboard (reads the real DB), add shop / invoice forms
- `app/CoinTower.tsx` + `public/three.min.js` — the one 3D job: rotating gold coin tower, scroll = camera, WebGL fallback
- `app/SettlementBlocks.tsx` — the demo's Act 05 layout: Stripe block, unknown-payment block, cash block
- `app/LedgerCards.tsx` — demo-style tilt-card ledger grid, fed by the real DB
- `app/PromisePanel.tsx` — Promise Lock gauge + two-way delay slider, both wired to real APIs
- `app/api/` — shops, invoices, payments/simulate, payments/cash (named confirmer required, installments), promises (server-enforced Lock + Dispute-First Gate), promises/delay (two-way date shift), promises/close (KEPT mints the PromiseProof receipt), disputes + disputes/resolve, permissions (per-shop do-not-call), escalations (human review), import/ocr + import/confirm, call/outbound + call/twiml + call/status + call/audio (real Twilio phone calls), calls (call log)
- Acts 01–07 all wired: ImportPanel (khata photo → Tesseract ben+eng OCR → human-confirmed rows; CSV import too), PriorityQueue (rules-engine ranking with reasons, now including on-time payment history), LedgerCards, CallPanel (scripted Bangla call; Gate + permission block for real), SettlementBlocks, PromisePanel, PolicyPanel
- Retailer side at `/retailer`: a shop looks up its own invoices by phone number, confirms a balance, or reports a missing payment / return / wrong charge with a structured reason. Receipts carry a SHA-256 hash — check any receipt at `/api/receipts/verify?code=DM-1042`.
- OCR needs Tesseract on the host: `apt-get install -y tesseract-ocr tesseract-ocr-ben`. A sample khata ships at public/sample-khata.png.
- Honest limits of this prototype: Promise Lock enforces a single-distributor weekly cap; cross-distributor tracking needs a shared registry. Digital "Stripe" payments are a simulated sandbox (labelled as such in the UI) — no real PSP is connected. The live call is a browser-mic demo, not a phone call.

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
button answers 503 and nothing is pretended.
- Deploy note: not deployed yet. Needs a host where the SQLite file persists (a VPS) or the db.ts → Postgres rewrite for Vercel + Supabase.
- `lib/rules.ts` — the rules engine: Promise Lock, day-for-day two-way shift,
  Dispute-First Gate, exact-amount + invoice-reference payment matching,
  explainable prioritisation
- `lib/db.ts` + `lib/schema.sql` — data layer (shops, invoices, promises,
  payments, disputes, receipts). Postgres/Supabase later = rewrite db.ts only.
- `prisma/seed.mjs` — demo seed (4 shops, receipt DM-1042)

Demo figures are seeded demo data and are labelled as such in the UI.
