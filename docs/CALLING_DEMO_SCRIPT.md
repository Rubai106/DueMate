# DueMate calling — demo script for the judges

~5 minutes. Say the provider gap FIRST — it is the one thing that
would look like overselling if it came out later, and stating it
upfront is what makes everything after it believable.

## 0. The gap, up front (15 seconds)

> "DueMate calls overdue retailers itself and shows you the calls
> happening. One honest limit: live phone calls need a Twilio
> account, and we don't have one yet — every provider refused to
> verify our number. So today you'll see the real system run, the
> real logs, and the real failure reason where a phone call would
> go. Nothing here is faked to look like a call."

## 1. The brain, in the browser (90 seconds)

Dashboard → **Call queue** → **Bangla AI call — demo**.

- Pick a callable shop (the list defaults to one that can be called).
- Press play on the script, or use **LiveCall**: speak as the
  retailer. The AI answers in Bangla, inside the distributor's
  rules — it never agrees a date past the latest allowed, never
  above the weekly cap, never a discount.
- Agree a date: the promise locks on the server (show it in
  **Promises**). Raise a problem instead: a dispute opens in your
  own words (show it in **Disputes**). Say "আর ফোন করবেন না": the
  shop's permission flips off and the call ends.

Point: this is the same brain the phone call uses
(`lib/call.ts`) — the demo is not a separate script.

## 2. The calling server, live (90 seconds)

Same page, **Calling server — live** section.

- The worker's queue: which invoices are due for an auto-call and
  how many days overdue. Open "Why the others were not called":
  disputes, do-not-call shops, active promises, settled invoices —
  each with its reason.
- Press **Run now**. The tick runs: attempted / placed / failed.
  Without a provider, the attempts appear in the table as
  `failed` — outcome "No provider configured", no SID. That is the
  honest behaviour, not a bug: the attempt is logged, and the
  once-per-day rule counts it, so it is not retried until tomorrow.
- With a provider configured, the same table shows the real call:
  status moving `queued → ringing → in-progress → completed`, the
  Twilio SID in the receipt column, the Bangla line the retailer
  hears.
- Admin timing (admin account): the **Auto-call timing** form —
  enable/disable, the 10:00–18:00 window, days overdue before the
  first call, max calls per invoice per day. Change the window and
  save; the next tick obeys it.

## 3. The proof behind it (60 seconds)

- Open `docs/CALLING_API.md` in the repo: every endpoint with its
  real request/response and error codes — `POST /api/call/outbound`,
  the TwiML and status webhooks, `GET /api/calls`, the auto-call
  tick/settings/recent endpoints. Nothing documented that does not
  exist.
- Show the tests: `tests/calls.test.ts` and
  `tests/auto-call.test.ts` — selection, every gate, the window,
  the once-per-day rule, the no-provider failure being logged.
  `npm test` green.
- Show the code path once: `lib/auto-call.ts`
  (`selectAutoCallCandidates` → `runAutoCallTick`) reuses
  `lib/phone.ts` (`requestPhoneCall`) and the same gate
  (`lib/call.ts` `canPhoneCall`) as the manual "Call by phone"
  button. An auto-call is the same call, placed by the server.
- Show the trigger honestly: Render's free tier sleeps, so no
  in-app timer is claimed — a free cron-job.org ping hits
  `GET /api/calls/auto/tick` every 15 minutes with the secret as an
  `x-auto-call-secret` header, and wakes the instance.
  `AUTO_CALL_TICK_SECRET` is the only credential, and the tick
  refuses a wrong token (403). (`?token=…` still works, kept for
  UptimeRobot's free plan, which cannot send custom headers — but a
  query token can appear in access logs, so the header is the
  documented method.)

## 4. Close (15 seconds)

> "The day a Twilio account verifies, nothing in the app changes
> except three environment variables — the same queue, the same
> gates, the same log, now dialing real phones with real receipts."

## If something goes wrong live

- **Run now says "outside the window":** the tick only runs
  inside the admin window (default 10:00–18:00 Dhaka). Widen it
  in the form, or run the demo call instead — the demo has no
  window.
- **The live view shows failed attempts:** that is the
  no-provider state, expected until Twilio is configured. Say so
  and move on — do not hide it.
- **Groq is down:** the phone call falls back to the canned
  Bangla greeting (`greetingFallback`); the demo says the AI line
  is unavailable. The gates and the log still work.
