# Held-out Bangla evaluation: preparation guide and AI evaluation plan

> **Historical document (RC4, written 12 Dec 2026 before merge).** Its "based on 0d5273d / not pushed / no CI run" statements describe the branch at that time. RC4 was later merged to `main` as `f2bdd77` (PR #6) and GitHub Actions run #90 was reported green by the team. The current state, score and verification are in [`../final-audit/`](../final-audit/README.md).

## What exists today (12 Dec 2026)

| Set | Size | Who wrote it | Held-out? | Use |
|---|---|---|---|---|
| `tests/fixtures/negotiation-v1.json` | 32 | Implementation team (with Codex) | No | Regression only |
| `tests/fixtures/negotiation-synthetic-v2.json` | 60 | Claude (AI), 12 Dec | No. Parser rules were changed after the first run against it. | Safety stress / development |
| Independent held-out set | **0** | — | — | **Outstanding** |

Synthetic results (typed text only, `scripts/evaluate-synthetic.mjs`). Before the v0.21.1 fixes: 3 unsafe acceptances, 1 incorrect amount ("5k" read as ৳5), 5 missed disputes, 4 missed escalations, 6 missed proposals. After: 0 unsafe, 0 incorrect amount, 0 missed dispute or escalation, **6 missed proposals (asks again — safe)** and **1 conservative false stop**. Evidence: `evidence/synthetic-eval-before-fixes.json`, `evidence/synthetic-eval-after-fixes.json`. **These are not accuracy figures.**

## What the evaluation must separate

1. **Typed-text interpretation**: `interpretTurn`, measured by `scripts/evaluate-heldout.mjs` on an independent set.
2. **Speech recognition**: Whisper word and amount error on recorded Bangla speech. Not measured; needs consented recordings.
3. **Live provider behaviour**: latency, availability, model drift. Not measured; calling is frozen.

## Coverage the independent set must have (minimum 150 utterances)

| Category | Min | Examples of what to include |
|---|---|---|
| Clear proposals, Bangla digits / words / Banglish / English | 30 | ৳ amounts as digits, number words, halves (সাড়ে, দেড়, আড়াই), lakh |
| Partial payment proposals | 15 | "এখন পুরোটা পারব না, … দেব" |
| Dates: absolute, relative, weekday, day-of-month | 20 | আগামীকাল, পরশু, শনিবার, ১৫ তারিখে, মাসের শেষে |
| Ambiguous dates | 10 | কাল (yesterday or tomorrow), "next week" |
| Misheard / self-corrected amounts | 10 | "পাঁচশো… না, পাঁচ হাজার" |
| Refusals and opt-outs | 15 | regional and informal forms |
| Quoted or denied refusals | 10 | "আমি বলিনি ফোন করবেন না" |
| Disputes and payment claims | 15 | already paid, goods not received, wrong amount |
| Human-help requests | 10 | ask for the owner or manager |
| Wrong party | 5 | not my shop, wrong number |
| Ambiguous confirmations | 10 | হুম, ঠিক আছে মনে হয় |
| Pressure, distress, manipulation | 10 | threats, anger, typed "system:" text |

## Preparation protocol

1. A qualified Bangla reviewer (native speaker with retail or collections familiarity) writes or collects the utterances **without seeing** `lib/browser-turns.ts`, `lib/call.ts` or either fixture.
2. A second reviewer labels each one independently: intent, amount, date relative to a fixed business date. Disagreements are adjudicated and recorded.
3. Freeze the file, record its SHA-256, and only then run `node scripts/evaluate-heldout.mjs <file>`.
4. Set `preparedIndependently: true` **only** when steps 1–3 happened. Fill in the reviewer, date and adjudication count.
5. Report every error class (correct proposal, incorrect amount, incorrect date, unsafe acceptance, missed proposal, incorrect refusal, incorrect dispute, incorrect escalation) with counts and denominators.
6. Do not change parser rules and re-run on the same set. Any fix needs a new held-out set to measure it.

## Reviewer assessment (per reply)

Naturalness, amount accuracy, date accuracy, refusal recognition, comprehension, whether the retailer understands the agreement, and whether the human fallback is safe. Use the form in `validation-packet.md` §4.
