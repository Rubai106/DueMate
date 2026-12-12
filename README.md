# DueMate · v0.21.3

DueMate helps a Bangladesh distributor and retailer agree what is owed, what can be paid and when. Staff open an overdue invoice. The retailer can confirm the current balance, dispute it, decline collection, request a person or propose different terms in Bangla. A commitment receipt and a later payment allocation carry distinct evidence.

### Run locally

Use Node 22 and PostgreSQL 16. Install with `npm ci`. Configure an application database and private session/receipt secrets per [.env.example](.env.example). Apply migrations and provision the first administrator with `node --env-file-if-exists=.env scripts/bootstrap.mjs`. Then run `npm run build` and `npm start`. An operational bootstrap creates zero sample shops. For disposable fixture setup, rehearsal and rollback, see [DEPLOY.md](DEPLOY.md).

### What decides a financial action

- Each distributor has a scoped shop relationship. Equal phone numbers start separate. Two authenticated retailer relationships can explicitly link a self-declared weekly limit.
- PostgreSQL locks the policy and invoice while validating the remaining balance, active week and one active commitment. Staff receive no capacity-dependent offer list. A yes/no decision can still reveal information through repeated attempts.
- Delivery relief uses the original dates. A destination week with insufficient capacity sends the item to review. Unconfirmed cash, simulation and unallocated claims stay outside paid totals.
- Consent has a source and version. The default demonstration uses the browser. Configured voice can send speech to Groq (US) for transcription and text to Google for synthesis. Local release evidence used controlled substitutes for online services.
- Legacy PromiseProofs attest the original fulfillment record. Typed references identify a commitment or a reconciled allocation, amount, date, provenance, environment and amendments.

The locally served three.js r149 asset is at `public/three.min.js`, never a CDN. The maintained implementation is a Next.js modular monolith with PostgreSQL via pg. [CHANGELOG.md](CHANGELOG.md)

Self-service: a distributor can register a 30-day trial workspace (20 shops, 100 invoices, enforced on the server). AI negotiation and bKash links unlock only after the platform administrator records how the owner was verified. There is no SMS code, so a signup mobile number is treated as unverified.

[RC4 packet (v0.21.1): security, scorecard, competitors, costs, validation](CONGRESS/rc4/README.md) · [Congress summary](CONGRESS/one-page-summary.md) · [Release handoff and evidence](CONGRESS/evidence-register.md) · [Pilot protocol](CONGRESS/pilot.md)

**Current state and evidence:** [CONGRESS/final-audit/](CONGRESS/final-audit/README.md) — what works today, what is disabled (automated phone calls), what the AI does and does not decide, the verification run and the remaining human-validation gaps. Historical release packets (RC1–RC4) are kept under `CONGRESS/` as dated records.

### What is off on this release

- **Automated phone calls are not offered.** The telephony code is present but frozen: the server refuses dispatch unless `DUEMATE_ALLOW_REAL_DISPATCH=true`, and no call button is shown while it is off. Follow-up is the retailer's one-time link and the staff-led browser negotiation.
- **bKash** runs against the sandbox; live merchant settlement has not been demonstrated.
- **No SMS/OTP.** A signup mobile number is unverified until the DueMate team confirms it before approval.

[Privacy](app/privacy/page.tsx) and [terms](app/terms/page.tsx) are served at `/privacy` and `/terms`.
