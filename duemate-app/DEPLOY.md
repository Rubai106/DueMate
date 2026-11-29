# Deploying DueMate on Render

This is the click-by-click guide for putting DueMate on the internet so
Twilio can reach it (real phone calls) and payment providers can call it
back later. No code knowledge needed — just accounts and copy-paste.

## Before you start

You need three accounts, all free to create:

1. **Render** — the host. Sign up at https://render.com (use "Sign up
   with GitHub" so it can see your repositories).
2. **Groq** — the AI voice. Free key at https://console.groq.com
   (you already have one if the browser call works).
3. **Twilio** — the phone calls. Sign up at https://www.twilio.com/try-twilio
   (see the Twilio section below).

## Step 1 — Create the web service (recommended path)

Render offers two ways to deploy this repo. Use **this one**: a Web
Service created in the dashboard with a Root Directory. (The other way,
a Blueprint from `render.yaml`, also works — see "About render.yaml"
below — but the dashboard path is simpler for this repo, because the
app lives in the `duemate-app/` folder while the repo root is the
GitHub Pages demo site.)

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
   | **Root Directory** | `duemate-app` |
   | Runtime | Node |
   | Build Command | `npm install && npm run build && npm run seed` |
   | Start Command | `npm start` |
   | Instance Type | Free |

   Root Directory matters: it tells Render the app lives in the
   `duemate-app/` folder, and the build/start commands run from there.
   The Build Command ends with `npm run seed` so the labelled demo
   dataset is created on first deploy (see "The database" below).

6. Scroll to **Environment Variables** and add these (leave the
   values empty for now where noted — you fill them in Step 2):

   | Variable | Value |
   | --- | --- |
   | `NODE_VERSION` | `22` |
   | `GROQ_API_KEY` | your Groq key |
   | `DUEMATE_STAFF_PIN` | pick any PIN, e.g. a 4–6 digit number you will remember |
   | `TWILIO_ACCOUNT_SID` | from the Twilio console (Step 3) |
   | `TWILIO_AUTH_TOKEN` | from the Twilio console (Step 3) — **never share this** |
   | `TWILIO_PHONE_NUMBER` | the number you rent on Twilio, e.g. `+1…` (Step 3) |
   | `NEXT_PUBLIC_APP_URL` | leave empty for the first deploy, fill in after Step 2 |
   | `CALL_HOURS_START` | `09:00` (optional — this is the default) |
   | `CALL_HOURS_END` | `20:00` (optional — this is the default) |

   Never paste a real key into chat, a screenshot, or the repo — only
   into Render's Environment Variables page.

7. Click **Create Web Service**. Render builds the app (about 2–4
   minutes). Watch the Logs tab: you want to see `Build successful`
   and then `Your service is live 🎉`.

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
2. Scroll to **07 · Responsible AI** and unlock the staff PIN (the one
   you set as `DUEMATE_STAFF_PIN`).
3. Find an open invoice in the call queue (section 02) and click
   **📞 Call by phone**.
4. Answer your verified phone. The Bangla AI greets you, asks about the
   balance, and listens. Agree a day — the promise locks on the server.
   Say the bill is wrong — a dispute opens in your words. Say "আর ফোন
   করবেন না" — the shop's permission flips off and no further calls go
   out.

## The database — read this before trusting the deploy

DueMate stores everything in a SQLite file (`data/duemate.db`).
**On Render's free tier that file is ephemeral: it can be lost on a
redeploy or a restart.** That is why the Build Command runs
`npm run seed` — every deploy recreates the labelled demo dataset
(4 shops, 4 invoices, receipt DM-1042), so the demo always works.
But anything you add through the UI — new shops, invoices, promises,
call logs — can disappear without warning.

**Live payments must wait for the Postgres move.** Do not take real
money through this deployment. The database move (hosted Postgres,
e.g. Neon or Supabase free tier) lands with the bKash payments build,
and only then is the data safe.

## About render.yaml

`duemate-app/render.yaml` is the same service declared as code
(Blueprint): same build/start commands, same env vars. It is a
reference, not the recommended path, because Render looks for
`render.yaml` at the **repository root** by default — and this repo's
root is the GitHub Pages demo site. To use the Blueprint instead of
the dashboard: Render Dashboard → New → Blueprint → pick
Rubai106/DueMate → set **Blueprint Path** to `duemate-app/render.yaml`
(Render lets you point at a non-root file during setup). The secret
env vars (`sync: false` in the file) still have to be filled in on
Render's dashboard — they are never in the file.

## Troubleshooting

| Symptom | Cause / fix |
| --- | --- |
| Build fails on Node version | Check `NODE_VERSION` is `22` in Environment Variables |
| First page load is very slow | Free tier sleeps after ~15 min idle; the first request wakes it (~30–60 s), then it is fast |
| “Phone calls are not configured” (503) | A Twilio variable is missing on Render — check all three, then redeploy |
| Call button says “staff PIN required” (401) | Unlock the PIN in section 07 first |
| Call button says “Outside call hours” (409) | Calls run 09:00–20:00 Dhaka by default; change `CALL_HOURS_START`/`CALL_HOURS_END` if needed |
| Call button says “No permission” (403) | That shop opted out — flip it back on in section 07 |
| The shop's phone never rings | On a trial Twilio account, only verified numbers can be called — verify the number or upgrade |
| Audio says nothing on the call | gTTS needs network to Google on the host; check the Render logs for voice errors |
| My added shops/invoices vanished | The free disk is ephemeral (see "The database" above) — redeploy reseeds the demo data |
