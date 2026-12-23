# Final-week pack

**Status on 23 December 2026: no distributor, retailer or NRB conversation has been held.** Replace this line only when one has.

## 1. Three-minute demo: "Reported is not received"

**Set up first** (local PC, made-up data; needs a built app running on an empty database whose name ends in `_demo`, started with `DUEMATE_DEMO_DATASET=true` and `DUEMATE_TEST_CONTACT_TIME=12:00`):

```
node scripts/reported-cash-check.mjs --setup
```

Set `DATABASE_URL` and `BASE` (the app's address) for that command. It makes one shop with one ৳12,000 bill and prints the owner and SR sign-ins. The ordinary sample workspace has no SR or owner sign-in, so it cannot play this story.

Three windows: SR phone, shop phone, owner screen. Open the shop's page from the SR's **Bills link for the retailer**.

| Time | Do | Say |
|---|---|---|
| 0:00 | Show the shop's bill, ৳12,000 | "A shop pays cash. The SR writes it down later. Who remembers the right number?" |
| 0:25 | SR: Cash received, ৳3,000 | "The SR reports ৳3,000." |
| 0:45 | Shop: reload | "The shop sees it at once. The balance has not moved, because nobody has checked it." |
| 1:05 | Shop: Something is wrong → Missing payment → ৳5,000 | "The shop says it gave ৳5,000. The bill is paused. Nobody may chase it." |
| 1:35 | Owner: Payments | "The owner sees both accounts. DueMate does not say who is right. A person decides." |
| 2:00 | Owner: decide with a reason, **no correction amount**; then in Payments reject ৳3,000 first, record ৳5,000 and confirm it | "The money counts once, when the owner confirms it." |
| 2:35 | Shop: reload | "৳7,000 left, with a receipt. Reported is not received." |

- **Do not type a correction amount.** It creates a credit note and takes the money off twice.
- Without `--setup` the same command plays the story by itself in under a minute and saves pictures in [docs/evidence/reported-cash](../../docs/evidence/reported-cash/).
- If the internet fails, show those pictures and say they are recorded.

## 2. Ten-minute distributor talk

Ask first, show later. Do not mention DueMate's features before question 4. Full protocol: [DISTRIBUTOR-DISCOVERY.md](DISTRIBUTOR-DISCOVERY.md).

1. গত মাসে কোনো দোকানের সাথে টাকার হিসাব মেলেনি? কী হয়েছিল? · When did a shop's figure last differ from yours? What happened?
2. এসআর নগদ আনলে কে মিলিয়ে দেখেন, কখন? · When an SR brings cash, who checks it, and when?
3. এখন কী দিয়ে হিসাব রাখেন? মাসে কত খরচ হয়? · What do you use today, and what does it cost a month?
4. *(show the demo)* কোন ধাপটা আপনার কাজে লাগবে না? · Which step would not work for you?
5. এটা ব্যবহার না করার কারণ কী হতে পারে? · What would stop you using this?

Write down the date, the role (not the name), their own words, and yes or no for permission to quote. Record "no" and "not useful" as carefully as praise. One talk is one talk, not "distributors say".

## 3. NRB request

An AI cannot be the NRB. A practice review written by an AI is in [NRB-PRACTICE-REVIEW.md](NRB-PRACTICE-REVIEW.md), for preparation only.

**Ask today:** a teacher or your university's alumni office for one introduction to a graduate abroad who knows a family business, distribution, payments or software. [Bridge to Bangladesh](https://bridgetobd.org) (Oxfam) also lists mentoring; it does not say whether students can join.

> Hello, we are students in Bangladesh building a tool that records shop credit and cash collection for distributors. Could you spend 30 minutes telling us what is wrong with it? We would like to hear from someone who lives abroad and knows a family business here. The demo uses made-up data. We are asking for criticism, not an endorsement, money or introductions. We will not use your name or words without your written permission. Would any time this week suit you?

**Ask them three things:**

1. Tell me about the last time you doubted a figure from home. What did you do?
2. Which one number would you check weekly, and who would you trust to enter it?
3. Here is our cash screen. How could a relative still cheat you, and what would stop you using this?

**If nobody replies, say:** "We have asked non-resident Bangladeshis for a review; none has taken place yet, and we have not confirmed that they want this." Say it only if requests were really sent.

A real review counts once it is dated, permitted, and one comment led to a visible change. Record it in [NRB-COLLABORATION.md](NRB-COLLABORATION.md).
