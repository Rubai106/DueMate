# Known limitations (v0.24.0)

These are stated plainly so nobody has to discover them in production.

## Not validated with people

- **No user research, customers, pilot or revenue.** Usability, willingness to pay and impact are hypotheses ([RESEARCH-AND-VALIDATION.md](RESEARCH-AND-VALIDATION.md)).
- **Bangla wording** was written by the team and has not been reviewed by retailers or a professional translator.

## Product scope

- **No calls are placed by DueMate.** "On my phone" opens the device's own dialler through a `tel:` link. DueMate cannot know whether the call connected, how long it lasted or what was said, except what the staff member records. The older Twilio telephony code is frozen and off.
- **The browser "voice" practice** (in-person read-back with speech) is a scripted conversation in the browser, not a call.
- **No SMS, WhatsApp API or push notifications.** WhatsApp links only open the user's own WhatsApp with a prepared message.
- **Retailers confirm through a one-time link (24 h) or in person.** A retailer with no smartphone and no in-person contact cannot confirm a proposal. The proposal then stays "awaiting" and expires after 14 days or on its date.
- **Proposals amend by superseding.** There is no counter-offer thread; the retailer declines, and staff record new terms.
- **Distributor commitments have no reminders.** Due dates appear on the profile and Promises page, but nothing alerts the assignee.
- **Dispute evidence** accepts notes and PNG/JPEG photos up to 2 MB, stored in the database. There are no PDFs, no virus scanning beyond type checks, and no retention schedule specific to evidence.
- **Dispute decisions never move money.** A credit note must be prepared and approved separately, then linked. This is deliberate, but it adds a step.
- **bKash** is sandbox only. **Partner API** is read-only invoices.
- **The AI** (Groq) is optional. It only phrases replies and transcribes speech; it makes no decisions. Its Bangla transcription accuracy has not been measured on real retailer speech.

## Engineering

- **No GitHub CI run for this branch.** The workflow (`.github/workflows/ci.yml`) was updated to run on every branch push and on pull requests to `main`, but the branch could not be pushed from the build environment (GitHub not linked), so no workflow has run. All results in [TESTING.md](TESTING.md) are from local runs.
- **SheetJS in the build sandbox.** The sandbox could not reach `cdn.sheetjs.com`, so local runs used registry `xlsx@0.18.5` as a stand-in. Committed manifests still pin 0.20.3, and the one test that checks that pin fails locally for that reason.
- **ESLint reports 0 errors and about 420 warnings,** mostly `any` types and unused variables in older code. Warnings do not fail CI.
- **Performance figures** come from one 2-core sandbox with local PostgreSQL. Network latency to a hosted database is not included.
- **Older migrations** 0001–0003, 0024, 0025 and 0027–0029 have `down()` functions that drop data. Never run them against real data ([DATABASE.md](DATABASE.md)).
- **Pre-v0.24 follow-up entries** labelled "proposal" were only notes. They are now shown as "Terms discussed (entry before v0.24 — not a proposal)", not converted.

## Compliance

- **No legal review** under Bangladesh's Personal Data Protection Ordinance 2025 (amended 2026): lawful basis, retention periods, data-subject requests and cross-border hosting (the demo database is hosted outside Bangladesh). Get one before handling real retailer data.
- **No external penetration test.**

## Not deployed

No production deployment, data migration or live integration was performed for this release.
