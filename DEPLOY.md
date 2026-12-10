# Deploying DueMate on Render

This is the click-by-click guide for putting DueMate on the internet so
Twilio can reach it (real phone calls) and payment providers can call it
back later. No code knowledge needed — just accounts and copy-paste.

## Current status (v0.16.0 — 2026-12-05) — read this first

- **The live Render demo is currently suspended (503).** As of
  2026-12-05 the deployed service does not answer — there is no live
  URL to verify the app against, and the demo-day fallbacks below
  assume a running deployment. Whether the suspension is billing or
  configuration is unverified; it needs the owner's Render decision
  before demo day. Do not present the Render URL as live until it
  answers again.
- **v0.12.3 through v0.16.0 change nothing about the deploy shape.**
  Same one service, one disk, two processes. Schema changes since
  v0.12.2 (auto-call reservations, delivery evidence, consent
  provenance) are automatic startup migrations — no manual migration,
  no re-seed. No new environment variables: the retailer Bangla
  toggle, consent labelling, demo-day preflight and P2 polish need
  none. Run the preflight before demo day — `node
  scripts/preflight.mjs` (exit 0 when nothing FAILs) or admin-only
  `GET /api/admin/preflight` — it checks Groq, Twilio, demo
  accounts, the seed, the tick secret, the auto-call setting and the
  boot secrets, and never fakes a pass.
- **Before the first deploy after a restore, set
  `DUEMATE_SEED_DEMO_STAFF=true` in Render's Environment Variables.**
  The disk database already has the demo staff accounts; without the
  flag, the startup migration disables them on boot (v0.11.18) and
  the login page's demo entry disappears. Set the flag only for a
  demo database with fixture data, never on a database with real
  records.
- **`AUTO_CALL_TICK_SECRET` is not in `render.yaml`** (it is only in
  the table in Step 1 below) — if the external 15-minute ping is
  wanted, set the secret by hand in the dashboard. Without it, only
  a signed-in staff member can run a tick. After a restore, check
  the auto-call toggle in the dashboard: the restored database may
  still carry `enabled=1` from before the suspension.
- **The gateway (Android phone + Asterisk) is NOT integrated in
  v0.16.0.** There are no gateway environment variables yet and
  nothing to set on Render. The phone proof of concept is manual
  and owner-run (see `gateway/DEMO_DAY.md`); the server integration
  does not start until that PoC passes. Until then the in-browser
  demo call is the only live voice demo, and Twilio remains the
  only phone-call provider.

## Before you start

You need three accounts, all free to create:

1. **Render** — the host. Sign up at https://render.com (use "Sign up
   with GitHub" so it can see your repositories).
2. **Groq** — the AI voice. Free key at https://console.groq.com
   (you already have one if the browser call works).
3. **Twilio** — the phone calls. Sign up at https://www.twilio.com/try-twilio
   (see the Twilio section below).

## One service, one disk, two processes — read this first

DueMate is **one Render web service** running **two processes** in the
same container, on **one managed Postgres database**:

- the Next.js app (`npm start`, the foreground process), and
- the media bridge (`node server/media-bridge.mjs`, background) — only
  when `MEDIA_STREAM_URL` is set.

They share one service because the app and the bridge must read the
same database, and that database is the Postgres service declared in
`render.yaml` (v0.18.0 — the old persistent-disk + SQLite file setup
is gone: there is no `disk:` block any more and `DATABASE_FILE` is
retired). `server/start.mjs` is the container's command: it migrates +
seeds the database first (idempotent — migrations skip what is already
applied, the seed exits at once when shops already exist), starts the
bridge when configured, then runs Next.js. If either process exits, the
other is stopped and Render restarts the service instead of leaving
half of it running.

The service builds from the **Dockerfile** at the repo root (Render
`env: docker`), which provisions what the plain Node runtime does not
have: **Tesseract** (`tesseract-ocr` + `tesseract-ocr-ben`, Bangla +
English OCR for the khata import), **ffmpeg** (the bridge transcodes
spoken replies to 8 kHz mu-law with it), and **python3**.

**Paid plan required.** The web service is on the **Starter plan**.
Do NOT move it back to free: free web services spin down after ~15
minutes of inactivity, and the Postgres database is on the paid
`basic-256mb` tier — Render's free Postgres expires after 90 days and
is not a production database (see `render.yaml`).

**Postgres, honestly:** the managed database makes the data durable —
it survives redeploys and restarts, with managed backups on the paid
tier, and the app + bridge share it over the network instead of over
a disk file. It is still one database on one host (no replication on
the entry tier). **Live payments still wait for bKash merchant
onboarding** (see "bKash sandbox payments" below) — do not take real
money through this deployment until that is done. The Postgres move
itself is done (v0.18.0).

