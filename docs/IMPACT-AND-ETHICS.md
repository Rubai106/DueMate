# Impact and ethics

23 December 2026. **No impact has been measured.** No distributor, sales representative (SR) or shopkeeper has used DueMate for real work. Every benefit below is a hope to test, not a result.

## Who it is for, and how it could hurt them

| Who | Problem today | What DueMate changes | What could go wrong |
|---|---|---|---|
| **Shop** | Pays cash to an SR and cannot see what was written down | Sees the reported amount on its own bill and can say it is wrong | It never opens the link, or feels unable to object to its supplier |
| **SR** | Can be blamed when figures differ | The entry has a time and an amount, and the shop's answer sits beside it | An honest mistake looks like theft |
| **Owner** | Learns of missing cash late | Sees both accounts before confirming | Ignores the shop's complaint |
| **Office staff** | Memory, khata and calls disagree | One record for each bill | More typing, and pressure to record a "yes" |

## Harm, control and what remains

| Harm | Control | Proof | What remains |
|---|---|---|---|
| SR reports less than the shop paid | The shop sees the entry. The balance stays until the owner confirms. A complaint pauses the whole bill | [reported-cash tests](../tests/reported-cash.test.ts) | The shop must open its link; nothing is sent to it |
| SR records nothing at all | Nothing warns the owner by itself. The shop can report "I paid, it is not showing" on its bill, which pauses it. In the AI call demonstration, "I already paid" is kept as a report for staff | [ai-calls tests](../tests/ai-calls.test.ts) | **Unrecorded cash stays invisible unless the shop speaks up** |
| Staff fake a shop's "yes" | Staff can only propose. An in-person answer is marked as recorded by staff | [lifecycle](../tests/lifecycle-0240.test.ts), [in-person wording](../tests/second-overhaul-fixes-b.test.ts) tests | DueMate cannot verify who typed |
| Owner leaves a dispute open | The bill cannot be chased meanwhile, and the shop still sees its case | [lifecycle tests](../tests/lifecycle-0240.test.ts) | Nobody outside the business reviews it |
| Shop is pressed after saying "no" | Opt-out, contact hours and weekly limits are checked on the server | [ai-calls](../tests/ai-calls.test.ts), [contact rules](../tests/second-overhaul-fixes-a.test.ts) tests | DueMate cannot stop a person using their own phone |
| Wrong person opens the link | One use, short life, tied to one shop | [retailer-link tests](../tests/retailer-link.test.ts) | Whoever opens a forwarded link first gets in |
| AI hears a wrong amount | Unclear amounts are asked again, then read back; only a proposal is saved | [voice rule tests](../labs/ai-call/test/unit.test.mjs) | Not tried with real shopkeepers |
| Another distributor sees the shop's debts | Every query is limited to one business. Sharing the weekly limit needs the shop's consent. Each owner then sees the limit itself, but never the other's bills or promises | [isolation](../tests/tenant-isolation-01116.test.ts), [sharing](../tests/release-candidate.test.ts) tests | No outside security test |
| Records are used to cut a shop's supply | No credit score exists, and DueMate never stops supply. Staff do see a contact list ordered by due date, with each shop's payment and promise history | See the next section | An owner can still decide this alone |

**Shops without a smartphone are protected least.** They cannot see reported cash. Our advice, which DueMate does not enforce: the SR writes the amount in the shop's own khata or gives a paper receipt, and the owner checks a few of these shops directly.

## What we refuse to build

- Credit scores, rankings of shops by trustworthiness, or mood and "honesty" readings
- Any AI that marks a bill paid, confirms cash, decides a dispute or changes the ledger
- Threats, legal claims, or an AI that pretends to be a person
- Fees or staff bonuses based on money promised

## AI safety card

DueMate calls no real retailer. A free Bangla AI call works as a demonstration, on sample data, to our own test phone.

| Question | Answer |
|---|---|
| What is AI here? | Turning speech into text, the computer voice, and wording some replies in Practice. **Plain rules, not AI, read amounts and dates.** |
| What can it not do? | Confirm a promise, count money or close a dispute. A person must act |
| What leaves DueMate? | In a demonstration call, the sound goes from Chrome to Google. In Practice, sound and text can go to Groq in the United States. [Privacy](../app/privacy/page.tsx) lists each case |
| What if it fails? | It asks again, or the call is marked Failed. Nothing is invented |
| What has been tested? | Three completed calls to **one person's** phone; in two of them the first answer had to be repeated. Also 64 **computer-voice** samples made by us ([details](JUDGE-TECHNICAL-PROOF.md#ai-that-will-not-guess-money)) |
| What has not? | Real shopkeepers, other accents, a noisy shop. We give no accuracy figure |

## Sustainable Development Goals

DueMate is relevant to [SDG 8.3](https://sdgs.un.org/goals/goal8), which includes the growth of micro, small and medium enterprises: clear payment records are a daily need for small shops and distributors. **We have measured no contribution to it.** DueMate gives no credit and does not claim to widen access to finance.

## How we would find out

The [pilot plan](../CONGRESS/evidence-closure/PILOT-PROTOCOL.md) compares two weeks before with the weeks after. Three numbers would tell us most, including whether we did harm:

1. Reported cash that the shop says is wrong, as a share of all reported cash.
2. Days until such a complaint is decided.
3. Shops asking for contact to stop.

## Still open

- No legal review under the Personal Data Protection Act 2026. Needed before any real shop's data is stored.
- Sample data is hosted in Singapore, outside Bangladesh.
- No shopkeeper or outside reader has checked the Bangla wording, including the permission text.
- There is no independent complaints body.
