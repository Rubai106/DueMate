# Cost per resolution — transparent calculator (12 December 2026)

> **Historical document (RC4, written 12 Dec 2026 before merge).** Its "based on 0d5273d / not pushed / no CI run" statements describe the branch at that time. RC4 was later merged to `main` as `f2bdd77` (PR #6) and GitHub Actions run #90 was reported green by the team. The current state, score and verification are in [`../final-audit/`](../final-audit/README.md).

Purpose: show what one resolved invoice costs DueMate to serve, using only prices that can be attributed to a source. **Missing inputs stay blank. No DueMate price is assumed.** Machine-readable inputs: [`economics-sources-rc4.csv`](economics-sources-rc4.csv). The original formula sheet `../economics.csv` is unchanged and still returns blank until every input in a row is filled.

## 1. What actually calls a paid provider (read from the code)

| Step | Provider call? | Source in code |
|---|---|---|
| Typed proposal, read-back, "yes", stop, decline, dispute, human help, wrong party | **None.** `interpretTurn` is deterministic. | `lib/browser-turns.ts` |
| Typed turn the rules cannot classify ("clarify") | One chat completion (`openai/gpt-oss-120b` on Groq) to phrase a clarifying reply. It **cannot** authorise an action. | `lib/browser-turns.ts` → `runCallTurn` |
| Voice turn (browser microphone) | One Whisper transcription, plus one chat completion | `/api/call/asr`, `lib/groq.ts` |
| Spoken reply audio | Google TTS (unofficial gTTS path, no published price) | `lib/tts-audio.ts` |
| Khata photo OCR | Tesseract, local, no provider fee | `lib/ocr.ts` |
| Live phone call | **Frozen. Not offered.** No telephony cost is modelled. | — |

## 2. Attributable prices

| Item | Value | Status | Source, date |
|---|---|---|---|
| Whisper large-v3 | US$0.111 per audio hour, **10-second minimum per request** | First-party | groq.com pricing table (as indexed) and console.groq.com/docs/models, 12 Dec 2026 |
| gpt-oss-120b input / output | US$0.15 / 0.60 per 1M tokens **or** US$0.33 / 0.71 after a reported 1 Dec 2026 change | **Conflicting.** Groq's docs page as indexed shows 0.15/0.60; pricingsaas.com reports the rise | Confirm on console.groq.com before use |
| Web service (render.yaml `plan: starter`) | US$7/month for 0.5 CPU / 512 MB | First-party price; **mapping of the plan name to this tier is an inference** | render.com/pricing, 12 Dec 2026 |
| Postgres (render.yaml `basic-256mb`) | US$6/month for 256 MB, plus US$0.30/GB storage | Same caveat | render.com/pricing, 12 Dec 2026 |
| USD→BDT rate | — | **MISSING.** Enter the rate and date you use. | — |
| Support minutes per account per month | — | **MISSING.** From pilot time logs only. | — |
| Onboarding hours per account | — | **MISSING.** From pilot time logs only. | — |
| DueMate subscription price | — | **NOT SET.** No distributor has responded to a stated price. | — |

## 3. AI cost of one negotiation (arithmetic, not a measurement)

Token counts are **estimates**. The call system prompt is built from about 3,700 characters of literal text in `buildCallSystem` (mixed English and Bangla), which tokenises to roughly 1,000–2,500 tokens. To measure the real value, log the `usage` object Groq returns on each completion. That has not been done.

| Scenario | Inputs | Low price | High price |
|---|---|---|---|
| **Typed, no clarification** (proposal → read-back → yes) | 0 provider calls | **US$0.0000** | **US$0.0000** |
| Typed, 2 clarification turns | 2 chat calls; ~2,000–5,500 in, ~120–300 out | US$0.0004 | US$0.0020 |
| Voice, 6 turns | 6 × Whisper (each under 10 s, so 60 s billed) + 6 chat calls; ~7,000–17,000 in, ~360–900 out | US$0.0031 | US$0.0081 |

Formula: `AI = Σ max(10, seconds_i)/3600 × 0.111 + tokens_in/1e6 × P_in + tokens_out/1e6 × P_out`.

## 4. Cost per resolution

```
cost_per_resolution = (AI_per_attempt × attempts
                       + hosting_month / resolutions_month
                       + support_minutes × staff_rate_per_minute / resolutions_month
                       + onboarding_cost / (resolutions_month × months_amortised))
```

- **Hosting (attributable):** about US$13/month (US$7 web + US$6 database) plus storage, shared by every workspace on one deployment. At 100 resolutions a month that is about US$0.13 per resolution. At 1,000 it is about US$0.013. The volume is a **sensitivity value**, not a forecast.
- **AI:** under US$0.01 per attempt in every scenario above. Failed attempts are counted as attempts.
- **Support and onboarding:** blank. These will dominate. A single 10-minute support call per account per month costs more than hundreds of AI negotiations, but its taka value needs a staff rate the team has not recorded.

## 5. Break-even

Not calculated. Break-even = fixed monthly cost ÷ contribution per account, and contribution needs a price that has not been offered to any distributor. Filling it with a competitor's price (KarbarX ৳1,500 or ৳3,000/month) would present a competitor's price as DueMate's. Use those figures only as the anchors in the pricing question script (`validation-packet.md` §2).

## 6. What would change this sheet

1. Five or more distributor responses to the pricing script → a price band with dated sources.
2. Pilot time logs → support and onboarding minutes.
3. Logged `usage` tokens from a week of real negotiations → replace the estimates in §3.
4. A confirmed Groq invoice line → resolve the gpt-oss price conflict.
