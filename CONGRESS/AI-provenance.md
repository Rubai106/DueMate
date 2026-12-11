# AI, data and third-party contributions

| Component | Role and evidence boundary |
|---|---|
| Team SCREWERS / Rubai106/DueMate | Repository baseline 17f3d62. Team roster and individual contributions require the leader’s confirmation. |
| OpenAI Codex | Assisted code changes, synthetic language cases, release checks, slide preparation and documentation. Team review is required before public use. |
| Groq whisper-large-v3, openai/gpt-oss-120b | Configurable ASR and chat. Provider keys were disabled in local release checks. Synthetic text results measure the deterministic confirmation path. They cannot establish model accuracy on real speech. |
| Google gTTS 2.5.4 | Vendored Python code with dependency license files under vendor/. Controlled audio validates process launch and file handling. Live synthesis availability varies. |
| Tesseract, ffmpeg | Native OCR and audio conversion. The tracked khata image and test tone are fixtures. No retailer audio or customer photos were collected for this release. |
| PostgreSQL, Next.js and dependencies | Versions and package integrity are in package-lock.json. Keep upstream license notices with distributions. |
| Financial and language fixtures | Local synthetic shops, numbers, dates, transcripts and cash. No seed amount contributes to a pilot result. |
| NRB, mentors and external reviewers | No permissioned attributable contribution or native-language sign-off was supplied. The leader should collect consent, date, feedback, resulting change and approved credit before attribution. |

Evaluate with `node scripts/evaluate-negotiation.mjs`. Version 1 pins a Dhaka date and machine-checkable intent, amount and date. Ambiguity should clarify, and stop, decline, wrong-party and human-help turns should terminate collection. No acoustic word-error rate, production inference latency or per-resolution provider cost was measured.

The offline video uses synthetic Microsoft desktop narration and local screenshots. It contains no retailer speech or provider audio.

Local release candidate `41d235e78a50e4b0b7fdf1aa24881c731a21701a`.

The separate RC2 packet records the 12 December local candidate, updated demonstration and outstanding gates. [RC2 implementation report](rc2/README.md)
