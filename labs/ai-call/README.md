# Automated Bangla call: proof

The calling computer. It can run on its own with an invented bill, or as the **calling station** for a DueMate sample workspace.

At the chosen time this PC rings a phone, an AI voice speaks Bangla, listens, reads the amount and date back, and records what happened. Nobody has to be at the screen, but **the PC must stay on**.

**What it is not:** a WhatsApp call or a mobile-network call. It rings the free Linphone app over your own Wi-Fi.

| Part | Software | Licence or terms |
|---|---|---|
| Places the call | Asterisk 20 (Docker) | GPL-2.0 |
| Phone app | Linphone | GPL-3.0 |
| Joins the AI to the call | JsSIP | MIT |
| Bangla voice | Piper, `bn_BD-google-medium` | Engine GPL-3.0; voice CC BY-SA 4.0 and CMU licence, credit required |
| Hears Bangla | Chrome's built-in speech recognition | Free, no key, not open source, no guarantee. **Chrome sends the call audio to Google.** |
| Conversation and reading amounts | `lib/ai-call/dialogue.mjs`, `bangla.mjs` (shared with DueMate) | Ours; plain rules, no AI model decides anything |

No account, card or paid service is used.

## Does it understand real people? The 10-voice check

```
npm run voices
```

A page opens in Chrome. Each person says six short things in their own words: three offers to pay, two answers about cash, and one request to stop calling. The page shows how many DueMate understood the first time, how many it would ask again, and how many it got wrong. Only the first try counts. It needs no phone and no Docker.

It tells each person first that Google Chrome turns the voice into text, so the sound goes to Google. No sound and no name is kept; the words and the verdict stay in `.runtime/voices.json` on this PC. A PC microphone is clearer than a phone line, so say that when you give the result.

## Show it: one command

Needs Docker Desktop, Google Chrome, Node 22+ and Python 3.9+. Once, run `npm ci` in the repository and `npm install` here. Then:

```
npm run demo
```

It starts the calling server, a private sample database with six invented shops, and DueMate. It checks that the voice can be heard, then prints the address, the sign-in and one line that stays up to date: **READY**, or **NOT READY** with the reason. About one minute, or three after a code change. **Ctrl+C** hangs up, reports the call and stops everything.

| Option | Use |
|---|---|
| `-- --any-hour` | Call outside 09:00 to 20:00. Sample data only |
| `-- --keep` | Keep the shops and calls from last time |
| `-- --no-browser` | Do not open the sign-in page |

It never uses your `.env` files: every setting named in them is emptied for this run.

**The phone.** In Linphone choose **Use a SIP account / third-party SIP account**:

- Username: `phone`
- Password: `PHONE_PASSWORD` from `.runtime/asterisk.env`
- Domain: this PC's address, printed by the command
- Transport: **TCP**

**Before an audience**

1. Use your own hotspot or router with internet. Many public networks stop devices from reaching each other, and speech recognition needs the internet.
2. On a new network the PC's address changes. The command says so; change the domain in Linphone.
3. Keep Linphone open on the screen. Turn off auto-lock and battery saving for it, and keep the phone charging.
4. Wait for READY before pressing **Call now**.
5. Answer after the AI has finished speaking. It does not listen while it speaks.
6. Each sample shop can be used once or twice. Start again for fresh ones.
7. Have the recording ready (below).

## Call from the live website

The live website plans the call, and this PC places it. The website must hold the same key as this PC.

1. Run `npm run live` once. The first time, it writes a key to `.runtime/live-key.txt` and stops.
2. In the hosting settings, set `AI_CALL_STATION_SECRET` to that text and wait for the deploy.
3. Run `npm run live` again and wait for READY. On the website, open a bill in Follow-up and press **Schedule AI call**.

It rings the test phone only, in the sample workspace only. The website's own contact hours apply.

## A recording as a backup

```
npm run demo:recording
```

It films one complete call through DueMate and saves `.runtime/recording/`. The call goes through the real calling server, but the "retailer" is a simulated phone with a computer voice, and the film says so all the way through. Settings are the same as for `test:duemate`.

## Run it alone, without DueMate

```
npm run setup
docker compose up -d --build --wait
npm start              # then open http://127.0.0.1:4010
```

## Connect it to DueMate

Use a sample database, never real books. Set the same secret on both sides.

1. In DueMate: `DUEMATE_DEMO_DATASET=true` and `AI_CALL_STATION_SECRET=<32+ characters>`, then run `npm run migrate` and start it.
2. Here, in PowerShell:

```
$env:DUEMATE_URL = "http://127.0.0.1:3000"
$env:AI_CALL_STATION_SECRET = "<the same secret>"
npm run station
```

3. In DueMate open a bill in Follow-up and press **Schedule AI call**.

The station only sends requests out, so it needs no open port. It gets the two spoken names, the bill's digits, the balance and today's date, and never a phone number. What each result does: [Calling](../../docs/CALLING-AND-CONFIRMATION.md#ai-call-sample-workspaces-only).

## Safety rules in the code

- The first sentence says it is an automated AI assistant and names the distributor.
- The bill is not mentioned until the person says they are the owner or handle the accounts.
- An amount counts only if there is one clear reading. A garbled "সাড়ে" is asked again, never dropped.
- A proposal needs a read-back and a yes. It stays a proposal, never a promise or a payment.
- "Don't call me" in **any** of the recogniser's guesses ends the call.
- If speech recognition fails, the call is marked Failed. Nothing is invented.
- No call audio is saved. The text of each call is in `.runtime/calls/`; delete it when finished.
- The calling server has no route to any phone network, so it cannot cost money or reach a real retailer.
- The phone is checked before a call is taken from DueMate, never after. A call that was taken is never repeated.
- As a station, every call passes DueMate's permission, contact-hour and weekly-limit checks just before dialling. On its own (`npm start`) there are no such checks. Do not use either with real retailers.

## Tests

```
npm test               # reader and conversation rules, no network
npm run test:page      # the control page in a real browser
npm run test:call      # real calls through Asterisk to a simulated phone
npm run test:duemate   # the whole loop through DueMate; settings at the top of the file
```

`npm run test:call` needs the calling server running and `npm start` stopped.

## Results (23 December 2026)

- Rule tests: 47 of 47. Simulated calls through the real calling server: 15 of 15. Checks of whole calls through DueMate: 14 of 14.
- Three live calls to one person's phone running Linphone, two of them through DueMate. Each ended with the right amount and day, read back and confirmed. In two, the first answer had to be repeated.
- One live call failed because the phone had just lost its connection. That is why the phone is now checked first.
- 64 stored samples: a **computer voice** with noise added, heard by Chrome. Of 42 amounts, 38 were right, 4 were asked again and 0 were wrong. This is our own small development set, not accuracy ([more](../../docs/JUDGE-TECHNICAL-PROOF.md#ai-that-will-not-guess-money)).
- Not tested: other speakers, regional accents, a noisy shop, iPhone, or Linphone in the background.
