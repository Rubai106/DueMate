# bKash sandbox wallet test — one real payment, end to end

This is the exact procedure to finish the one thing that cannot be
proven from a developer machine: a real payment through bKash's
sandbox checkout page, with a real wallet login, OTP and PIN. No real
money moves anywhere in this test — the sandbox is test money only.

Status: the server side is proven (16 automated tests in
`tests/bkash-callback-hardening.test.ts` cover the callback the way
bKash really sends it, duplicate callbacks, wrong amounts, and the
status check). What is NOT proven yet is the live round-trip below:
creating a checkout against the real sandbox, and completing the
wallet payment in a browser. That needs the sandbox credentials and a
browser — both are Rubai's steps.

## What you need first

1. **Sandbox credentials from bKash** (free, open to everyone):
   create them at <https://developer.bka.sh> — an app key, app
   secret, username and password.
2. **Put them in Render's Environment Variables** (never in the repo,
   never in chat):
   `BKASH_USERNAME`, `BKASH_PASSWORD`, `BKASH_APP_KEY`,
   `BKASH_APP_SECRET`. Leave `BKASH_SANDBOX=true`.
   Leave `BKASH_CALLBACK_URL` empty — it defaults to your app URL +
   `/api/payments/bkash/callback`.
3. **Redeploy** (Manual Deploy → Deploy latest commit) and wait for
   it to go live.
4. **An open invoice** on the live app, and **that shop's retailer
   link** (the one-time link from the dashboard — the payment starts
   from the retailer's own bills page, not from the dashboard).

## The test wallet (public sandbox values, from bKash's own docs)

| Field | Value |
| --- | --- |
| Wallet number | `01770618575` |
| OTP | `123456` |
| PIN | `12121` |

These are test values published by bKash for the sandbox — not real
credentials, and safe to use here. Never use a real wallet number,
real OTP or real PIN in the sandbox.

## Steps (phone browser)

1. On the phone, open the shop's **retailer link** (the one-time link
   — paste it into the phone browser if it arrived elsewhere).
2. On the shop's bills page, find the open invoice and tap **Pay
   with bKash**. The button says "Sandbox — test payment, no real
   money moves".
3. Enter an amount (the outstanding balance is filled in by default;
   a smaller part-payment is fine too) and confirm.
4. The phone goes to bKash's sandbox checkout page
   (`sandbox.payment.bkash.com`). Enter wallet **`01770618575`**
   and tap next.
5. Enter OTP **`123456`** when asked.
6. Enter PIN **`12121`** and confirm the payment.
7. bKash sends the phone back to DueMate
   (`/api/payments/bkash/callback?paymentID=…&status=success`).
   You should see a plain page saying **"Payment recorded"** with
   the amount, the invoice number, and either "settled in full" or
   how much is still outstanding.

## What to check after

- On the retailer's bills page (paste the shop link again), the
  invoice shows the payment: paid amount up, remaining balance down,
  and `SETTLED` if the payment covered it in full.
- On the staff dashboard, the payment appears under that invoice
  with the bKash transaction ID (`trxID`).
- **Refresh the "Payment recorded" page once.** It should now say
  "Payment already recorded" and the paid total must NOT go up a
  second time — that is the duplicate-callback check.
- If you paid less than the full balance, the invoice stays `OPEN`
  with the remaining amount — that is correct, not an error.

## If something goes wrong

| What you see | What it means | What to do |
| --- | --- | --- |
| No "Pay with bKash" button | The sandbox credentials are not set on Render | Check the four `BKASH_*` variables in Render and redeploy |
| bKash page says the credentials are invalid | Wrong or expired sandbox credentials | Re-create them at developer.bka.sh and update Render |
| "Payment could not be confirmed" page | bKash did not confirm the payment (wrong OTP/PIN, or the payment failed at bKash) | No money was recorded. Try again from the bills page with the wallet values above |
| "Still checking with bKash" page | bKash has not confirmed yet | Wait a few minutes and check the bills page. If it is still not there, staff can re-check it from the dashboard (bKash reconcile → re-verify) — do not pay a second time first |
| "Payment cancelled" page | You tapped cancel/back on the bKash page | No money was taken. Start again from the bills page |
| The payment went through at bKash but nothing shows in DueMate | The callback redirect did not reach the app | Staff re-verify from the dashboard (bKash reconcile → re-verify). If that also fails, note the bKash transaction ID from the bKash page and report it — do not pay again |

## What this test does NOT prove

- **Real (live) payments.** The sandbox is test money. Taking a
  live payment needs a real bKash merchant account (trade licence,
  TIN, NID, bank details, live website), the live credentials, and
  `BKASH_SANDBOX=false` — that is paperwork, not code, and nothing
  here should be flipped to live until it is done.
- **A second wallet.** Only the published test wallet above has been
  tried. Any other sandbox wallet number would need its own OTP/PIN
  from bKash's docs.
