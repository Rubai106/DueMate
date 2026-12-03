# Demo-day checklist — gateway phone (DueMate, v0.12.0)

**Status: the gateway is NOT integrated in v0.12.0.** The phone proof
of concept (see the separate handset-specific PoC guide handed to the
owner) must pass first, and the server integration (brief §16 item
21) does not exist yet. Until both are done and rehearsed, **do not
present a gateway call on stage** — the honest fallback is the
in-browser demo call, labelled as a browser call.

This checklist is for the day the gateway path is real. Run it
top-to-bottom the morning of the demo, and again 30 minutes before
going on stage.

## Gateway phone (owner's realme narzo 70 Turbo, Android 16)

- [ ] Phone **charged and plugged in** (charger + cable + a phone
      stand on the demo table).
- [ ] **Battery optimisation OFF** for Voice SIP Agent and Shizuku;
      auto-launch, background activity, and foreground activity ON;
      app locked in Recents; Sleep standby optimisation OFF.
- [ ] **Gateway app running** — Voice SIP Agent open, Health screen
      shows Registered + Shizuku running. Do not swipe it away.
- [ ] **Shizuku running** — started by hand after the last reboot
      (wireless debugging on → Shizuku Start → open the app once).
      If the phone rebooted since the last check, Shizuku is off
      until you do this.
- [ ] **OS and app updates PAUSED** — a system update can silently
      disable the gateway. Do not accept an update on demo day.
- [ ] Gateway SIM has balance; "SIM for PBX calls" is the gateway
      SIM's slot; dial-out prefixes still restricted to
      `+880,880,01`; Wi-Fi calling OFF for the gateway SIM.
- [ ] Personal SIM excluded from inbound takeover
      (`inboundExcludedSlots`) — the gateway must never intercept
      the owner's personal incoming calls.

## Network (personal hotspot topology — venue Wi-Fi unused)

- [ ] **Personal hotspot UP** on the laptop (or the agreed hotspot
      device); gateway phone joined to it; Ubuntu VM bridged to the
      hotspot interface — phone, VM, and laptop on ONE subnet.
- [ ] Asterisk running on the VM; `pjsip show contacts` shows the
      `android-gw` contact with the phone's current IP.
- [ ] Internet reachable from the VM: `curl` to `api.groq.com`
      works (the AI leg needs it — DueMate is not offline).
- [ ] Receiving phone (test handset) switched on, on normal mobile
      signal — it must never be the gateway phone itself.

## DueMate app + data

- [ ] **Seed reset** to the pristine demo fixture (5 shops / 5
      invoices / 2 promises / 1 receipt DM-1042 / ৳50,700
      distributor-1 outstanding):
      `DUEMATE_SEED_DEMO_STAFF=true node scripts/reset-demo.mjs`
      — on the machine serving the demo, with the app stopped first.
- [ ] App up; `GET /api/health` shows Groq configured + reachable.
      If Groq shows unreachable, the phone call still dials and
      greets (canned fallback), but the AI conversation will not
      run — say so and move on.
- [ ] **Test numbers verified** — the numbers you will call on
      stage have agreed to receive the call, and a test call to
      each one connected with two-way audio in the last hour.
- [ ] Twilio fallback working (the in-browser demo call + the
      Twilio path, whichever the demo uses if the gateway fails).

## Rehearsal (do this before the audience arrives)

- [ ] Full call flow rehearsed **on the personal-hotspot topology**
      (laptop + gateway phone + receiving phone on ONE hotspot):
      overdue invoice → queue → gateway call → retailer confirms
      balance → realistic promise negotiated → backend rejects an
      excessive promise → acceptable promise confirmed and locked →
      receipt verifies → payment reconciled, outstanding updates.
- [ ] One full dry run of the **fallback** too: gateway phone
      switched off, demo continues on the in-browser call, labelled
      honestly as a browser call.
- [ ] Recorded 2-minute walkthrough on the presenting laptop as
      the last fallback (recorded from this exact deployed version).

## If something fails on stage

1. Gateway not registered → restart Shizuku by hand, open the app
   once, re-check `pjsip show contacts`. If it does not come back
   in 5 minutes, switch to the in-browser demo call and say so.
2. Call connects but no audio → end the call, check the audio
   setting (Direct telephony + mute OFF first, Automatic + mute ON
   second), re-run one test call. If audio is still one-way, stop
   using the gateway for this demo.
3. Venue Wi-Fi or hotspot dies → tether from a phone; the demo URL
   is unchanged. If nothing is reachable, play the recorded
   walkthrough and narrate — do not pretend a live demo is running.
4. Never fake a call. A browser call is labelled a browser call; a
   gateway call is labelled a gateway call.
