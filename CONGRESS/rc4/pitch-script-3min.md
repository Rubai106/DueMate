# Three-minute demo video: time-coded script and recording checklist

> **Historical document (RC4, written 12 Dec 2026 before merge).** Its "based on 0d5273d / not pushed / no CI run" statements describe the branch at that time. RC4 was later merged to `main` as `f2bdd77` (PR #6) and GitHub Actions run #90 was reported green by the team. The current state, score and verification are in [`../final-audit/`](../final-audit/README.md).

Target length **2:50–3:00**. A human team member presents on camera or as a voice-over. Do not use synthetic narration presented as a person. All data shown is the disposable demo seed. Say so on screen at 0:00 and again in the description.

| Time | On screen | Spoken (English; Bangla lines in italics are read by a Bangla-speaking team member) |
|---|---|---|
| 0:00–0:15 | Title card: "DueMate · Team SCREWERS · FinSphere". Lower third: "Demo data — no real retailers" | "Every week a Bangladeshi distributor and the shops it supplies on credit argue about one thing: what is still owed. DueMate gives both sides one record." |
| 0:15–0:35 | Landing page → "Who uses DueMate" | "Three people use it: the distributor owner, the collection staff, and the retailer, who needs no app and no account, only a one-time link." |
| 0:35–0:55 | `/register` at phone width → onboarding checklist with trial status | "A distributor creates a workspace in under a minute. The trial allows 20 shops and 100 invoices, enforced on the server. The mobile number is marked unverified. We confirm it with a call-back before AI features unlock." |
| 0:55–1:20 | Staff queue → overdue INV-221 → mint retailer link → retailer page in Bangla at 360 px | "The staff member sends the retailer a link. The retailer sees the original invoice, what has actually been paid, and the remaining balance." *"আপনার বিল, আপনিই যাচাই করুন।"* |
| 1:20–1:50 | Retailer proposes ৳20,000 by a date → read-back → confirms. Then the over-limit staging invoice shows the refusal (lock-refusal runbook) | "They can't pay everything. They propose an amount and a date. DueMate reads it back before anything is recorded. If it goes past the weekly limit the retailer set for themselves, it is refused, and staff never see that limit." |
| 1:50–2:10 | Settlement: cash recorded as pending → owner confirms → balance drops | "A promise is not a payment. Cash a collector reports stays pending until the owner confirms it. Only verified money settles an invoice." |
| 2:10–2:25 | Retailer taps "I cannot pay now" / staff queue shows the hold | "The retailer can always say no, dispute, or ask for a person. Collection stops, and the next attempt is refused." |
| 2:25–2:45 | Slide: AI approach | "AI phrases clarifying questions in Bangla. Money and dates come from code, never from the model. On a 60-case synthetic stress set we wrote ourselves, the parser makes zero unsafe acceptances. That is a safety check, not an accuracy claim. An independent Bangla review is in progress." *(Only say "in progress" if it has started; otherwise "is next".)* |
| 2:45–3:00 | Slide: honest status + ask | "Bangla reminders and promise dates exist in other tools. DueMate's focus is the step from promise to verified payment. What we still need is pilot distributors and a price they'd pay. That's our next step." |

## Recording checklist

- [ ] Fresh disposable database: `DUEMATE_DEMO_DATASET=true`, `npm run seed`, production build (`npm run build && npm start`). Re-stage the refusal invoice per `../lock-refusal-demo.md` on recording day (dates go stale).
- [ ] Browser at 1280 px for staff scenes, 360–390 px device emulation for retailer scenes. Zoom 100%.
- [ ] Bangla lines checked by a native speaker for pronunciation before recording.
- [ ] No real phone numbers, no real names, no provider keys visible. The demo seed only.
- [ ] Do not show or describe live phone calls (frozen) or real bKash payments (sandbox only).
- [ ] Time three full rehearsals aloud; the final take must be ≤ 3:00.
- [ ] Upload as instructed by the portal (the earlier record says YouTube, ≤ 3 min, mandatory). The **team leader must re-verify the format in the authenticated portal**.
- [ ] Description text: "All data in this video is synthetic demo data. AI assistance: see CONGRESS/AI-provenance.md."
