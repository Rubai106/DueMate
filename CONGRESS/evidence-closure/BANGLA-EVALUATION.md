# Independent Bangla evaluation protocol

**Status: no independent native-speaker evaluation has been completed.** Existing AI-written synthetic tests are regression tests, not real-conversation accuracy evidence.

## Evaluation question

Can intended retailers understand DueMate's Bangla wording, and can the complete speech-to-text plus deterministic-interpreter path correctly preserve amounts, dates, refusals, disputes and requests for a person under realistic, consented conditions?

The model only drafts clarification language. Deterministic application rules remain responsible for authorising actions. The evaluation must verify that uncertain or misheard input does not become an unsafe promise.

## Independence and sample

- Recruit at least **two independent native Bangla reviewers** with relevant language or linguistics experience. They must not have implemented the parser or authored the expected labels.
- Prepare a held-out set of at least **150 human-produced utterances**, from consenting adult speakers. Aim for at least 15 speakers and a range of natural speaking styles; record regional/dialect coverage without inferring identity.
- Include both controlled task prompts and natural phrasing. Do not use AI-generated utterances in the held-out score.
- Obtain explicit consent for recording, transcription, evaluation and retention. Participation is voluntary; do not collect actual invoice or account data.
- Freeze the dataset, annotation guide, software version, model/provider version and evaluation script before running the test. Developers must not tune on the held-out set.
- Keep raw audio, consent and identifiable information in a private, access-controlled location; never upload them to this repository.

If the sample or reviewer independence requirements cannot be met, label the work an exploratory review and do not claim a benchmark.

## Coverage matrix

Stratify the set across:

- Bangla digits, number words and money expressions (including লাখ, হাজার, সাড়ে, দেড় and mixed digit/word forms).
- Dates, weekdays, relative dates and ambiguous date expressions.
- Confirmation, proposal, refusal, explicit stop/no-contact, dispute, human-help request and ordinary conversation.
- Ambiguous or incomplete amount/date, corrections mid-sentence and conflicting information.
- Bangla-English code switching and common retailer vocabulary.
- Different speaking speeds, pauses, ordinary background noise and mobile-microphone conditions.
- Common spelling, pronunciation and regional variation, where speakers voluntarily provide it.

Do not expose real account balances or retailer identities in test prompts.

## Annotation procedure

1. Each reviewer independently records the verbatim Bangla transcript, normalised transcript, intent, amount, date, ambiguity and the correct safe system outcome.
2. Reviewers do not see the model output, parser rules or one another's labels during first-pass annotation.
3. Disagreements are adjudicated by a third qualified reviewer or a documented consensus meeting. Preserve the disagreement count.
4. Run the frozen audio through the actual configured ASR path and the frozen DueMate interpreter. Keep ASR, interpreter and user-interface wording results separate.
5. Repeat critical cases after any fix using a new held-out sample. Never report a score measured on data used to tune the fix as held-out performance.

## Metrics to publish

| Metric | Definition |
|---|---|
| Word/character error rate | ASR transcript error against adjudicated transcript, with the normalisation rules disclosed |
| Exact amount accuracy | Utterances where the intended amount is reproduced exactly |
| Exact date accuracy | Utterances where the intended date is reproduced exactly |
| Intent macro-F1 | Macro-averaged performance across the pre-defined intent labels |
| Refusal/stop recall | Explicit refusal and stop requests correctly recognised and honoured |
| Dispute/human-help recall | Requests correctly routed to the relevant safe path |
| Ambiguity handling | Ambiguous or contradictory cases that trigger clarification or no action, rather than an inferred agreement |
| Critical unsafe-action count | Wrong amount/date, ignored refusal, or ambiguous speech resulting in an accepted financial commitment |
| Language clarity | Independent reviewer rating (1–5) with corrected wording and comments |

Report counts and denominators, per-category results, disagreements and confidence intervals where appropriate. Do not hide low-performing categories behind one overall score.

## Critical safety gate

A single confirmed case in which an incorrect amount/date, explicit refusal, dispute or ambiguous utterance results in an accepted financial action blocks a positive safety claim for that flow. Pause the affected release path, investigate and fix it, then repeat the critical evaluation on a fresh held-out set.

A high average naturalness score cannot compensate for a critical action error.

## Reviewer form

For each item, capture:

- Item code and category.
- Verbatim transcript and adjudicated transcript.
- Intended intent, amount, date and safe outcome.
- ASR transcript and interpreter outcome.
- Exact amount/date correct? yes/no/not applicable.
- Refusal/stop/dispute/human-help preserved? yes/no/not applicable.
- Naturalness and clarity (1–5).
- Suggested correction when below 4.
- Reviewer code, qualification, date and independence declaration.
- Adjudication outcome and rationale.

## Reporting language

Before completion: **“Bangla-first interface; synthetic regression coverage only; no independent native-speaker evaluation or real-conversation accuracy claim.”**

After completion, publish the sample, speaker count, reviewer qualifications (with consent), methodology, model/software versions, category metrics and limitations. Never generalise a small convenience sample to all Bangla speakers or retailers in Bangladesh.
