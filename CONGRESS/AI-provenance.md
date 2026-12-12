# AI, data and third-party contributions

| Component | Role and evidence boundary |
|---|---|
| Team SCREWERS / Rubai106/DueMate | Repository baseline 17f3d62. Team roster and individual contributions require the leader’s confirmation. |
| OpenAI Codex | Assisted code changes, synthetic language cases, release checks, slide preparation and documentation. Team review is required before public use. |
| Anthropic Claude (v0.21.1, 12 Dec 2026) | Audited registration and platform administration; wrote migrations 0012–0013, the security, financial-invariant and evaluation tests, the browser and load scripts, the landing-page copy, the 60-case **synthetic** stress set (`tests/fixtures/negotiation-synthetic-v2.json`, AI-written, not independent, not held-out) and the RC4 documents and deck. Competitor and price facts come from cited public pages read on 11–12 Dec. Team review is required before submission. |
| Anthropic Claude (v0.21.2 final audit, 12 Dec 2026) | Audited the merged v0.21.1 and wrote the B1–B21 fixes, `tests/final-audit-0212.test.ts`, `lib/readback.ts`, `lib/dispatch.ts`, the terms and privacy pages, `scripts/pilot-kpis.mjs`, the extended browser journey and `CONGRESS/final-audit/`. The terms and privacy texts describe the code's behaviour and are **not** lawyer-reviewed. Team review is required before submission. |
| Groq whisper-large-v3, openai/gpt-oss-120b | Configurable ASR and chat. Provider keys were disabled in local release checks. Synthetic text results measure the deterministic confirmation path. They cannot establish model accuracy on real speech. |
| Google gTTS 2.5.4 | Vendored Python code with dependency license files under vendor/. Controlled audio validates process launch and file handling. Live synthesis availability varies. |
| Tesseract, ffmpeg | Native OCR and audio conversion. The tracked khata image and test tone are fixtures. No retailer audio or customer photos were collected for this release. |
| PostgreSQL, Next.js and dependencies | Versions and package integrity are in package-lock.json. Keep upstream license notices with distributions. |
| Financial and language fixtures | Local synthetic shops, numbers, dates, transcripts and cash. No seed amount contributes to a pilot result. |
| NRB, mentors and external reviewers | No permissioned attributable contribution or native-language sign-off was supplied. The leader should collect consent, date, feedback, resulting change and approved credit before attribution. |

Evaluate with `node scripts/evaluate-negotiation.mjs` (v1 regression set) and `node scripts/evaluate-synthetic.mjs` (v2 synthetic stress set; reports unsafe acceptance, incorrect amount or date, missed proposal, incorrect refusal, dispute and escalation). Neither is an independent accuracy figure. An independent held-out set must be prepared by a qualified Bangla reviewer (`rc4/heldout-preparation-guide.md`) and run with `scripts/evaluate-heldout.mjs`. Version 1 pins a Dhaka date and machine-checkable intent, amount and date. Ambiguity should clarify, and stop, decline, wrong-party and human-help turns should terminate collection. No acoustic word-error rate, production inference latency or per-resolution provider cost was measured.

The offline video uses synthetic Microsoft desktop narration and local screenshots. It contains no retailer speech or provider audio.

Local release candidate `41d235e78a50e4b0b7fdf1aa24881c731a21701a`.

The separate RC2 packet records the 12 December local candidate, updated demonstration and outstanding gates. [RC2 implementation report](rc2/README.md)
