# External application-security assessment scope

**Status: no independent external application-security assessment has been completed.** Automated tests, internal reviews and a dependency scan do not equal an independent penetration test or security audit.

## Objective

Commission a qualified, independent assessor to review DueMate's web application and deployment configuration, identify exploitable weaknesses, provide reproducible findings and retest remediations.

The assessor must disclose relevant conflicts and describe their method, experience and limits. Do not call the work a certification unless a recognised certification is actually issued.

## Environment and authorisation

- Test a dedicated, isolated staging deployment using synthetic data and test accounts only.
- Do not test the public demo, production database or real customer records without separate written authorisation and a specific approved plan.
- Agree target domains, IPs, dates, source-code commit, accounts, rate limits, allowed tools and emergency contacts in writing.
- No denial-of-service, destructive testing, social engineering, credential stuffing, mass email/SMS, live phone calls, live bKash transfers or attacks on third-party providers.
- Do not access, retain or copy another tenant's real data. Stop and notify the owner if real data or a production secret is exposed.
- Rotate all temporary credentials and remove assessor access after completion.

## Requested review scope

### Application and identity
- Authentication, password change, session creation/revocation, cookie attributes and session expiry.
- Role boundaries: platform admin, distributor owner, accountant, staff, sales representative and retailer one-time-link sessions.
- Tenant isolation across page loads, APIs, exports, search, background tasks and identifiers.
- CSRF, origin validation, rate limits, account enumeration and unauthorised state changes.
- One-time retailer link entropy, expiry, replay resistance, token storage and wrong-party access.

### Financial integrity and workflow authorisation
- Invoice, credit-note, payment, cash-confirmation, allocation, split allocation and reversal paths.
- Promise Lock concurrency, duplicate submissions, idempotency and status transitions.
- Dispute, human-help, refusal, consent withdrawal, quiet-hours and frequency-policy enforcement.
- Close-out, snapshots, exports and audit-history integrity.
- Race conditions, negative/overpayment values, cross-tenant references and replayed requests.

### Files, integrations and external providers
- CSV/XLS/XLSX and OCR upload validation, size limits, parser boundaries and import-confirmation gates.
- Partner API keys, webhook signing, replay, retry and endpoint validation/SSRF controls.
- Secrets, environment handling, logs, exports and accidental disclosure.
- AI provider payload minimisation, transcript/audio handling, TTS and retention disclosures.
- Security headers, TLS/proxy assumptions, error responses and operational configuration.

### Infrastructure and operational controls
- Application runtime and Node/PostgreSQL configuration.
- Database privileges, backups, restore process, migration/rollback controls and connection handling.
- Monitoring, incident response, audit logs and secret rotation.
- Any boundary the assessor cannot access must be explicitly marked **not assessed**, not presumed safe.

## Expected deliverables

1. Written scope, methodology, date, assessor qualifications and tested commit/build.
2. Executive summary and a map of assessed / not-assessed components.
3. Findings with severity, affected component, prerequisites, realistic impact, reproducible evidence and recommended remediation.
4. Clear separation of confirmed vulnerabilities, hardening recommendations and observations.
5. Remediation register with owner, status and target date.
6. Independent retest results against the fixed commit.
7. A publication-safe summary approved by the assessor and project owner; remove exploit details, secrets and personal data.

## Closure criteria

- No unresolved Critical or High findings before a production-readiness claim.
- Every Medium/Low finding has an owner and a documented fix or explicit risk acceptance.
- Critical/High fixes are independently retested, not merely marked resolved by the developers.
- Any excluded area, limitation or untested provider is disclosed.
- The final report identifies the exact application commit and environment tested.

## Pre-assessment checklist

- [ ] Written authorisation and rules of engagement signed.
- [ ] Staging environment isolated from production and populated only with synthetic data.
- [ ] Backup and restore rehearsal completed.
- [ ] Test accounts prepared for each role and tenant.
- [ ] Provider integrations mocked or sandboxed; no live transactions.
- [ ] Emergency contact and stop procedure agreed.
- [ ] Commit SHA and migration state recorded.
- [ ] Report and retest dates agreed.

## Honest competition wording

Until the report and retest exist: **“Internal hardening and automated security regression tests are present; no independent external application-security assessment has been completed.”** The repository's dependency audit is a separate, narrower activity and must not be presented as a penetration test.
