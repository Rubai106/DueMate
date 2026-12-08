# DueMate — Lock-Refusal Demo (the pitch centrepiece)

**Status: VERIFIED LIVE 2026-12-03 against a throwaway seeded
database on a production build** (v0.12.2 code; the throwaway DB was
deleted afterwards and the work-tree seed is untouched), and
**re-verified 2026-12-08** during the v0.17.0 fresh audit — same
three outcomes on the same fixture: 400 control (amount above the
outstanding balance), 409 cap refusal with no figure, 201
alternative locks. The scenario is the audit's (Deliverable G §1):
Distributor 2 attempts ৳25,000 against a ৳50,000 cap with ৳30,000
already LOCKED on INV-221 — refused 409 — then ৳20,000 succeeds.

**Final-day dates (read before 26 Dec):** the dates in this runbook
(12/14 Dec, ISO week 2026-W50, Mon 7 – Sun 13 Dec) work only while
that week is current. On final day, 26 Dec, the seed's 12 Dec
promise has expired — a LOCKED promise whose date passes unpaid
counts as broken and is excluded from the room (v0.17.0, F-01) — so
the room would be the full ৳50,000 and the refusal would not fire.
Re-stage in the final week (2026-W52, Mon 21 – Sun 27 Dec):
1. Reset the demo database.
2. As demo-staff-d1, create a staging invoice for Karim Traders
   (Distributor 1) — ৳30,000, due 28 Dec — and lock ৳30,000 for
   26 Dec. Say out loud that it is a staging invoice.
3. As demo-staff-d2, create INV-226 (Karim Traders (Distributor 2),
   ৳25,000, due 28 Dec), attempt ৳25,000 for 26 Dec → **409**,
   then ৳20,000 for 26 Dec → **201**.
