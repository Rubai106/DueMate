# Before and after screenshots (v0.24.0 → v0.25.0)

Captured on 19 December 2026 with headless Chrome by `/home/claude/tools/shots2.mjs`, a build-sandbox script that is not part of the repository. Each image is a full page unless noted, saved as JPEG at quality 72.

- **Before:** `main` at `a9267c3` (v0.24.0), built and served locally.
- **After:** branch `claude/duemate-second-overhaul` (v0.25.0), built and served locally.
- **Data:** both builds used identical fresh synthetic data (`scripts/seed-personas.ts --scale 0`), signed in as `persona-a-owner`.
- **Setup steps, made through the app's own APIs in both builds:**
  - The owner set a synthetic phone number on shop 15.
  - The owner recorded the retailer's call permission.
  - The persona's quiet-hours window was set to 23:00–06:00 so the call screens could be captured in the evening.
- **No overflow:** no page overflowed horizontally at 390 px in either build.

## Widths

- 1280 px: desktop.
- 390 px: phone.
- 360 px: the retailer's phone.

## Page heights

The table compares page heights in pixels.

| Screen | Before (file) | After (file) | Height 1280 before → after | Height 390 before → after |
|---|---|---|---|---|
| Dashboard / Today | `dashboard-*` | `dashboard-*` | 1,326 → 1,349 | 1,660 → 2,089 |
| Retailer list | `retailers-*` (Ledger) | `retailers-*` | 5,444 → 3,367 | 9,250 → 3,609 |
| Retailer profile (shop 15) | `profile-*` | `profile-*` | 1,570 → 1,400 | 2,542 → 2,820 |
| Queue (260 cases) | `queue-*` | `queue-*` | 28,609 → 4,552 | 50,842 → 8,574 |
| Calling | `calling-*` (first screen of the queue; the v0.24.0 Call Companion lived inside each queue row) | `calling-*` (one follow-up page for bill A-000079), `calling-blocked-*` (bill without permission), `call-outcome-390`, `call-proposal-390`, `call-link-390` | n/a | n/a |
| Commitments | `commitments-*` | `commitments-*` | 1,412 → 947 | 2,543 → 1,455 |
| Disputes | `disputes-*` | `disputes-*` | 7,788 → 7,862 | 11,658 → 11,639 |
| Payments | `payments-*` | `payments-*` | 9,383 → 9,219 | 13,121 → 12,791 |
| Settings / onboarding | `settings-*` (`/dashboard/onboarding`) | `settings-*` | n/a | n/a |
| Team | `team-*` (`/admin`) | `team-*` | n/a | n/a |
| Retailer bill page with a proposal | `retailer-proposal-360` | `retailer-proposal-360` | 5,942 → 3,173 at 360 px | n/a |
| Retailer confirmation | `retailer-confirmed-360` | `retailer-confirmed-360` | n/a | n/a |
| In-person confirmation | n/a (v0.24.0 used an AI read-back) | `handover-1-staff-390`, `handover-2-retailer-390`, `handover-3-done-390` (viewport only), `profile-after-handover-390` | n/a | n/a |
| Practice (demo) | n/a (it was inside the queue) | `practice-*` | n/a | n/a |

## How the proposals were made

- **Before:** the staff API recorded the proposal (`POST /api/promises`).
- **After:** it was made through the follow-up page. The steps were: Spoke with the retailer → identity confirmed → "agreed" → amount and date → Save → Make the retailer's review link.

In both builds the retailer then confirmed it on their own link, and the confirmation screenshots show the result. In the after build, the in-person confirmation was typed in Bangla digits (৩০০০).
