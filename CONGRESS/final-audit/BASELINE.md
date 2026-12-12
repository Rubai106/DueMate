# Baseline audit — DueMate before the 85+/90 work

**Starting point:** `origin/main` = `f2bdd77683a466105f4351e3627869a859cbc166` (merge of PR #6, "v0.21.1: platform-admin narrowing, per-workspace invoice numbers, local fonts, rc4 packet"), `package.json` version **0.21.1**. Fetched 12 Dec 2026 16:20 Asia/Dhaka. Working branch: `claude/duemate-85plus-audit`. No uncommitted work existed.

**Baseline checks** (2 vCPU VM, Node 22.23.5, PostgreSQL 16, Chrome headless):

- `npx tsc --noEmit`: clean.
- `npm test`: **856/858**. The 2 failures are preflight tests that need network access to api.groq.com, which this environment blocks.
- `npm run build`: clean.
- Browser journey (`scripts/browser-check-0211.mjs`): 58/58 on the identical RC4 code.
- Hands-on screenshots of 9 routes at 1280 and 390 px were reviewed.

## 1. Stack and architecture

Next.js 15 (App Router, server components + route handlers), React 19, TypeScript, PostgreSQL 16 via `pg` (versioned migrations `0001`–`0013`, node-pg-migrate), Tailwind. One modular monolith with a tenant key `distributor_id`. Money state is derived in SQL views (`invoice_financial_state`, `allocated_payments`). Commitments are serialised with row locks plus advisory locks. AI: deterministic typed-text interpreter (`lib/browser-turns.ts interpretTurn`) decides intents, amounts and dates. Groq `gpt-oss-120b` only phrases clarifying replies, and Groq Whisper does optional browser voice. OCR is local Tesseract. bKash Tokenized Checkout runs in sandbox. Twilio telephony exists but is frozen behind `DUEMATE_ALLOW_REAL_DISPATCH` (middleware refuses dispatch).

## 2. Working today (verified)

Self-service trial signup with server-enforced limits; platform approval with a verification record; suspension; staff invites; shop and invoice creation; khata import (CSV, XLSX, photo OCR) with a confirm step; retailer one-time link with confirm, dispute, decline, human help and proposal with read-back; a weekly limit set by the retailer; owner-confirmed cash; bKash sandbox with query-only verification; historical review, reconciliation and reversal (append-only); per-workspace invoice numbering; strict tenant scoping in routes. Covered by 858 tests and the browser journey.

## 3. Findings

| ID | Sev | Area / file | What is wrong | Reproduce | Why it matters | Rubric | Fix |
|---|---|---|---|---|---|---|---|
| B1 | **High** | `app/register/page.tsx` | Signup requires accepting "the terms of service and privacy policy", but **neither document exists** anywhere in the app or repo. `workspace_consents` records consent version "1" to unpublished text. | Open `/register`; no link; `ls app` has no terms or privacy route | Consent to a non-existent policy is meaningless; a judge or regulator will spot it immediately | D (privacy, transparency), C | Publish accurate `/terms` and `/privacy` pages describing actual processing; link them; bump the consent version |
| B2 | **High** | `lib/browser-turns.ts` | A dispute inside a payment offer becomes a commitment: "the bill is wrong but I can pay 2000 on 2026-12-15" → `proposal`. | `node` probe of `interpretTurn` | The retailer is disputing the debt, yet a commitment is read back to them | D (autonomy), B (AI eng) | Wider English and Banglish dispute patterns, checked before proposals |
| B3 | **High** | `lib/browser-turns.ts` | A refusal embedded in Banglish is missed: "ami 5000 dibo kintu ar call korben na" → `clarify`. The Banglish stop regex only matches the whole message. | probe | "Refusal must override a proposed payment." Contact continues after a stop request | D, B | Unanchored Banglish and English stop patterns anywhere in the message |
| B4 | Medium | `lib/browser-turns.ts` | Plain refusals to pay ("আমি টাকা দেব না", "I won't pay", "dibo na") → `clarify`, so staff keep asking | probe | Repeated asking after a clear no is pressure | D | Decline patterns |
| B5 | Medium | `lib/browser-turns.ts`, `app/retailer/AgreementActions.tsx` | The read-back uses an ISO date ("2026-12-15") and a doubled currency ("৳5,000 টাকা (BDT)"). It names no weekday and never says that a commitment is not a payment. | Browser negotiation or retailer proposal | The retailer must understand exactly what they agree to | D (Bangla quality, autonomy) | Shared read-back: Bangla or English long date with weekday, Bangla digits, "not a payment" sentence |
| B6 | **High** | `app/ImportPanel.tsx`, `/api/import/confirm` | OCR rows flagged "Not sure (<60%)" can be saved with one Confirm click without being checked; rows cannot be removed. | Upload a low-confidence photo; Confirm | An uncertain reading can silently become a debt | B (correctness), D (harm) | Saving is blocked until every uncertain row is edited, marked checked or removed; the server refuses rows still flagged uncertain |
| B7 | **High** | `app/PriorityQueue.tsx`, `app/AutoCallLive.tsx`, `app/dashboard/queue/page.tsx` | "📞 Call by phone", "Run now" and "Preview" are shown, but the middleware refuses `/api/call/outbound` and `/api/calls/auto/tick` on this release, so every click returns an error. The page itself says the button "is not a working call". | `/dashboard/queue` → click | Visible controls that cannot work; judges test buttons | B (functional), D (transparency) | Render these controls only when dispatch is enabled; otherwise state plainly that phone dispatch is off |
| B8 | Medium | `app/dashboard/ledger/page.tsx` | Copy promises things that do not happen: "This shop gets the next consent-based Bangla call", "One reminder, the day before — then quiet." | `/dashboard/ledger` | Misleading feature claims | D, B | Copy that matches the release (follow-up queue, retailer link, browser negotiation) |
| B9 | Medium | `app/api/auth/login/route.ts`, `lib/db.ts` | **Account enumeration.** Failures for unknown usernames are not counted, so after 5 attempts a real account returns 429 and an unknown one keeps returning 401. Unknown users also skip scrypt (timing). Usernames are mobile numbers, so this reveals which numbers are DueMate users. | 6 wrong logins against a known vs an unknown number | Privacy of distributors and staff | B (security) | Count failures for every username; run a dummy scrypt for unknown users |
| B10 | Medium | `app/api/invites/route.ts` | Any trial owner (free, unapproved signup) can invite an arbitrary mobile and learn from the 409 "already has a DueMate account" whether that number has an account in *any* workspace. No rate limit. | Register, then POST /api/invites with many numbers | Cross-tenant enumeration | B (security) | Do not reveal it at invite time; the invitee sees the conflict when accepting |
| B11 | Medium | `app/api/auth/change-password/route.ts` | Changing a password does not end the user's other sessions. A stolen session survives the password change for up to 8 h. | Two sessions; change the password in one; the other still works | Session revocation | B | Delete the user's other sessions in the same step |
| B12 | Medium | `app/api/users/[id]/route.ts` | Any workspace admin, including an invited `admin`, can deactivate the workspace **owner**; nothing can undo it except SQL. | Invite an admin; that admin PATCHes the owner `active:false` | Takeover of a customer workspace | B | The owner account cannot be deactivated by another admin |
| B13 | Medium | `next.config.mjs` | No security headers: no `frame-ancestors`/`X-Frame-Options` (retailer confirm and dispute buttons can be framed and clickjacked), no `X-Content-Type-Options`, no `Referrer-Policy` on app pages, no `Permissions-Policy`, no HSTS. | `curl -I /retailer` | Standard hardening for a financial app | B | Headers in `next.config.mjs` (microphone allowed only on self for browser voice) |
| B14 | Medium | `app/dashboard/ledger/page.tsx` | N+1: one `getResolutionNote` query per shop. No search or pagination; every shop is rendered on one page. | 2,000 shops → 2,000 extra queries | Scalability | E, B | One batched query; search and paging |
| B15 | Low | `app/dashboard/page.tsx` | On mobile the seven money tiles stack one per row (≈ 900 px of scrolling before any action) | 390 px screenshot | Information density | B (UX) | Two-column tiles on narrow screens |
| B16 | Low | `app/api/payments/bkash/callback/route.ts` | The public callback page loads **every tenant's invoices** (`listInvoices()`) to find one label | Source | Wasteful cross-tenant read on a public path | E | Look up by id |
| B17 | Low | Docs | RC4 documents say "based on 0d5273d, not pushed or merged" and "no CI run", but RC4 is merged (f2bdd77) and CI run #90 passed. README still cites the RC1 local commit `41d235e`. | Read `CONGRESS/rc4/*`, README | Documentation drift undermines trust | All | Mark RC4 as historical; add current-state docs |
| B18 | Info | tests | 2 preflight tests need network egress to api.groq.com | Offline `npm test` | Judges running offline see 2 failures | B (testing) | Documented; not hidden |

Checked and **not** defects: the dashboard "Collected" figure equals the ledger's verified allocations (now pinned by a test); bKash settles only on the provider's query result with matching amount, currency and payment ID; retailer links are HMAC-signed, single-use and stored hashed, with `Referrer-Policy: no-referrer`; invite tokens are hashed, single-use and expiring; CSRF double-submit protects every mutating route; parameterised SQL throughout (no string-built SQL found with user input); login lock and generic 401; deactivated users lose access at once (`resolveSession` checks `active`).

## 4. AI and language limitations (baseline)

- Deterministic regression set v1: 32/32. Synthetic stress set v2 (AI-written): 0 unsafe. New probes found B2–B4.
- No independent held-out set, no native-speaker review, no real-speech ASR measurement, no production latency or cost measurement.

## 5. Business and validation gaps (baseline)

No distributor interviews, no numeric price responses, no pilot commitment, no paying customer, no NRB/mentor contribution. The price is not set. The competitor matrix (KarbarX, TallyKhata) is vendor-page-only.

## 6. Initial score — 90-point working rubric

The official Congress numerical weights are **not published** on the public event pages (millionxbangladesh.org, cloudcampbd.com, checked 12 Dec). The authenticated portal was not accessible. This uses the user-specified 90-point working rubric, presentation excluded.

| Category | Max | Baseline | Main deductions |
|---|---:|---:|---|
| A. Innovation and AI-native design | 20 | 14 | AI role is narrow (clarification phrasing); differentiation overlaps KarbarX; no buyer-tested differentiation |
| B. Technical execution | 20 | 13 | B6, B7 (non-functional controls), B2/B3 AI safety gaps, B9–B13 security, no independent eval |
| C. Business and global readiness | 20 | 7 | No validation (0/5), no price or unit economics with real inputs, thin go-to-market |
| D. Impact and responsible AI | 20 | 12 | B1 (no terms or privacy), B2–B5 retailer-autonomy and comprehension gaps, unmeasured KPIs, no Bangla review |
| E. Scalability and NRB | 10 | 4 | B14, no NRB contribution, local-only load evidence |
| **Total** | **90** | **50** | |
