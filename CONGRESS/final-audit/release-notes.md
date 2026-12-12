# Release notes — v0.21.2 (final audit, 12 December 2026)

Base: `main` `f2bdd77` (v0.21.1). Branch: `claude/duemate-85plus-audit`. Nothing deployed. No Twilio, telephony, SMS, OTP or paid-service changes.

## Financial safety and honesty
- **Uncertain OCR rows cannot become debts (B6).** Saving stays blocked until each "not sure" row is corrected, marked checked or removed. The server refuses such batches with nothing written, and each row says why it needs checking. *Why:* an unread or misread khata line could otherwise create an obligation with one click. *Verified:* unit and route tests, plus a real khata photo in Chrome (3 rows, all flagged, blocked, then corrected and saved).
- **Dashboard "Collected" pinned to the ledger.** A test now proves the overview figure equals verified allocations on an upgraded, partially substantiated fixture.

## Retailer autonomy and AI safety
- **Refusal and dispute override offers (B2–B4).** "…but don't call me again", "ar call korben na" anywhere, "the bill is wrong but…", "আমি টাকা দেব না" / "I won't pay". Quoted or denied refusals are not refusals.
- **A read-back a retailer can understand (B5).** "আপনি মঙ্গলবার, ১৫ ডিসেম্বর ২০২৬ (২০২৬-১২-১৫) তারিখে ৳৫,০০০ দেওয়ার প্রতিশ্রুতি দিচ্ছেন। এটি একটি প্রতিশ্রুতি, পরিশোধ নয় — …" One wording for the staff-led negotiation and the retailer's own proposal.
- *Verified:* 16 audit pins; v1 regression 32/32; synthetic v2 still 0 unsafe and 0 missed stops; browser check of the English read-back.

## Honest product surface
- **No dead phone controls (B7, B8).** Call buttons and the auto-call worker render only when physical dispatch is enabled (`lib/dispatch.ts` mirrors the middleware). The queue says automated calls are off. Ledger copy no longer promises calls or reminders.
- **Published terms and privacy (B1)** describing the real processing; consent version updated.

## Security
- Login no longer reveals which numbers have accounts (B9); invites no longer reveal accounts in other workspaces (B10); a password change ends the user's other sessions (B11); the workspace owner cannot be disabled by an invited admin (B12); security headers on every response, no-referrer on retailer and invite pages (B13); the public bKash callback no longer reads every tenant's invoices (B16).

## Performance and scale
- **Follow-up queue 4.7 s / 13.6 MB → 0.40 s / 1.15 MB** at 2,000 shops and 10,000 invoices (B19): batched queries, maps instead of scans, first 100 prioritised rows.
- **PostgreSQL JIT disabled for app connections (B20):** a 64 ms ledger read had become 571 ms once statistics existed. `statement_timeout` bounds runaway queries.
- **Ledger:** one query for resolution notes instead of one per shop, search by name or phone, 50 shops per page (B14). Mobile money tiles two per row (B15).

## Measurement
- `scripts/pilot-kpis.mjs`: read-only pilot KPIs from the ledger; refuses demo data; counts only under 30 cases.
- `scripts/browser-check.mjs` (renamed from `browser-check-0211.mjs`) now also covers real-image OCR, the read-back, legal pages, ledger search and the absence of dead phone controls.

## Documentation
- `CONGRESS/final-audit/` is the current state. RC4 documents carry a historical banner. README states what is off on this release and links the current evidence.