**Media bridge reachability, honestly:** Render routes public traffic
only to the service's single public port (`$PORT`, the Next.js app).
The bridge listens on `$MEDIA_BRIDGE_PORT` (default 8080) *inside*
the container, so Twilio cannot reach `wss://your-host:8080` on
Render — a Twilio Media Stream pointed at that URL will not connect.
The Gather-loop calls (the default) work unchanged on Render. Live
media-stream calls need the bridge on a host where its port is
publicly reachable; the co-located bridge on Render keeps the
database shared and the code identical, but its port is not publicly routed.
Set `MEDIA_STREAM_URL` to the bridge's public WebSocket URL wherever
that host is — on Render, leave it empty and the bridge simply does
not start.

## Step 1 — Create the web service (recommended path)

Render offers two ways to deploy this repo. Use **this one**: a Web
Service created in the dashboard. (The other way, a Blueprint from
`render.yaml` at the repo root, also works — see "About render.yaml"
below — and is now just as simple, because v0.9.0 flattened the repo:
the app lives at the repository root. The old `duemate-app/` folder and
the root `index.html` GitHub Pages demo were removed in v0.9.0; the app
is the repo now.)

1. Go to https://dashboard.render.com and sign in.
2. Click **New +** → **Web Service**.
3. Pick **Build and deploy from a Git repository** → **Next**.
4. Find and select the repository **Rubai106/DueMate**. (If it is not
   listed, click "Configure account" and give Render access to it.)
5. Fill in the settings exactly like this:

   | Setting | Value |
   | --- | --- |
   | Name | `duemate` |
   | Region | Singapore (closest to Bangladesh) |
   | Branch | `main` |
   | **Root Directory** | leave blank (the app is at the repo root since v0.9.0) |
   | Runtime | **Docker** (the Dockerfile provisions Tesseract, ffmpeg, python3) |
   | **Dockerfile Path** | `./Dockerfile` |
   | Start Command | `node server/start.mjs` |
   | Instance Type | **Starter** (paid — the cheapest plan that allows a disk) |
   | **Persistent Disk** | Name `duemate-data`, Mount Path `/app/data`, Size `1 GB` |

   Root Directory stays blank: since v0.9.0 the app lives at the
   repository root, and the build/start commands run from there.
   There is no Build Command to type in for a Docker service — the
   Dockerfile runs `npm run build`. The start script seeds the disk
   database on first boot, so do NOT add `npm run seed` anywhere: the
   seed runs at container start, against the disk, not at build time
   against the image.

