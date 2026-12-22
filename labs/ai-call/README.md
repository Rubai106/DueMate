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

## Run it

Needs Docker Desktop, Google Chrome, Node 22+ and Python 3.9+.

```
npm install
npm run setup          # prints the Linphone settings
docker compose up -d --build
npm start              # then open http://127.0.0.1:4010
```

In Linphone choose **Use a SIP account / third-party SIP account** and enter:

- Username: `phone`
- Password: `PHONE_PASSWORD` from `.runtime/asterisk.env`
- Domain: the address printed by setup
- Transport: **TCP**

The phone must be on the same Wi-Fi as the PC, with Linphone open.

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

- 22 of 22 rule tests, the control-page test and 13 of 13 real calls to the simulated phone passed.
- One live call to a real phone running Linphone completed: 83 seconds, one missed first answer, ending in a read-back and a "জি".
- Not tested: many different speakers, regional accents, a noisy shop, iPhone, or Linphone closed in the background.
