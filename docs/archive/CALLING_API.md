# DueMate calling API — the real endpoints

Every endpoint below exists in this repo and is covered by tests
(`tests/calls.test.ts`, `tests/auto-call.test.ts`). Nothing here is a
proposal: the paths, the request shapes and the error codes are the
ones the code answers with. Run the suite (`npm test`) to see them
exercised.

## The honest gap, first

Live PSTN dialing needs a Twilio account (`TWILIO_ACCOUNT_SID`,
`TWILIO_AUTH_TOKEN`, `TWILIO_PHONE_NUMBER`). Without those, the
outbound route answers **503 and no call is placed** — the code never
pretends a call happened. Auto-call attempts made while unconfigured
are logged as `status: "failed", outcome: "no_provider"`, so the
dashboard shows the failure with its real reason. The in-browser
Bangla demo call (same brain, `POST /api/call/respond`) works without
Twilio and is the way to hear the AI negotiate.

## 1. Place a call — `POST /api/call/outbound`

Staff-only (session cookie). The gates run in order and Twilio is
only ever reached after all of them pass.

```json
// Request
{ "invoiceId": 12, "mode": "media-stream" }   // mode is optional; omit it for the Gather loop
// Media-stream mode needs MEDIA_STREAM_URL pointing at a publicly reachable bridge —
// unavailable on Render (Render routes only one public port); see DEPLOY.md
// ("Media bridge reachability, honestly"). Without it the call answers 503.
```

```json
// Success — 200
{ "callId": 41, "sid": "CAxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx", "status": "queued", "to": "+8801710000001", "invoice": "INV-218" }
```

| Status | When |
| --- | --- |
| 400 | `invoiceId` missing |
| 404 | invoice not found |
| 409 | dispute open, or invoice not OPEN, or outside call hours |
| 403 | shop has no call permission (default-deny: silence is not consent) |
| 503 | Twilio not configured, or `MEDIA_STREAM_URL` missing in media-stream mode |
| 502 | Twilio rejected the call (the real Twilio error is returned) |

Code: `app/api/call/outbound/route.ts`, `lib/phone.ts`
(`requestPhoneCall`), `lib/call.ts` (`canPhoneCall` — the shared
gate), `lib/twilio.ts` (`placeCall`).

## 2. The voice script — `POST /api/call/twiml?invoiceId=12`

The webhook Twilio fetches when the retailer answers, and after every
Gather. Twilio POSTs form-encoded `CallSid`, `CallStatus`,
`SpeechResult`. Every request is checked against Twilio's
HMAC-SHA1 signature (`X-Twilio-Signature`) — a missing or invalid
signature is a 403. The call is found **only** by the CallSid Twilio
POSTs, and only when it belongs to the invoice in the query — there
is deliberately no "latest live call" fallback.

The reply is TwiML: the Bangla greeting (or the AI's next line, via
`<Play>` of a gTTS file or `<Say language="bn-BD">`), then a
`<Gather input="speech" language="bn-BD">` that listens. The
conversation is the same brain as the browser demo (`lib/call.ts`):
the distributor's rules, the `[PROMISE:…]` / `[DISPUTE]` / `[NONE]`
markers. A promise the retailer agrees is locked on the server under
the Promise Lock rules; a dispute opens in the retailer's own words;
"stop calling" flips the shop's permission off. The route never
settles an invoice or records a payment.

Code: `app/api/call/twiml/route.ts`, `lib/twilio.ts`
(`buildGreetingTwiml` / `buildTurnTwiml` / `buildClosingTwiml`).

Live-duplex variant: `POST /api/call/media-twiml?invoiceId=12`
serves a `<Stream>` to the media bridge instead of the Gather loop
(same brain, same rules). See `server/media-bridge.mjs` and DEPLOY.md.

## 3. Status callback — `POST /api/call/status`

Twilio POSTs form-encoded `CallSid`, `CallStatus`, `CallDuration`
when a call changes state. Signed the same way as the TwiML route.
This route **only writes the call log** — it never settles, promises,
or changes an invoice. Answers `ok` (200) even for an unknown SID
(Twilio retries failed callbacks).

