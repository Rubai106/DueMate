# Bangla language review — checklist for an independent reviewer

**Status: not yet performed.** All retailer-facing Bangla copy is a draft (see the header of `lib/retailer-i18n.ts`).

Reviewer (name, relationship to team, native speaker y/n): ______  Date: ______

For each item mark OK / Change (write the replacement) / Unclear:

1. Balance lines: "মূল চালান", "বরাদ্দকৃত পরিশোধ", and the remaining amount. Would a shopkeeper with no accounting training understand them?
2. Confirm vs dispute buttons: is it clear that confirming agrees to the **amount**, not to paying today?
3. Proposal read-back (`{date} তারিখে {amount} দেবেন। আপনি কি নিশ্চিত?`): is the commitment clear and non-coercive?
4. Refusal and "stop calls" wording: can the retailer say no without feeling pressured?
5. Human-help request: is it obvious how to reach a person?
6. Weekly limit (capacity) explanation: does it make clear the limit is private and voluntary?
7. Historical-review notice ("পুরোনো পরিশোধ যাচাই হচ্ছে…"): does it reassure the retailer that no payment is being demanded?
8. New error lines in `retailerError` (`lib/retailer-i18n.ts`, v0.21.0): natural? Does each give a next step?
9. Taka amounts and dates: are they readable on a low-end Android phone (font, size, digits)?
10. Any English or technical word that remains on the Bangla page.

Return the sheet to the team. Do not mark the language "validated" in any submission until this sheet is complete and signed.
