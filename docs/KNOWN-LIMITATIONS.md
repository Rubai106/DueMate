# Known limitations (v0.28.0)

These are stated plainly so nobody has to discover them in production.

## Not validated with people

- **No user research, customers, pilot or revenue.** Usability, willingness to pay and impact are hypotheses ([RESEARCH-AND-VALIDATION.md](RESEARCH-AND-VALIDATION.md)).
- **Reported cash is shown, not proven.** The shop sees cash an SR or staff member reported on its bill, and can say it is wrong. Cash that nobody records stays invisible unless the shop speaks up. The shop has to open its link to see it; nothing is sent to it.
- **Correcting a wrong cash entry takes several steps:** decide the dispute, reject the wrong entry, record the right amount, confirm it. DueMate keeps the time a cash entry was confirmed, but not which owner confirmed it.
- **Bangla wording** was written by the team and has not been reviewed by retailers or a professional translator.

## Product scope

- **The AI call is a demonstration (off unless `AI_CALL_STATION_SECRET` is set).** Sample workspaces and a registered test phone only. It is not a WhatsApp or mobile-network call. It needs a Windows PC with Docker and Chrome switched on, makes one call at a time, and depends on Chrome's free speech recognition, which has no guarantee and sends the audio to Google. One person has tested it by voice (three completed calls; the amount and day were right each time, and in two of them the first answer had to be repeated); the phone app can lose its connection: a call then waits up to 15 minutes, but one lost while dialling ends as Not reachable; what someone says while the AI is speaking is not heard; accents, noisy shops and iPhones are untested. The call that checks cash was tried with a computer voice on a simulated phone, not yet with a person. The person's own "yes, I am the owner" is the only identity check. Calling real retailers needs a phone line that costs money, legal advice, and **a new permission**: the retailer page says calls come from a person and that the permission does not cover automated calls.
- **No retailer is called by DueMate.** **Call retailer** opens the device's own dialler through a `tel:` link. DueMate cannot know whether the call connected, how long it lasted or what was said. Staff record what happened afterwards, from eight outcomes.
- **Practice** is a scripted browser conversation for training, not a call. On real data it cannot create a commitment.
- **No SMS, WhatsApp API or push notifications.** WhatsApp links only open the user's own WhatsApp with a prepared message.
- **Retailers answer through a one-time link (24 h), or staff record their answer in person.** A retailer with no smartphone and no in-person contact cannot answer a proposal. The proposal then stays "awaiting" and expires after 14 days or on its date.
- **Proposals amend by superseding.** There is no counter-offer thread; the retailer declines, and staff record new terms.
- **Distributor commitments have no reminders.** Due dates appear on the profile and Promises page, but nothing alerts the assignee.
- **Dispute evidence** accepts notes and PNG/JPEG photos up to 2 MB, stored in the database. There are no PDFs, no virus scanning beyond type checks, and no retention schedule specific to evidence.
- **Dispute decisions never move money.** A credit note must be prepared and approved separately, then linked. This is deliberate, but it adds a step.
- **bKash** is sandbox only. **Partner API** is read-only invoices.
- **Reading a khata photo with AI** can misread a digit, a name or a note. The row sums and the page total catch many wrong digits, not all, so a person checks every row. It was tried on one photographed page and made-up pages in handwriting fonts, not yet on a range of real shop khatas. About 30 rows fit in one photo. The free plan allows about 100 pages a day for the whole site, and one business may use 40 of them; after that the screen says when to try again, or the server's own reader (printed text only) can be used.
- **The AI** (Groq) is optional. It phrases replies, transcribes speech and copies khata photos; it makes no decisions. Its Bangla transcription accuracy has not been measured on real retailer speech.

