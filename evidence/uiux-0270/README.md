# v0.27.0 UI/UX refresh — final screenshots

Captured from a local production build of branch `design/uiux-refresh-0270` (v0.27.0) against a disposable `shota_demo` database: the synthetic sample seed (`npm run seed` with the demo flags), the synthetic scenario rows used since v0.26.0 (a retailer with phone "abc", an opted-out retailer, a ৳9,999 legacy cash entry on a ৳300 bill, unallocated cash, a pending **sandbox** bKash attempt), and a synthetic SR and accountant. No real customer data, no credentials. Contact hours were open all day (`CALL_HOURS_START=CALL_HOURS_END=00:00`) so every control renders.

Widths: 1440, 1280 (desktop), 820 (tablet), 390 (mobile), 360 (small mobile). Full-page JPEGs, named `<page>-<width>.jpg`. Every page returned HTTP 200 (the 404 page returns 404 by design) and none had horizontal overflow at any width (`screens/_results.txt`).

Before-screenshots of `main` (v0.26.2, `35fb607`) at the same widths and with the same data are in the separate screenshot bundle (`DueMate-v0.27.0-screenshots.zip`, folder `before/`).

| Page | State | Files |
|---|---|---|
| `accountant-payments` | Accountant · Payments | 1440, 1280, 820, 390, 360 |
| `accountant-today` | Accountant · Today | 1440, 1280, 820, 390, 360 |
| `add-records` | Owner · Add or import | 1440, 1280, 820, 390, 360 |
| `ageing` | Owner · Overdue ageing | 1440, 1280, 820, 390, 360 |
| `closeout` | Owner · Close-out & export | 1440, 1280, 820, 390, 360 |
| `closeout-reversed` | Owner · Close-out with reversed dates (refused, error state) | 1440, 1280, 820, 390, 360 |
| `commitments` | Owner · Commitments | 1440, 1280, 820, 390, 360 |
| `credit-notes` | Owner · Credit notes | 1440, 1280, 820, 390, 360 |
| `disputes` | Owner · Disputes (open case, decision form) | 1440, 1280, 820, 390, 360 |
| `docs` | Public docs | 1440, 1280, 820, 390, 360 |
| `evidence` | Owner · Balance explanation for INV-L02 (needs-review state) | 1440, 1280, 820, 390, 360 |
| `followup-karim` | Owner · Follow-up workflow (phone call tab, guide open) | 1440, 1280, 820, 390, 360 |
| `followup-optedout` | Owner · Follow-up workflow, opted-out retailer (call blocked, inbound only) | 1440, 1280, 820, 390, 360 |
| `impact` | Owner · Impact | 1440, 1280, 820, 390, 360 |
| `landing` | Public landing page (signed out) | 1440, 1280, 820, 390, 360 |
| `login` | Sign in | 1440, 1280, 820, 390, 360 |
| `not-found` | 404 inside the dashboard | 1440, 1280, 820, 390, 360 |
| `partner` | Owner · Partner API | 1440, 1280, 820, 390, 360 |
| `payments` | Owner · Money · Payments (cash to verify, unallocated, bKash reconciliation, payments on record) | 1440, 1280, 820, 390, 360 |
| `plan` | Owner · Plan | 1440, 1280, 820, 390, 360 |
| `practice` | Owner · Practice (browser only; AI not configured) | 1440, 1280, 820, 390, 360 |
| `privacy` | Privacy notice | 1440, 1280, 820, 390, 360 |
| `queue` | Owner · Who to contact (now / waiting / do not ask) | 1440, 1280, 820, 390, 360 |
| `receipt-verify` | Public receipt check (empty) | 1440, 1280, 820, 390, 360 |
| `register` | Create your workspace | 1440, 1280, 820, 390, 360 |
| `retailer-bn` | Retailer link session, Bangla (default) | 1440, 1280, 820, 390, 360 |
| `retailer-en` | Retailer link session, English | 1440, 1280, 820, 390, 360 |
| `retailer-signedout` | Retailer page without a link (paste-link state) | 1440, 1280, 820, 390, 360 |
| `retailers` | Owner · Retailers (all) | 1440, 1280, 820, 390, 360 |
| `retailers-overdue` | Owner · Retailers, Overdue filter | 1440, 1280, 820, 390, 360 |
| `routes` | Owner · Routes & field visits | 1440, 1280, 820, 390, 360 |
| `settings` | Owner · Settings | 1440, 1280, 820, 390, 360 |
| `shop-invalidphone` | Owner · Retailer profile, invalid phone 'abc' | 1440, 1280, 820, 390, 360 |
| `shop-optedout` | Owner · Retailer profile, retailer asked not to be contacted (actions disabled with reason) | 1440, 1280, 820, 390, 360 |
| `shop-rahela` | Owner · Retailer profile with an open dispute and a pending sandbox bKash attempt | 1440, 1280, 820, 390, 360 |
| `shop-unallocated` | Owner · Retailer profile with unallocated confirmed cash | 1440, 1280, 820, 390, 360 |
| `sr-field` | SR · field workspace (own route's shops only) | 1440, 1280, 820, 390, 360 |
| `team` | Owner · Team | 1440, 1280, 820, 390, 360 |
| `today` | Owner · Today | 1440, 1280, 820, 390, 360 |

**Note on the setup checklist.** The capture opens a retailer bill link once per width (for the retailer views), after the owner pages. Making a bill link completes setup step 4 ("Contact your first retailer"), so in `after/` the Today checklist and the sidebar "Setup 3 of 4" line appear at 1440 and correctly disappear from 1280 down. In the `before/` run on `main` the first link attempt was refused (open dispute on the first shop tried), so the checklist stayed. That is a data difference between the two runs, not a layout change.