Code: `app/api/call/status/route.ts`, `lib/phone.ts`
(`applyCallStatusUpdate`).

## 4. Call log — `GET /api/calls?invoiceId=12`

Staff-only. The latest calls for one invoice, newest first.

```json
// 200
{ "calls": [
  { "id": 41, "sid": "CAxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx", "status": "completed",
    "outcome": "promise_locked", "duration": 95, "createdAt": "2026-12-01 10:04:12" }
] }
```

`status` is the telephony state Twilio reports (`queued`, `ringing`,
`in-progress`, `completed`, `busy`, `no-answer`, `failed`,
`canceled`). `outcome` is what the conversation achieved
(`promise_locked`, `dispute`, `opted_out`, `completed`, `no_answer`,
`failed`). `sid` is the receipt — a real Twilio Call SID when a
real call was placed, empty when the attempt never reached a phone.

Code: `app/api/calls/route.ts`, `lib/db.ts` (`listCallsForInvoice`).

## 5. Browser demo turn — `POST /api/call/respond`

Staff-only, rate-limited (30 requests / 10 minutes per session).
One turn of the live Bangla call in the browser: a real LLM (Groq)
converses in Bangla under the same rules and gates as the phone call.

```json
// Request
{ "invoiceId": 12, "history": [{ "role": "user", "content": "হ্যাঁ, ঠিক আছে" }] }
// Success — 200
{ "reply": "ধন্যবাদ। কবে দিতে পারবেন?", "action": { "type": "NONE" } }
```

The `action` is `{ "type": "NONE" }`, `{ "type": "PROMISE", "date":
"YYYY-MM-DD", "amount"?: number }`, or `{ "type": "DISPUTE",
"detail"?: string }`. The marker is stripped from the spoken reply.

Code: `app/api/call/respond/route.ts`, `lib/call.ts`
(`runCallTurn`).

## 6. The calling server — `GET|POST /api/calls/auto/tick`

One tick of the calling server: it picks the due invoices and dials
them (see `lib/auto-call.ts`). Two ways to call it:

- **External free ping** (the automatic trigger): send the tick
  secret as an `x-auto-call-secret` header — that is the documented
  method, and it wins when both are sent. `GET
  /api/calls/auto/tick` with that header. A supplied but wrong token
  is a 403.
- **The query token, kept for UptimeRobot free:**
  `GET /api/calls/auto/tick?token=<AUTO_CALL_TICK_SECRET>` still
  works, because UptimeRobot's free plan cannot send custom headers
  (headers are a paid Solo+ feature there) while cron-job.org's free
  plan can — dropping `?token=` would break the documented free
  UptimeRobot setup. Say it plainly: a token in the query string can
  appear in access logs (Render logs request URLs); a header never
  does. Prefer the header; use the query token only when the ping
  service cannot send headers, and rotate the secret if a log ever
  leaks it.
- **A signed-in staff member** (the admin "Run now" button): no
  token needed. No token and no session is a 401.

When `AUTO_CALL_TICK_SECRET` is unset, token auth is unavailable
(fail closed) and only a staff session works — the response says so
(`tickSecretConfigured: false`).

```json
// 200 — a tick that ran
{ "ran": true, "attempted": 2, "placed": 1, "failed": 1,
  "attempts": [
    { "invoiceId": 12, "invoiceNumber": "INV-218", "status": "queued", "outcome": "", "sid": "CAxxxx…" },
    { "invoiceId": 14, "invoiceNumber": "INV-220", "status": "failed", "outcome": "no_provider", "sid": "" }
  ],
  "tickSecretConfigured": true }
// 200 — a tick that did not run (disabled, or outside the window)
{ "ran": false, "reason": "outside the auto-call window (10:00–18:00 Asia/Dhaka)",
  "attempted": 0, "placed": 0, "failed": 0, "attempts": [], "tickSecretConfigured": true }
```

