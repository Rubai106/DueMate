# Simplification audit (v0.25.0)

Starting point: `main` at `a9267c3` (v0.24.0, migrations 0001–0032), read in full and used in a real browser with synthetic data before any change.

| Decision | Meaning |
|---|---|
| KEEP | Important and useful as it is |
| MERGE | Overlapped another screen or workflow, and was combined with it |
| SIMPLIFY | Useful but too complicated; reworked |
| REMOVE | Redundant or misleading UI; removed (data and rules kept) |
| DEFER | Possibly useful later; not in the main product now |

## What it looked like before

- **16 sidebar items, the same for every role:** Overview, Add Records, Call Queue, Ledger, Overdue Ageing, Settlement, Credit Notes, Routes & SRs, Promises, Disputes, Close-out, Evidence Timeline, Impact, Business, Partner API, Getting Started. Staff admin was a separate page outside the app.
- **The Call Queue was 29,000 px tall on desktop** (52,000 px on a phone) at 260 cases. Every row repeated five lines of permission text, and every row had a full Call Companion inside it. Below the list sat an AI browser "call" demo, a sample script, and frozen auto-call controls.
- **The Overview showed seven statistic cards, a chart and a retailer-link generator.** "Disputed", "Outstanding" and the profile each used a slightly different definition of the same money.
- **Settlement had a card linking to itself** ("Open settlement →") and two separate record-cash forms.
- **The retailer page showed six controls for every bill.** Four bills ran to 5,600 px on a 360 px phone. It also told retailers that "we" call them with an automated assistant, which is no longer true.
- **The sidebar footer overflowed and clipped on desktop.**

## Decisions

| Area | Decision | What changed, and why |
|---|---|---|
| Navigation | SIMPLIFY | Six destinations — **Today, Retailers, Follow-up, Agreements, Money, Settings** — with related pages as tabs (`lib/nav.ts`), filtered by role: staff see four, accountants five, the owner six. Old URLs still work. |
| Overview → Today | SIMPLIFY | Two blocks: a **money position** where every figure has a one-line definition and links to its records, and **what needs action** (counts of real rows). The chart and repeated statistics were removed. The retailer-link generator moved to the retailer profile. |
| One money definition | MERGE | `lib/money.ts` is now the only definition used by Today, Retailers and the profile, so owed = can be collected + disputed + on hold on every screen. Reported cash, commitments and proposals are never added to these totals. |
| Ledger | MERGE → Retailers | Ledger became a retailer table: owed, overdue, one status, last contact. `/dashboard/ledger` redirects, search included. |
| Retailer profile | SIMPLIFY | The one place for a retailer, with these sections: actions, next step, invoices, agreements (proposals, confirmed commitments, our commitments), disputes, payments (verified, reported, rejected or reversed), follow-up history, contact (with editing) and the full record. |
| Add records / import | KEEP | Under Retailers · Add or import. Unchanged: it already had mapping review and duplicate refusal. |
| Call Queue → Who to contact | SIMPLIFY | One explained order, one status and one **Follow up** action per row; 50 rows a page. The three sort modes were removed, since the recommended order already explains itself. The collection-policy verdict is kept on each row. |
| Call Companion | SIMPLIFY → follow-up page | One page per bill (`/dashboard/follow-up/:invoiceId`), with a compact brief, each block named separately, **Call retailer** (`tel:`), a short Bangla/English guide, and eight outcomes. Visits and conversations the retailer started are separate tabs. See [CALLING-AND-CONFIRMATION.md](CALLING-AND-CONFIRMATION.md). |
| AI browser negotiation | DEFER (moved) | Moved to Follow-up · **Practice (demo)**, labelled "Demo — browser only, not a phone call". On real data it can no longer create a commitment (the server refuses). |
| Sample call script | DEFER (moved) | Moved to Practice, collapsed. |
| Automated calling UI (AutoCallLive, PhoneCallButton) | REMOVE | Dispatch is frozen and off, and autonomous calling is out of scope. The server code and its safety tests remain, off by default. |
| In-person read-back (AI conversation) | MERGE → hand-over | Replaced by a plain **hand-over screen**: terms in Bangla, typed amount to confirm or decline (`POST /api/proposals/:id/in-person`). Staff-attested — DueMate cannot verify who typed. |
| Promises → Commitments | SIMPLIFY | Sections: proposals waiting for retailers, commitments confirmed by retailers (and missed ones), what we promised retailers, deliveries and closing, instalment plans and receipt history. The staff "record a proposal" panel was removed: proposals come from a recorded conversation in Follow-up. The API still accepts them. |
| Two-way commitments | KEEP | On the profile and Commitments page; visible to the retailer. |
| Disputes | KEEP | Grouped under Agreements. Cases, evidence, reviewer and decisions are unchanged from v0.24.0. |
| Settlement → Payments | SIMPLIFY | Order: cash waiting for verification (`#verify`), record cash for a bill (`#record`), cash with no bill yet, then the bKash note. The self-linking card was removed. |
| Credit notes, Overdue ageing, Close-out & export | KEEP | Grouped under Money. Ageing and close-out are shown only to the owner and accountant. |
| Evidence Timeline | MERGE | Kept as Money · Balance explanation (owner and accountant). The profile also has the full record. |
| bKash | KEEP (optional) | Shown as Not configured, Sandbox, Configured untested or Active in Settings, never as connected without evidence. |
| Routes & SRs | KEEP | Under Follow-up (field visits). |
| Getting Started | MERGE | Cut to **four steps**: business details, retailers and invoices, team (optional), first contact. Shown on Today until done, and in Settings. `/dashboard/onboarding` redirects. |
| Staff admin (`/admin`) | MERGE | Team management moved to Settings · Team. `/admin` remains the platform operator's console; workspace owners are redirected to Team. |
| Contact correction (admin page) | MERGE | Moved to the retailer profile (owner only, same audited route). |
| Business, Impact, Partner API | KEEP, moved | Under Settings (owner only). They are no longer primary navigation. |
| Documentation module (`/docs`) | KEEP | Public pitch and technical docs; not in the app navigation. |
| Platform administration | KEEP | `/admin` for platform operators only. |
| Retailer page | SIMPLIFY | Total owed first. Each bill shows up to four labelled choices (confirm, report a problem, say when / ask for help, bKash), with one form open at a time. Weekly limit and record deletion are collapsed. The false automated-call wording was corrected. |
| Configuration | SIMPLIFY | `.env.example` is split into required / optional / demo-only / advanced, and `npm run doctor` was added. Settings shows the honest state of every integration. |
| Docs | MERGE | 16 outdated or duplicate documents moved to [archive/](archive/README.md). |

## What was not removed

No table, record, audit trigger or business rule was dropped. Migration 0033 is additive. All of the following still apply on the server:
- every removed screen's API route;
- the Promise Lock checks;
- retailer-only confirmation;
- the dispute hold;
- owner-only cash verification;
- tenant isolation.
