# Auto-call tick setup — the 15-minute trigger

DueMate's calling server only dials when something triggers it. There
is no timer inside the app that can be trusted to wake it up: on
Render's free tier the server sleeps after about 15 minutes idle, so
the trigger is a free outside ping that hits the tick address every
15 minutes. The ping both wakes the server and runs the tick. That is
the whole mechanism — nothing else starts auto-calls.

## What to set up (Rubai's step — one free account)

1. **Make the secret.** Pick a long random value, for example:
   `openssl rand -hex 32`
   This is the tick secret. Never share it, never paste it in chat.
2. **Put it in Render.** In the DueMate service on Render, under
   Environment Variables, add:
   - Name: `AUTO_CALL_TICK_SECRET`
   - Value: the secret from step 1
   Then redeploy (Render restarts the service when a variable changes).
3. **Create a free monitor at cron-job.org** (or UptimeRobot — see the
   note below) that hits this address every 15 minutes:
   - Method: `GET`
   - URL: `https://<your-app>.onrender.com/api/calls/auto/tick`
     (replace `<your-app>` with your real Render service name)
   - Header: `x-auto-call-secret: <the secret from step 1>`
     (cron-job.org: Advanced → Request headers)
   - Schedule: every 15 minutes
4. **Done.** No paid cron service is needed. If the ping is never set
   up, the server still works — auto-calls just only run when a staff
   member presses **Run now** on the call queue page.

## UptimeRobot free — the one difference

UptimeRobot's free plan cannot send custom headers (headers are a
paid Solo+ feature there). On UptimeRobot free, use the query token
instead — same address, same secret, in the URL:

`GET https://<your-app>.onrender.com/api/calls/auto/tick?token=<the secret>`

Say it plainly: a token in the URL can appear in access logs (Render
logs request URLs); a header never does. Prefer the header (cron-job.org);
use the query token only when the ping service cannot send headers, and
rotate the secret if a log ever leaks it.

## What a successful ping looks like

- **Status 200, with a JSON body** like:
  `{"ran": true, "attempted": 0, "placed": 0, "failed": 0, "attempts": [], "tickSecretConfigured": true}`
  That means the tick ran. `attempted` is how many due invoices it
  looked at; `placed` is how many calls it actually dialled. Zeroes
  are normal when nothing is due.
- **Status 401** — no secret and no staff signed in. The ping is not
  sending the secret (check the header name and value).
- **Status 403** — a secret was sent but it is wrong. Check the value
  against Render's Environment Variables.
- If `tickSecretConfigured` is `false`, `AUTO_CALL_TICK_SECRET` is not
  set on the server — the outside ping cannot authenticate, and only a
  signed-in staff member can run a tick.

## How to check it is working

On the call queue page, **Calling server — live** shows the queue,
the live status, and every attempt with its receipt (a Twilio SID when
a calling provider is live). Without Twilio configured, attempts are
logged as failed with the reason "no calling provider configured" —
never as completed. A tick that ran but found nothing due still
reports `ran: true`.

## Verified end to end (v0.19.0)

Against a throwaway database (`audit_a_tick` schema, dropped
afterwards) on a local server (port 3101), with one shop and one
overdue invoice (INV-AUDIT-TICK, ৳12,000, due 2026-12-08) and no
calling provider configured, the tick route answered:

- no auth → **401**
- wrong token → **403** (`{"error":"bad auto-call tick token"}`)
- dry-run preview (`?dryRun=1`) → **200**, listing INV-AUDIT-TICK
  as due (1 day overdue), recording nothing
- live run → **200**:
  `{"ran":true,"attempted":1,"placed":0,"failed":1,"attempts":[{"invoiceId":1,"invoiceNumber":"INV-AUDIT-TICK","status":"failed","outcome":"no_provider","sid":""}],"tickSecretConfigured":true}`
  — the attempt was recorded in the calls log as `no_provider`,
  source `auto`: an honest failure, never a pretend call
- a second live run straight after → **200** with `attempted: 0` —
  the once-per-day cap held

The public database was untouched throughout (5 shops, permission
table unchanged). A real dialled call still needs a calling provider
(Twilio) configured — that is Rubai's step, not this setup.