6. Scroll to **Environment Variables** and add these (leave the
   values empty for now where noted — you fill them in Step 2):

   | Variable | Value |
   | --- | --- |
   | `NODE_VERSION` | `22` |
   | `DATABASE_URL` | injected from the `duemate-db` Postgres service (`fromDatabase`, see `render.yaml`) — never set it by hand on Render; locally it is the connection string in `.env` |
   | `GROQ_API_KEY` | your Groq key |
   | `TWILIO_ACCOUNT_SID` | from the Twilio console (Step 3) |
   | `TWILIO_AUTH_TOKEN` | from the Twilio console (Step 3) — **never share this** |
   | `TWILIO_PHONE_NUMBER` | the number you rent on Twilio, e.g. `+1…` (Step 3) |
   | `AUTO_CALL_TICK_SECRET` | a long random value (e.g. `openssl rand -hex 32`) that the external ping sends as an `x-auto-call-secret` header to authenticate the auto-call tick (see "Auto-call (calling server)" below; `?token=` still works for UptimeRobot free, which cannot send headers). Without it, only a signed-in staff member can run a tick — the automatic trigger cannot authenticate. **Never share this.** |
   | `BKASH_USERNAME` / `BKASH_PASSWORD` / `BKASH_APP_KEY` / `BKASH_APP_SECRET` | bKash sandbox credentials from developer.bka.sh (see "bKash sandbox payments" below) — leave empty and the bKash button stays hidden |
   | `BKASH_SANDBOX` | `true` |
   | `BKASH_CALLBACK_URL` | leave empty (defaults to `NEXT_PUBLIC_APP_URL` + `/api/payments/bkash/callback`) |
   | `NEXT_PUBLIC_APP_URL` | leave empty for the first deploy, fill in after Step 2 |
   | `CALL_HOURS_START` | `09:00` (optional — this is the default) |
   | `CALL_HOURS_END` | `20:00` (optional — this is the default) |
   | `MEDIA_STREAM_URL` | leave empty on Render (see the reachability note above) — e.g. `wss://your-host:8080/media` only when the bridge runs on a host where its port is publicly reachable |
   | `MEDIA_BRIDGE_PORT` | `8080` (optional — the bridge's own port, only when you run it) |
   | `DUEMATE_ADMIN_PASSWORD` | **required on first deploy** — a strong password (at least 8 characters) for the first admin account. The seed creates the admin only from this variable and only when no users exist yet; there is no default password. Set it before the first deploy, sign in at `/login`, and change the password when asked. |
| `DUEMATE_SEED_DEMO_STAFF` | Set to `true` only for a demo database with fixture data: the seed then creates the demo staff accounts `demo-staff-d1` / `demo-staff-d2` (published passwords) at seed time. Default off: without it the seed creates no demo staff. Never set it on a database with real records. The demo deployment needs it set in its environment. |
   | `RETAILER_LINK_SECRET` | **required** — a long random value (e.g. 32+ random characters) that signs the one-time retailer links. **In production the app refuses to boot without it** (fail-closed); in local dev it falls back to a random per-process secret and logs a warning, and retailer links stop working on restart. Generate one with `openssl rand -hex 32` and paste it here — never into the repo. |
   | `RECEIPT_HMAC_SECRET` | **required** — a long random value (e.g. 32+ random characters) that keys the HMAC-SHA256 fingerprint on new PromiseProof receipts. **In production the app refuses to boot without it** (fail-closed); in local dev it falls back to a random per-process secret and logs a warning, and receipts issued before a restart stop verifying after it. Generate one with `openssl rand -hex 32` and paste it here — never into the repo. Receipts issued before this secret existed (plain SHA-256, e.g. the seeded DM-1042) keep verifying as "legacy" — changing the secret never invalidates them. |

   Never paste a real key into chat, a screenshot, or the repo — only
   into Render's Environment Variables page.

   Staff accounts need the `DUEMATE_ADMIN_PASSWORD` variable above:
   the seed creates the first admin only from it, and only when no
   users exist yet. After the first deploy, sign in at `/login` and
   **change the admin password immediately after first deploy** — staff
   routes stay locked until the password is changed (see "Staff
   accounts" below). If you forget to set it, `/login` says so
   plainly: set the variable and redeploy (the start script re-runs
   the seed, which creates the admin then).

7. Click **Create Web Service**. Render builds the Docker image (about
   3–5 minutes — Tesseract and ffmpeg take a while to install). Watch
   the Logs tab: you want to see the seed line, then `Your service is
   live 🎉`.

## Step 2 — Set the public URL and redeploy

After the first deploy Render gives the service a URL like
`https://duemate-xxxx.onrender.com` (shown at the top of the service
page).

1. Copy that URL.
2. On the service page go to **Environment** → find
   `NEXT_PUBLIC_APP_URL` → paste the URL (no trailing slash) → Save.
3. Go to **Manual Deploy** → **Deploy latest commit**.

This second deploy is needed because Twilio's audio links and call
webhooks must point at the public URL. Without it, phone calls cannot
fetch their instructions or audio.

## Step 3 — Twilio (so real calls work)

1. Create the account at https://www.twilio.com/try-twilio and confirm
   your email.
2. **Verify your own phone number.** In the Twilio console, go to
   Phone Numbers → Verified Caller IDs → add your own mobile number
   and confirm it with the code Twilio sends you.
   **Trial limit — read this:** on a trial account Twilio only calls
   numbers you have verified. That is fine for testing (call your own
   phone), but to call any retailer's number you must upgrade to a paid
   account and add funds. Upgrading is a billing decision in the
   Twilio console, not a code change.
3. **Rent a caller-ID number.** Twilio sells no Bangladesh numbers, so
   rent a US number: Phone Numbers → Buy a Number → pick any US local
   number (about $1.15/month). The retailer still gets a normal phone
   call; the number on their screen just isn't Bangladeshi.
4. **Add funds** if you upgraded (calls to Bangladesh are $0.06/min —
   a 3-minute call is about $0.18).
5. Copy from the console dashboard: **Account SID** and **Auth Token**,
   plus the number you rented. Paste all three into Render's
   Environment Variables (`TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`,
   `TWILIO_PHONE_NUMBER`) and redeploy (Manual Deploy → Deploy latest
   commit).

No Twilio console webhook setup is needed: DueMate tells Twilio the
webhook URLs on every call it places.

## Step 4 — Test a real call

1. Open your Render URL in a browser.
2. Sign in as admin at `/login` with the username `admin` and the
   `DUEMATE_ADMIN_PASSWORD` you set, then change the password — staff
   features stay locked until you do.
3. Find an open invoice in the call queue and click
   **📞 Call by phone**.
4. Answer your verified phone. The Bangla AI greets you, asks about the
   balance, and listens. Agree a day — the promise locks on the server.
   Say the bill is wrong — a dispute opens in your words. Say "আর ফোন
   করবেন না" — the shop's permission flips off and no further calls go
   out.

**Calls are default-deny:** a shop can only be called when a staff
member has explicitly granted it call permission (the dashboard's
consent controls) — a shop with no permission record gets 403 before any Twilio
call. The demo seed grants permission for the five demo shops, so the
demo works out of the box; a shop you add yourself needs the grant
toggled on first.

## Auto-call (calling server, v0.11.14; per-distributor settings since v0.11.17)

The calling server dials overdue invoices on its own — no one has to
keep the dashboard open. The admin of each distributor sets the timing for that distributor on the call queue
page (**Calling server — live** → Auto-call timing): on/off, the
call window (default 10:00–18:00 Dhaka), days overdue before the
first auto-call (default 1), max auto-calls per invoice per day
(default 1). The same gates as a manual call apply, plus the
once-per-day cap and an active-promise block. Every attempt is logged
with its real outcome.

**The trigger, honestly:** Render's free tier sleeps after ~15
minutes idle, so no in-app timer can be trusted to wake it. The
automatic trigger is a free external ping. The plain-language
setup guide is `docs/AUTO_CALL_TICK_SETUP.md` — the short version
is below:

1. Set `AUTO_CALL_TICK_SECRET` in Render's Environment Variables
   (a long random value, e.g. `openssl rand -hex 32`).
2. Create a free monitor at cron-job.org (or UptimeRobot) that hits
   `GET https://<your-app>.onrender.com/api/calls/auto/tick` every
   15 minutes, sending the secret as an `x-auto-call-secret` header
   (cron-job.org: Advanced → Request headers) — the header is the
   documented method. UptimeRobot's free plan cannot send custom
   headers (headers are a paid Solo+ feature there), so on UptimeRobot
   free use the query token instead:
   `GET https://<your-app>.onrender.com/api/calls/auto/tick?token=<the secret>`
   — it still works, kept for exactly that reason. Say it plainly: a
   token in the query string can appear in access logs (Render logs
   request URLs); a header never does. Prefer the header, and rotate
   the secret if a log ever leaks it. The ping both wakes the
   instance and runs the tick. A wrong token is refused (403); no
   token and no staff session is a 401.
3. Watch it work on the call queue page — **Calling server — live**
   shows the queue, the live status, and every attempt with its
   receipt (Twilio SID when a provider is live). Without Twilio
   configured, attempts are logged as failed with the reason "no
   calling provider configured", never as completed.

No paid cron service is needed. If the ping is never set up, the
server still works — auto-calls just only run when a staff member
presses **Run now** on the same page.

## Live media-stream calls (v0.10.0, item D)

The Gather-loop call above is turn-by-turn: Twilio listens, posts the
speech, waits for the next instruction. The media-stream mode is
live-duplex instead — Twilio streams the audio both ways over a
WebSocket while the retailer talks, so there is no Gather pause between
turns. Same brain, same rules (Promise Lock, dispute in the retailer's
words, "stop calling" flips permission off, 8-turn cap).

**It is a second process, in the same service.** The bridge is
`server/media-bridge.mjs`, started by `server/start.mjs` next to the
app — but ONLY when `MEDIA_STREAM_URL` is set. It listens on
`0.0.0.0:$MEDIA_BRIDGE_PORT` (default `8080`) and reads the same
Postgres database as the app (`DATABASE_URL`, same value), so the two
processes share the database over the network. Locally:

```bash
npm run ws
```

Two environment variables, on the **app** (the bridge itself only
needs `MEDIA_BRIDGE_PORT` + `DATABASE_URL` + `GROQ_API_KEY`):

| Variable | Value |
| --- | --- |
| `MEDIA_STREAM_URL` | the bridge's public WebSocket URL, e.g. `wss://your-host:8080/media` — Twilio must be able to reach it, like the app URL |
| `MEDIA_BRIDGE_PORT` | `8080` (optional — the bridge's own port) |

**The bridge only accepts its configured path** (`/media` from
`MEDIA_STREAM_URL`, or `MEDIA_BRIDGE_PATH` to override), at most 10
concurrent streams, and at most 64 KiB per message — anything else is
closed at once. **The bridge authenticates the stream.** When the call
row is created, a random 64-hex stream token is minted on it;
`/api/call/media-twiml` hands the token to Twilio as a `<Stream>`
custom parameter, and the bridge verifies it (timing-safe compare)
before accepting the stream — a connection that only knows a CallSid,
or no token at all, is closed at once, without touching the call row.
The token value is never logged (only parameter names are). If you
connect to the bridge yourself for testing, you must present the token
from the call row (`SELECT stream_token FROM calls WHERE twilio_sid =
'…'`); `tests/media-harness.mjs` does exactly this, including the
wrong-path and missing-token rejections.

To place one, call the outbound route with the mode (staff session
required, same as a normal call):

```bash
curl -X POST https://your-app/api/call/outbound \
  -H "Content-Type: application/json" \
  -b "duemate_session=<your session cookie>" \
  -d '{"invoiceId": 1, "mode": "media-stream"}'
```

Without `MEDIA_STREAM_URL` the call answers a clean 503 ("live media
streaming is not configured") and nothing is placed. The permission
gate, call hours and Twilio-credential gate run in the same order as
the Gather mode — a blocked shop still gets 403 before any Twilio
call, and **no real Twilio call can be placed without credentials**
(state plainly: without `TWILIO_*` set, both modes answer 503 and no
phone ever rings).

**ffmpeg is required on the bridge host for spoken replies.** The
bridge speaks with gTTS (MP3) and Twilio wants raw 8 kHz mu-law audio,
so the bridge transcodes with ffmpeg — on Render the Dockerfile
installs it; on your own host `apt-get install -y ffmpeg`. If ffmpeg
is missing the bridge logs a clear error and ends the stream cleanly
instead of pretending audio was sent — and without `GROQ_API_KEY` it
cannot transcribe or run the brain at all, so the call ends after the
greeting attempt. Test the bridge locally without any of that with
`MEDIA_BRIDGE_TTS_STUB=1` (a test tone instead of real speech) — see
`tests/media-harness.mjs` (`node tests/media-harness.mjs`).

**Cost:** Twilio Media Streams is $0.0044/min **on top of** the
$0.06/min voice call to Bangladesh — a 3-minute live call is about
$0.19 ($0.18 voice + $0.01 streaming).

## The database — read this before trusting the deploy

DueMate stores everything in a managed Postgres database (v0.18.0 —
the old SQLite file is gone). On Render it is the `duemate-db`
service declared in `render.yaml` (plan `basic-256mb`, region
Singapore, Postgres 16); `DATABASE_URL` is injected from it via
`fromDatabase` and never appears in the repo. Locally it is the
connection string in `.env` — a Neon database, or the docker-compose
one (`docker compose up -d`, Postgres 16 on localhost:5432; see
`docker-compose.yml`). **The app refuses to start without
`DATABASE_URL` and never falls back to a local file.**

The schema is created by migrations (`migrations/`, run by
`npm run migrate`, by the seed, and once at server start — never
during a build). The seed (`npm run seed`) inserts the demo fixture
only when the database is empty. **Live payments still wait for
bKash merchant onboarding** (see "bKash sandbox payments" below) —
do not take real money through this deployment until that is done.
The database move (hosted Postgres) is done; the remaining gate is
the merchant account, not the database.

## Retailer identity is the phone number (v0.17.0, F-08)

DueMate has no retailer accounts — a retailer is identified by their
phone number, stored in canonical 11-digit form (`01XXXXXXXXX`;
`+880`/`880` spellings fold to the same number at write time). The
weekly Promise Lock sums locked promises by that number, across
distributors: **two shops sharing one number share one weekly cap**,
and **a number reassigned to a new retailer inherits the old
retailer's locked promises** until they expire or close. A shop with
no phone is unlinked to any retailer — it can never share a cap.

Consequences for operations:

- Creating a shop with a number another shop already uses shows a
  warning ("Another shop already uses this number — both shops share
  one weekly promise cap"). It is a warning, never a block — a shared
  family phone is legitimate, but staff should see the merge.
- If a retailer changes their number, update the shop's phone before
  promising anything: promises locked under the old number stay
  attached to the old number.
- If a number is reassigned, the new retailer's promises are refused
  against the old retailer's still-locked promises until those expire
  (a LOCKED promise whose date passes unpaid expires and counts as
  broken) or close. There is no identity override — the number is
  the identity.

## Cap privacy: what the promise options do and do not reveal (v0.17.0, F-09)

No response, receipt, or call prompt ever carries the weekly cap,
the locked total, or the remaining room as a number — that is pinned
by tests (`tests/promise-lock-leaks-01116.test.ts`, `tests/phone-lock-gaps-0130.test.ts`)
and the server validates every agreed amount against the cap after
the retailer agrees, atomically, inside the lock transaction.

One leak remains, by design, and it is stated here rather than
hidden: **which options appear depends on the room**. The promise
options (`lib/rules.ts`, `promiseOptions`) show pay-in-full only when
the invoice amount fits the room, partial only when the room is
positive but smaller than the amount, and instalments only when the
first instalment fits the room. A distributor staging invoices of
varying amounts can therefore infer the room by presence or absence
— including room consumed by *another* distributor's locks. No
figure ever appears; the inference is by elimination only.

This is accepted, not fixed. The alternative — showing every option
and refusing at lock time — would offer retailers promises the Lock
then refuses, which is worse for the retailer and no better for the
distributor: the lock decision itself is still made server-side,
atomically, and the refusal message never carries a figure. What the
options never reveal is the cap itself, the locked total, or the
room as a number — only whether a given amount would fit.

## Back up and restore the database (v0.11.16, rewritten v0.18.0 for Postgres)

The database is a managed Postgres, so a backup is a `pg_dump` — a
consistent snapshot taken while the app is running (no need to stop
it; `pg_dump` reads a single transaction).

**Locally** (docker-compose database; `pg_dump` ships with the
Postgres client tools — on Windows, install PostgreSQL and use its
`bin\pg_dump.exe`):

```bash
# From the repo root, with DATABASE_URL set (see .env.example).
pg_dump "$DATABASE_URL" > "duemate-bak-$(date +%Y%m%d).sql"
```

**On Render** (the `duemate-db` service): open the service's
**Shell** tab and run the same `pg_dump` against its `DATABASE_URL`
(the variable is already set on the service), then download the
`.sql` file — a dump that only lives on Render is not an off-site
backup. Render's own automated backups (paid tiers) are the other
option, on the database's page.

**Restore:** drop the database contents and reload the dump, then
start the app again. The start script re-runs the seed, which exits
at once when shops already exist, so a restore is never
double-seeded. Locally:

```bash
# Drop everything, then reload (psql ships with the same tools as pg_dump).
psql "$DATABASE_URL" -c "DROP SCHEMA public CASCADE; CREATE SCHEMA public;"
psql "$DATABASE_URL" -f "duemate-bak-20261208.sql"
```

## Reset the demo database (v0.11.16)

To put the demo back to its freshly seeded state (the five demo
shops, five invoices, one dispute, two promises, the DM-1042 receipt,
demo staff `demo-staff-d1` / `demo-staff-d2`):

```bash
DUEMATE_SEED_DEMO_STAFF=true node scripts/reset-demo.mjs
```

The `DUEMATE_SEED_DEMO_STAFF=true` confirmation is REQUIRED (v0.11.18):
without it the script refuses to run at all, so a mistyped
`DATABASE_URL` — or a run against a real database — can never wipe
real records. That drops the whole public schema and re-runs
`prisma/seed.mjs` (migrations first, then the fixture). It deletes EVERYTHING in
that database — your added shops, invoices, promises, calls and users
— so back it up first (above) if anything in it matters. `DATABASE_URL` points
the reset at the database to wipe; it has no default. On Render,
run it from the service's **Shell** tab so it resets the Render
database, not your laptop's copy — and stop the
service first, so the app is not writing while the schema is dropped.
The seed creates the first admin only when `DUEMATE_ADMIN_PASSWORD`
is set (in the environment or `.env`); without it, no admin exists
after the reset and `/login` says so — same as a first deploy. The reset runs the seed with DUEMATE_SEED_DEMO_STAFF=true, so the freshly seeded demo database keeps its demo staff accounts (demo-staff-d1 / demo-staff-d2).

## bKash sandbox payments (v0.10.0)

bKash Tokenized Checkout is connected on the **sandbox only**. The
"Pay with bKash" button appears on the retailer's own bills page
(v0.11.7: the retailer starts the payment on their own phone from
their one-time link — the dashboard has no Pay button any more, and
there is no staff bKash route at all). The button carries a visible
"Sandbox — test payment, no real money moves" label, and no real
money moves.

1. Create the sandbox credentials at https://developer.bka.sh
   (free, open to everyone): an app key, app secret, username and
   password.
2. Add them to Render's Environment Variables (never into the repo):

   | Variable | Value |
   | --- | --- |
   | `BKASH_USERNAME` | from developer.bka.sh |
   | `BKASH_PASSWORD` | from developer.bka.sh — **never share this** |
   | `BKASH_APP_KEY` | from developer.bka.sh |
   | `BKASH_APP_SECRET` | from developer.bka.sh — **never share this** |
   | `BKASH_SANDBOX` | `true` (sandbox; leave it — `false` is live only) |
   | `BKASH_CALLBACK_URL` | leave empty — it defaults to `NEXT_PUBLIC_APP_URL` + `/api/payments/bkash/callback` |

3. Redeploy (Manual Deploy → Deploy latest commit).
4. Test with the published bKash sandbox test wallet (from bKash's own
   docs — a test value, not a credential): wallet **`01770618575`**,
   PIN **`12121`**, OTP **`123456`**. Pay an open invoice with bKash
   (the button takes an amount, defaulting to the outstanding balance —
   part-payments are fine), complete the sandbox checkout, and the
   server verifies the payment with bKash's query API — the callback
   alone never settles anything, and the invoice settles only once
   matched payments cover it in full.

How it works: `POST /api/retailer/payments/bkash/create` (retailer
session, v0.11.7 — the staff route is deleted) mints
a `payment_attempts` row and returns bKash's checkout URL; the
retailer pays there; bKash calls `POST /api/payments/bkash/callback`
(public), which runs execute and then **always** runs the query API
before recording anything — only `transactionStatus === 'Completed'`
for the exact amount records the payment, and a duplicate callback
records nothing twice. The invoice settles only when the recorded
payments cover it in full. `GET /api/payments/bkash/status?attemptId=…`
(staff-guarded) shows one attempt.

Reservations, retries, reconciliation (v0.11.2): creating a checkout
**reserves** its amount against the invoice balance for 30 minutes —
two checkouts that together exceed the balance cannot both be
created; the second is refused with the available balance in its
error, and an expired reservation stops counting on its own. A
transient verification failure (network/timeout/5xx from bKash, or a
query saying the transaction is still pending) does **not** fail the
attempt — it parks in `pending_verification` and the callback answers
502 so bKash retries; only a terminal outcome (Failed/Cancelled/
Expired, or a verified mismatch) fails it. Verified money that cannot
be applied to its invoice (amount above the remaining balance, e.g.
two checkouts racing) is recorded as an **unmatched** payment
(`matched = 0`, so it never counts toward the balance) with an OPEN
row in `payment_reconciliations` — never dropped silently. Staff close
an open item at `POST /api/payments/bkash/reconcile` (admin-only, v0.11.7):
`{ "action": "reverify", "attemptId": … }` re-runs verification for a
`pending_verification` attempt, and `{ "action": "resolve",
"reconciliationId": …, "resolution": "apply" }` applies the payment
to the same invoice once room has opened (refused with 409 while
there is no room), while `"resolution": "note"` with a `note` closes
it with no ledger change (e.g. refunded offline). The query must also
state its currency explicitly — a missing currency settles nothing;
only an explicit `BDT` settles. The exact browser steps for one real
sandbox wallet payment (test wallet `01770618575`, PIN `12121`, OTP
`123456`) are in `docs/BKASH_SANDBOX_WALLET_TEST.md`.

**Going live is Rubai's paperwork, not code:** apply to bKash with a
trade licence, TIN, NID, bank details and a live website, receive the
live app key / secret / username / password, flip
`BKASH_SANDBOX=false` — and only after the Postgres move (above).
No live payment is taken until both are done.

## Staff accounts (v0.10.0)

Staff features (dispute resolution, call permissions, escalations,
delivery rules, phone calls, bKash create/status) need a staff account —
the old shared staff PIN is gone. Retailers never sign in.

- The seed (`npm run seed`, and the start script on Render) creates the
  first admin account — username **`admin`** — ONLY from the
  `DUEMATE_ADMIN_PASSWORD` environment variable, and only when no
  users exist yet. There is no default password: without the variable
  the seed creates no admin at all, and `/login` explains that the
  deployer must set it and re-seed. Setting the variable later, once
  any user exists, creates or resets nothing.
  **Change the admin password immediately after first deploy** — sign
  in at `/login` and you will be asked to change it before anything
  else works.
- Admins manage accounts at **`/admin`**: create staff or admin
  accounts (passwords at least 8 characters) and enable/disable them.
  A disabled account is signed out everywhere at once. New accounts
  must also change their password on first sign-in.
- Sessions last 8 hours; signing out deletes the session. There is no
  password reset by email — if an admin forgets the password, another
  admin creates a fresh account at `/admin` (or re-seed on a fresh
  database with `DUEMATE_ADMIN_PASSWORD` set, which creates a new
  first admin).

## Retailer links (v0.11.0, Phase 1 item 1b)

Retailers never sign in and never type a phone number: a shop opens
its bills through a signed one-time link its distributor sends.

- On the staff dashboard, the **Retailer links** section makes a link
  per shop (`POST /api/retailer/links`, staff-only). Each link works
  exactly once and lasts 24 hours; opening it consumes the link and
  opens a retailer session (HttpOnly cookie) bound to that shop, then
  shows only that shop's invoices at `/retailer`. An expired or
  already-used link shows an explanation instead — never any data.
- The link is HMAC-signed with `RETAILER_LINK_SECRET` (set it in
  Environment Variables — see Step 1). **In production the app
  refuses to boot without it** (fail-closed, checked at startup);
  in local dev it logs a loud warning at startup and uses a random
  per-process secret, so links stop working on every restart.** Set
  the secret once and leave it: changing it invalidates every link
  minted before the change (existing retailer sessions keep working
  until they expire).
- The retailer confirm/dispute routes check the session's shop owns
  the invoice — a link for one shop cannot touch another shop's bills,
  and a phone number in a request changes nothing. The old
  phone-lookup page is gone: without a valid link `/retailer` only
  explains how to ask the distributor for a new one. Receipt
  verification (`/receipts/verify`) is unchanged and stays public.
- Share a link the way you already reach the retailer (SMS, WhatsApp,
  in person). The link itself carries no phone number and no shop
  data beyond the signed token; only the token's SHA-256 is stored
  in the database, never the token itself.

## Receipt fingerprints + AI-endpoint limits (v0.11.0, Phase 3)

- PromiseProof receipts issued now carry an HMAC-SHA256 fingerprint
  keyed by `RECEIPT_HMAC_SECRET` (set it in Environment Variables —
  see Step 1). **In production the app refuses to boot without it**
  (fail-closed, checked at startup); in local dev it logs a loud
  warning at startup and uses a random per-process secret, so receipts
  issued before a restart stop verifying after it.** Set the secret
  once and leave it. Receipts issued before this change (plain SHA-256,
  e.g. the seeded DM-1042) keep verifying as "legacy" whatever the
  secret is.
  Receipt codes are random (`DM-` + 16 random characters), never
  sequential, so they cannot be guessed from an earlier receipt.
- The AI call endpoints (`/api/call/respond`, `/api/call/asr`,
  `/api/call/tts`) are rate-limited per staff session: **30 requests
  per 10 minutes per endpoint**. A normal demo — one turn per spoken
  exchange — never comes near it; over the limit answers 429 with a
  plain message and a `Retry-After` header. Request sizes are capped
  too: audio uploads at 10 MB and JSON bodies at 64 KB (oversized
  bodies answer 413). `/api/call/asr` runs the same shared call gate
  as the conversation endpoint before any uploaded audio reaches
  Groq: the invoice must be OPEN with no open dispute, and the shop
  must have an explicit call-permission record — a missing record is
  blocked, so no audio is ever transcribed for a shop that never
  consented or an invoice that is settled / disputed / closed.
  `/api/call/audio` is not limited: it stays public by design,
  because Twilio fetches it with no session cookie and its 16-hex
  content-hash id is the bearer token.

## About render.yaml

`render.yaml` at the repository root is the same service declared as
code (Blueprint): Docker runtime, Starter plan, the managed Postgres
database (`duemate-db`, plan `basic-256mb`, Postgres 16, Singapore),
`DATABASE_URL` injected from it via `fromDatabase`, and the same env vars. Since v0.9.0 flattened the repo,
Render finds it by auto-discovery — New → Blueprint → pick
Rubai106/DueMate, no Blueprint Path needed. The secret env vars
(`sync: false` in the file) still have to be filled in on Render's
dashboard — they are never in the file.

## Demo-day fallbacks (v0.11.16) — when the venue fights back

Check first, before the audience arrives: `GET /api/health` on the
deployed app reports, per provider (Groq, Twilio, bKash sandbox),
whether its credentials are configured and whether its endpoint is
reachable — no secrets in the response, so it is safe to open on the
projector. If a provider shows `configured: true, reachable: false`,
the provider is down or the venue network is blocking it; if it
shows `configured: false`, the key is missing on Render, not the
network.

**Venue Wi-Fi is down or flaky.** The app itself is hosted on
Render, so a dead venue network only breaks the presenter's laptop,
not the app. Tether from a phone and keep presenting — the demo URL
is unchanged. If even tethering fails, say so and move to the
recorded walkthrough (below); do not pretend a live demo is running.

**Twilio is unavailable (or not configured).** The phone call is not
the only demo: the **in-browser demo call** on the dashboard needs no
Twilio at all — it talks to Groq directly from the browser and runs
the same gates, the same Bangla brain and the same promise/dispute
flow as a phone call, with the same call log. Use it. The call queue
page says so honestly when no provider is configured: attempts are
logged as failed with the reason "no calling provider configured",
never as completed calls.

**Groq is down.** The phone call still dials and still greets: when
the AI turn fails, the TwiML falls back to the canned Bangla greeting
(`greetingFallback` in `lib/call.ts`) and the gates and the call log
still work — say the AI line is unavailable and move on. The
in-browser demo call needs Groq to converse; without it, narrate the
call queue and the receipts instead.

**The database is in a bad state.** Reset it to the seeded demo
fixture with `DUEMATE_SEED_DEMO_STAFF=true node scripts/reset-demo.mjs` (see "Reset the demo
database" above — the flag is the required demo confirmation) — from the Render shell for the deployed app — and
re-open the dashboard. It takes seconds; the seed is the same five
shops, five invoices, one dispute and two promises every time.

**Recorded walkthrough — record it before demo day.** There is no
recorded walkthrough in this repo yet: do not claim one exists. Before
demo day, record a 2-minute screen capture of the happy path (sign
in → call queue → in-browser demo call → promise locks → receipt
verifies) and keep the file on the presenting laptop. It is the last
fallback — when nothing is reachable, play it and narrate — and it is
only honest if it was recorded from this exact deployed version.

**Gateway phone (v0.12.0 — not integrated yet).** If the demo is to
include a real cellular call through the owner's Android phone, that
path is NOT built into this version: the phone proof of concept must
pass first, and the server integration does not exist yet. The
demo-day checklist for the gateway phone (charged + plugged in,
battery optimisation off, gateway app running, updates paused,
personal hotspot up, seed reset, test numbers verified) is in
`gateway/DEMO_DAY.md`, and the handset-specific PoC guide is a
separate document handed to the owner. Do not present a gateway call
on stage until the PoC has passed and the integration is built and
rehearsed; the honest fallback is the in-browser demo call above.

## Troubleshooting

| Symptom | Cause / fix |
| --- | --- |
| Build fails on Node version | Check `NODE_VERSION` is `22` in Environment Variables |
| First page load is very slow | Paid (Starter) instances do not sleep, unlike free ones — a slow first load is usually the deploy still warming up; check the Logs tab for the seed + `next start` lines |
| “Phone calls are not configured” (503) | A Twilio variable is missing on Render — check all three, then redeploy |
| Call button says “sign in required” (401) | Sign in at `/login` with a staff account first |
| Staff route says “password change required” (403) | Sign in at `/login` and change the password first — staff features stay locked until then |
| Call button says “No permission” (403) | That shop has no call permission — grant it in section 07 (default-deny: no record means no calls) |
| The shop's phone never rings | On a trial Twilio account, only verified numbers can be called — verify the number or upgrade |
| Audio says nothing on the call | gTTS needs network to Google on the host; check the Render logs for voice errors |
| My added shops/invoices vanished | The database was reset or the service is pointed at a different database — check `DATABASE_URL` on the service (it must come from the `duemate-db` database service via `fromDatabase`) and that nobody ran the demo reset (`scripts/reset-demo.mjs`) against it |
| Media bridge never starts | `MEDIA_STREAM_URL` is empty — on Render leave it empty (see the reachability note above); the bridge only starts when it is set |
| Docker build fails on apt packages | Render's Docker build needs network to Debian mirrors — retry the deploy; the Dockerfile pins nothing exotic |