The script lines stay the same ("thirty thousand already locked
this week", "twenty thousand fits — exactly the room that was
left", "locked promises now total fifty thousand"). Re-verify this
exact sequence on final-day dates the morning of the final — do not
trust the rehearsal-week dates on stage.

## Why this is the centrepiece

A product that says *no* to its own user, in the user's interest, is
more convincing than any happy path. The refusal also proves the two
things a judge cannot see in a screenshot: the cap is shared across
distributors (one retailer, one cap, by phone number), and the cap
number itself never leaks to any distributor.

## The setup in the seed (no seed change needed)

The pristine seed already has Karim Traders under two distributors:

| | Distributor 1 | Distributor 2 |
|---|---|---|
| Shop | Karim Traders (id 2) | Karim Traders (Distributor 2) (id 5) |
| Phone | 01710000002 | 01710000002 (same — one retailer) |
| Weekly cap | ৳50,000 | ৳50,000 |
| Invoice | INV-221, ৳30,000, OPEN, due 12 Dec | INV-225, ৳20,000, OPEN, due 14 Dec |
| Promise | ৳30,000 LOCKED, promised 12 Dec | — |

Room under the cap in the week of 12 Dec (ISO week 2026-W50,
Mon 7 – Sun 13 Dec): **৳50,000 − ৳30,000 = ৳20,000.**

## The one thing the seed cannot show — and the fix

**Verified live:** attempting ৳25,000 on INV-225 is refused with
**400** — `promise of ৳25,000 exceeds the outstanding balance of
৳20,000` — because a promise may never exceed what is still owed on
its invoice, and INV-225 is only ৳20,000. That check fires before the
cap check. So the pristine seed alone cannot show the CAP refusing
25,000: every amount above the ৳20,000 room also exceeds INV-225's
balance.

**The fix needs no seed change.** On the reset demo database, as
`demo-staff-d2` (Distributor 2), create one staging invoice through
the app itself — POST /api/invoices, or the Add Records page:

- shop: Karim Traders (Distributor 2)
- number: **INV-226**, amount: **৳25,000**, due: **2026-12-14**

INV-226's outstanding balance is ৳25,000, so the balance check
passes and the **cap check is the one that fires**. The staging
invoice is demo-only: create it after the reset, on the demo
database, never on real data.

## The verified run (what the judges see)

All calls as `demo-staff-d2`, promised date **2026-12-12** (same ISO
week as the existing LOCKED promise — a date in another week would
not count against this week's cap).

**1. The refusal — POST /api/promises `{invoiceId: INV-226,
amount: 25000, promisedDate: "2026-12-12"}` → 409:**

```json
{
  "error": "Exceeds the retailer's weekly cap",
  "allowed": false,
  "nextStep": "Try a smaller amount or a later date, or ask a person to check it with the retailer.",
  "options": [
    {"label": "Partial payment by 6 Dec 2026 (Demo Distributor 2)", "date": "2026-12-06", "needsAmount": true},
    {"label": "First of 3 payments — ৳8,334 by 14 Dec 2026, then ৳8,333 + ৳8,333 still to arrange (Demo Distributor 2)", "amount": 8334, "date": "2026-12-14", "installments": {"count": 3, "amounts": [8334, 8333, 8333]}}
  ]
}
```

**Privacy check (verified):** the 409 body contains no cap number
(50,000), no locked total (30,000), and no room figure. The partial
option carries no amount at all; the instalment amounts are derived
from the invoice's own ৳25,000, not from the room. Distributor 2's
screen shows only "no" plus alternatives. Honest limit (v0.17.0,
F-09): the *option set* does leak the room by presence or absence —
pay-in-full is absent because ৳25,000 does not fit, instalments are
present because the first instalment does — so a distributor staging
invoices of varying amounts could infer the room by elimination.
No figure ever appears; see DEPLOY.md, "Cap privacy".

**2. The success — POST /api/promises `{invoiceId: INV-226,
amount: 20000, promisedDate: "2026-12-12"}` → 201:**

```json
{"id": 3, "allowed": true, "message": "Promise locked: ৳20,000 for INV-226 on 2026-12-12.", "options": []}
```

**3. The proof — LOCKED promises in that week afterwards:**

| Invoice | Amount | Promised |
|---|---|---|
| INV-221 (Distributor 1) | ৳30,000 | 2026-12-12 |
| INV-226 (Distributor 2) | ৳20,000 | 2026-12-12 |
| **Total locked** | **৳50,000 = the cap, exactly** | |

## Stage runbook (2 minutes, in the pitch)

The steps below use the rehearsal-week dates (12/14 Dec). **On
final day, 26 Dec, use the "Final-day dates" procedure at the top
of this document instead — the seed's 12 Dec promise is expired by
then and the refusal would not fire.**

1. Reset the demo database; confirm the login page offers the demo
   entry. Sign in as `demo-staff-d2`.
2. Create INV-226 (৳25,000, Karim Traders (Distributor 2), due
   14 Dec) from Add Records — say out loud that it is a staging
   invoice for this demo.
3. Open INV-226. Say: "Distributor 1 already has thirty thousand
   locked for this retailer this week, against a fifty-thousand cap
   the retailer set himself."
4. Attempt ৳25,000 for 12 Dec. **The refusal appears.** Say:
   "Refused. And note what Distributor 2 does not see: no cap
   number, no locked total, no room."
5. Attempt ৳20,000 for 12 Dec. **It locks.** Say: "Twenty thousand
   fits — exactly the room that was left. Locked promises now total
   fifty thousand: the cap, exactly."
6. If the refusal does not fire, say so plainly and move to the
   receipt beat — never fake a refusal. If the 20,000 attempt fails,
   the demo database was not reset (an earlier run already locked
   INV-226 — one active promise per invoice): reset and start again.

## What this does not prove

The Lock is proven in tests and on this seeded fixture — never on a
real retailer's real week. The pilot is what would prove it moves
promise-kept rates. Say that on stage if asked; do not claim more.
