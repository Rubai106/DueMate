# Judge Q&A and safeguards — Step 4 evidence pack extract

Integrated 15 Dec 2026 from the Step 4 Competition Evidence Pack (baseline v0.23.13, commit 3d95c64). The pack's five workstreams duplicate the protocols in this folder; only its genuinely new material — safeguards table, visible limitations, judge Q&A — is kept here. No interview, pilot, Bangla evaluation, security assessment or NRB contribution is completed or claimed.

## 2.2 Implemented safeguards verified in repository code

| Control | Implementation evidence | Significance |
|---|---|---|
| Tenant-scoped staff access | Session carries a distributor ID; staff-facing queries and routes use tenant-scoped reads. | Reduces cross-workspace data exposure risk. |
| Retailer identity | Retailer actions use a session created from a signed one-time link; the phone number alone is not treated as authentication. | Prevents a phone number from becoming a bill-access credential. |
| Promise Lock | `lockPromiseAtomic()` checks invoice state, outstanding balance, date, existing active promise, and weekly capacity within a database transaction. | Prevents stale UI values and competing requests from bypassing the limit. |
| Dispute-first handling | Dispute creation and invoice-state transition are transactional; unresolved disputes block new collection commitments. | Avoids a dispute record and invoice status getting out of sync. |
| Cash confirmation | `recordCashPaymentAtomic()` creates pending cash; `confirmCashPaymentAtomic()` requires a separate owner confirmation. | A staff declaration is not counted as received money. |
| Split allocation | `assignConfirmedCashSplit()` validates each same-shop invoice, balance version, amount and remainder within one transaction; request keys support safe retries. | Prevents over-allocation and duplicate accounting on retries. |
| Reversal | Allocation reversals are separately recorded with actor and reason. | Corrections preserve an audit trail. |
| bKash verification | Provider query fields are checked before posting; unmatched verified funds go to reconciliation. | A browser redirect or unverified callback is not enough to settle an invoice. |
| AI payload minimisation | `aiPayload()` applies an allowlist; provider-facing chat payloads are designed to exclude direct shop and invoice identifiers. | Limits unnecessary disclosure to the AI provider. |
| Webhook destination safety | URL checks and send-time DNS/IP checks exist; redirects are not followed by the pinned sender. | Mitigates common server-side request forgery paths. |

**Important qualification:** source-code inspection is not the same as an independent audit. These controls are engineering evidence, not a guarantee that no vulnerability exists.

### 2.3 Current automated and local test evidence

| Evidence | Result | Environment / limitation |
|---|---|---|
| GitHub Actions run #180 | 1,121 passed / 0 failed / 0 skipped | CI test environment; build, type-check, browser-interaction and cash-review jobs passed. |
| Corrected 20-user load profile | 20 distinct users; 480 reads + 20 writes; zero errors | Local disposable demo database and local production build on shared CPU. Not run against the live free host. |
| Browser interaction check | Passed | Automated browser checks against a local production build and disposable demo data. |
| Cash-review journey | Passed | Disposable test environment, not a live merchant payment. |
| Live bKash settlement | Not demonstrated | Sandbox-only. |
| Real customer pilot | Not completed | No distributor/retailer outcome data. |

Sources: [CI run #180](https://github.com/Rubai106/DueMate/actions/runs/49534894004) · [commit `3d95c64`](https://github.com/Rubai106/DueMate/commit/3d95c6487ebc08baea8bb62d8eb1478d8a0da1f7) · [README](https://github.com/Rubai106/DueMate/blob/main/README.md).

---


## 8. Product limitations that should remain visible

The following disclosures should remain in the application and competition material until they genuinely change:

- The live host is a free-tier demo service and may sleep when idle; it is not dependable production hosting.
- bKash is sandbox-only; live merchant settlement has not been demonstrated.
- DueMate calls no real retailer. A free Bangla AI call works as a demonstration, on sample data, to our own test phone. SMS/OTP is not offered.
- No real-customer pilot, distributor interview study, or willingness-to-pay study has been completed.
- Native-speaker validation and real-conversation AI accuracy figures are not available.
- No external application-security assessment has been completed.
- Local load-test measurements are not a live-host capacity guarantee.

## 9. Judge Q&A — defensible answers

**Have distributors validated the problem?**  
“We have not completed primary interviews yet. We are careful not to call our product assumptions customer validation. Our next step is structured workflow discovery with distributors and the people who control purchasing.”

**Do you have evidence that DueMate increases collections?**  
“Not yet. We have implemented a measurable workflow and defined a pilot that will compare baseline and product-assisted handling. We will only report an outcome after reconciling actual payment records.”

**How accurate is the Bangla AI?**  
“We do not publish an accuracy percentage yet. Financial actions are guarded by deterministic rules; independent native-speaker evaluation on a consented held-out set remains a required next step.”

**Has the product been penetration-tested?**  
“Not independently. We have internal security controls and automated regression coverage, but we distinguish those from a third-party application-security assessment.”

**Is DueMate backed by an NRB expert?**  
“No endorsement is claimed. We have identified a specific expert-review contribution that would be useful, but it has not happened.”

**Can you demonstrate real bKash settlement or automated calls?**  
“No real bKash payment: it has only been used in its sandbox. For calls: DueMate calls no real retailer. A free Bangla AI call works as a demonstration, on sample data, to our own test phone.”

**What is new compared with KarbarX?**  
“Not the Bangla calls or promise dates; KarbarX already offers those. Our difference is SR cash: the shop sees the same entry, it stays reported until the owner confirms it, and if the shop disagrees both accounts stand side by side. We found no mention of this on KarbarX's public page. That does not prove it is missing.”

**Can the SR still cheat?**  
“Yes, by recording nothing. The shop sees only what was recorded. If the shop speaks up, the bill is paused.”

**Can the owner ignore a complaint?**  
“They can delay it, but they cannot chase that bill or confirm that cash until they decide. No outside body reviews the case.”

**What if the shop has no smartphone?**  
“It is protected less. Staff can record its answer in person, which is weaker evidence. We advise a paper receipt.”

**What if the AI mishears?**  
“If an amount is unclear it asks again, then reads it back. Only a proposal is saved, and the shop still confirms it on its own link.”