- **The in-person answer is staff-attested and uses the staff member's device.** The amount must be typed to confirm or decline, but it is shown on the same screen and DueMate cannot verify who typed it — a dishonest staff member could fake it. It is recorded as "retailer, in person, on <staff>'s device" under that staff member's name. This is weaker evidence than the retailer's own link, and is meant only for when the retailer is present.
- **A bill link cannot be sent while any of the retailer's bills is disputed.** The collection-policy engine blocks `retailer_link` for the whole shop during a dispute, including the link a retailer would use to see a dispute decision or confirm terms on another bill. This rule is deliberate and pinned by tests, so v0.25.0 left it unchanged. Staff can use the staff-attested in-person hand-over or wait for the decision. It should be revisited with the owner.
- **Contact hours apply to every contact route (v0.26.0).** Calls, visits and bill links started by staff are refused outside the workspace window (default 09:00–20:00 Bangladesh time; Settings → Contact rules). Whole hours only: opens 06:00–12:00, closes 18:00–23:00. The frozen auto-call code keeps its own window. Recording a field visit on the SR app after the window closes is also refused, so record visits during the day.
- **A corrected phone number needs the retailer's permission again (v0.26.0).** It is no longer read as an opt-out, but calls stay blocked until the retailer grants permission for the new number (their link, or recorded in person). A retailer who really opted out stays opted out across the correction — the withdrawal is preserved, not relabelled.
- **Legacy over-recorded cash is flagged, not fixed.** An old pending entry larger than its bill (e.g. ৳9,999 on ৳300) cannot be confirmed. The owner rejects it with a reason and records the right amount; nothing is rewritten automatically.
- **Weekly attempt limits still block repeat contact.** They sit on top of the one contact window above (default 09:00–20:00); there is no separate quiet-hours rule any more. The follow-up page shows when to reconsider.
- **Call permission must be on record before staff start a call.** It can come from the retailer's link, or the owner can record permission given in person. Shops imported without either show "No call permission — visit".

## Engineering

- **Old records are not rewritten.** v0.28.0 corrected rules for promises, receipts and cash allocation. Records made under the old rules stay as they are; `node scripts/ledger-review.mjs` lists the ones worth a look, and the owner decides.
- **CI** runs on pull requests to `main` and on pushes to `main`, `release/**` and `final/**`; see the badge in the README. Dated local results are in [TESTING.md](TESTING.md).
- **SheetJS in the build sandbox.** The sandbox could not reach `cdn.sheetjs.com`, so local runs used registry `xlsx@0.18.5` as a stand-in. Committed manifests still pin 0.20.3, and the one test that checks that pin fails locally for that reason.
- **ESLint reports 0 errors and about 450 warnings,** mostly `any` types and unused variables in older code. Warnings do not fail CI.
- **Slow with many people at once.** On one PC a typical page took 0.5 seconds with 10 owners working at once, 1.5 seconds with 25 and 2.9 seconds with 50 ([SCALING.md](SCALING.md)). The free live site is weaker.
- **Older performance figures** come from one 2-core sandbox with local PostgreSQL. Network latency to a hosted database is not included.
- **Older migrations** 0001–0003, 0024, 0025 and 0027–0029 have `down()` functions that drop data. Never run them against real data ([DATABASE.md](DATABASE.md)).
- **Pre-v0.24 follow-up entries** labelled "proposal" were only notes. They are now shown as "Terms discussed (entry before v0.24 — not a proposal)", not converted.

## Compliance

- **No legal review** under Bangladesh's Personal Data Protection Act 2026 (Act 63 of 2026, which replaced the 2025 Ordinance and its 2026 amendment): lawful basis, retention periods, data-subject requests and cross-border hosting (the sample database is hosted outside Bangladesh). Get one before handling real retailer data.
- **No external penetration test.**

## Deployment status

The app is live at https://duemate-5gbr.onrender.com on free-tier hosting. It sleeps after about 15 minutes idle, and the first visit then shows the host's waiting page for about a minute. There is no production SLA. All data there is synthetic, and there is no real-customer pilot. The running version is shown in Settings and at `/api/health/ready`.