Render's free tier sleeps after ~15 minutes idle, so no in-app timer
can be trusted to wake it — the ping both wakes the instance and
runs the tick. There is no `setInterval` pretending otherwise. Setup:
a free cron-job.org (or UptimeRobot) monitor hitting the tick every
15 minutes — send the secret as an `x-auto-call-secret` header
(cron-job.org: Advanced → Request headers), which is the documented
method. UptimeRobot's free plan cannot send custom headers, so there
the query token is the only free option:
`GET /api/calls/auto/tick?token=<AUTO_CALL_TICK_SECRET>` — kept
working for exactly that reason. A token in the query string can
appear in access logs (Render logs request URLs); a header never
does. Prefer the header, and rotate the secret if a log ever leaks
it. See DEPLOY.md ("Auto-call (calling server)").

Code: `app/api/calls/auto/tick/route.ts`, `lib/auto-call.ts`
(`runAutoCallTick`, `selectAutoCallCandidates`).

## 7. Auto-call settings — `GET|POST /api/calls/auto/settings`

- `GET` (staff): `{ "settings": { "enabled": true, "windowStart":
  "10:00", "windowEnd": "18:00", "daysOverdue": 1, "maxPerDay": 1 },
  "role": "admin" }` — the role tells the UI whether the form is
  editable. The window here is the AUTO-call window for this
  distributor (v0.11.18): automatic calls follow it, manual calls
  follow the global `CALL_HOURS_START`/`CALL_HOURS_END` window
  instead — see "The gates, in one place" below.
- `POST` (admin only): the same fields, partial updates allowed.
  Strict validation — a bad value is a 400 with the reason, never a
  silent clamp. `daysOverdue` 0–30, `maxPerDay` 1–5, windows `HH:MM`
  24-hour.

Code: `app/api/calls/auto/settings/route.ts`, `lib/db.ts`
(`getAutoCallSettings` / `saveAutoCallSettings`).

## 8. Live view data — `GET /api/calls/auto/recent`

Staff-only. What the "Calling server — live" section on the call
queue page polls every 5 seconds:

```json
// 200
{ "settings": { "enabled": true, "windowStart": "10:00", "windowEnd": "18:00", "daysOverdue": 1, "maxPerDay": 1 },
  "twilioConfigured": false,
  "queue": [ { "invoiceId": 12, "number": "INV-218", "shopName": "Karim Traders",
               "amount": 15000, "dueDate": "2026-11-28", "daysOverdue": 3 } ],
  "skipped": [ { "invoiceId": 14, "number": "INV-220", "shopName": "Rahela Store",
                 "reason": "Dispute open — the Gate blocks this call." } ],
  "recent": [ { "id": 41, "sid": "CAxxxx…", "status": "completed", "outcome": "promise_locked",
                "source": "auto", "duration": 95, "createdAt": "2026-12-01 10:04:12",
                "shopName": "Karim Traders", "invoiceNumber": "INV-218", "amount": 15000,
                "greeting": "আসসালামু আলাইকুম, আমি DueMate থেকে বলছি। …" } ] }
```

`source` is `auto` (calling server) or `manual` (staff tap).
`greeting` is the Bangla line the retailer hears — the latest AI
line from the call's stored turns, or the canned greeting when the
call has no turns yet.

Code: `app/api/calls/auto/recent/route.ts`, `lib/db.ts`
(`listRecentCalls`).

## The gates, in one place

Every call — manual or automatic — passes the same gate
(`lib/call.ts` `canPhoneCall`): the invoice exists and is OPEN, no
open dispute, the shop explicitly allows calls (default-deny). The
auto-call adds its own: at least `daysOverdue` days past due, no
active unexpired promise covering the invoice, inside the admin's
window, and no more than `maxPerDay` auto-calls for that invoice
today. The manual call adds the staff call-hours window
(`CALL_HOURS_START`/`CALL_HOURS_END`, default 09:00–20:00 Dhaka).

Two windows, one rule each (v0.11.18, review P2): an AUTOMATIC call
follows the distributor's own auto-call window (set in the dashboard,
per distributor) — the scheduler enforces it before dialling, and
the outbound call does NOT re-check the global window for it. A
MANUAL call (staff tap) follows the global window only. Before this
fix the outbound call checked the global window for both, so a
distributor window of 21:00–23:00 was approved by the scheduler at
21:30 and then refused at the dial — recorded as failed.
