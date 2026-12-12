# Economics — sensitivity calculator (12 December 2026)

`../economics.csv` keeps its original formulas. They return blank until every input in a row is filled, which keeps missing evidence distinct from a calculated result. This file adds:

- `economics-sources.csv`: every provider price with its source, retrieval date, currency and status (first-party, conflicting or missing).
- The unit-cost arithmetic below, so a reviewer can check the AI cost of one browser negotiation by hand.

## AI cost of one browser negotiation (illustrative)

The browser flow sends the retailer's typed text to `interpretTurn` (deterministic, no model call). The live voice path sends audio to Whisper and text to `openai/gpt-oss-120b`. For one voice negotiation:

| Input (illustrative — replace with measured values) | Symbol |
|---|---|
| Audio seconds transcribed (≥10 s billed per request) | A |
| Chat input tokens / output tokens | Ti / To |
| Whisper price per audio hour (USD) | 0.111 (first-party) |
| gpt-oss-120b price per 1M in / out (USD) | 0.15–0.33 / 0.60–0.71 (conflicting; confirm) |

AI cost (USD) = A/3600 × 0.111 + Ti/1e6 × Pin + To/1e6 × Pout.

**Worked example (arithmetic only, not a measurement):** A = 120 s, Ti = 6,000 and To = 800 give ≈ 0.0037 + 0.0009–0.0020 + 0.0005–0.0006 ≈ **USD 0.005–0.006** per voice negotiation. At this scale the model cost is very small. The costs that decide viability are hosting, staff support, onboarding and failed attempts, and all of them are still **missing**.

## Break-even (formula already in economics.csv)

break-even accounts = fixed monthly cost ÷ contribution per account,
where contribution per account = subscription + usage revenue − variable costs − hosting per account.

Do not enter a DueMate subscription price as evidence until distributors in the interview template (`distributor-interview-template.md`) have responded to a stated price. KarbarX publishes ৳1,500 and ৳3,000 per month for its shop plans. That is a local reference point, not a DueMate price.

## Browser vs cellular

Keep the scenarios separate. Calling integration is frozen for this release. Any cellular revenue or cost row is hypothetical and must say so.
