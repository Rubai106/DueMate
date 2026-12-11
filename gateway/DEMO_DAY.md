# Calling at the Congress

Use the local browser, with a typed Bangla fallback. The existing Twilio integration is frozen. Physical dispatch is disabled by default. There is no completed cellular call on record.

The proposed device is an unrooted realme narzo 70 Turbo on Android 16. Only after owner, carrier and consenting-recipient authorization, record the build, ABI, SIM slot, pinned APK and its third-party notices. Review sparkcyf/android-voice-sip-agent first and pulpoff/gsm2sip as a hardware-dependent alternative.

| Feasibility check | Evidence required |
|---|---|
| SIP registration and outbound initiation | Timestamp, permitted destination, registration log and call ID. |
| Audio | Consenting humans confirm both directions. Check DTMF, silence, latency and direction separately. |
| State and recovery | Ring, answer, busy, no answer, hang-up, Wi-Fi loss, process exit, screen off and reboot with Shizuku/background restrictions. |
| Server design if authorized | Pinned Asterisk/PJSIP, ARI/Stasis control, authenticated private trunk, expiring line lease and separate AudioSocket framing/pacing. Reconcile uncertain outcomes before retry. |

Keep personal SIM traffic outside testing. Upstream support and licensing require pinned-version review before any binary distribution. [Android voice SIP agent](https://github.com/sparkcyf/android-voice-sip-agent) · [gsm2sip](https://github.com/pulpoff/gsm2sip) · [Asterisk documentation](https://docs.asterisk.org/)

Local release candidate `41d235e78a50e4b0b7fdf1aa24881c731a21701a`.
