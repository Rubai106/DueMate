// Retailer page strings, English + Bangla (v0.15.1, Batch 4, audit
// J-P1-13): the retailer page defaults to Bangla and toggles to
// English. The staff dashboard stays English — only the retailer
// side is translated.
//
// THE BANGLA COPY IS UNVERIFIED BY A NATIVE SPEAKER. It reuses the
// call script's Bangla lines where they exist (the greeting, the
// balance check, the Friday promise — lib/call.ts, app/CallPanel.tsx)
// and translates the rest in the same plain register. Until the owner
// or a native speaker reads it, treat every Bangla line as a draft:
// the toggle exists so a Bangla reader can say what is wrong, not as
// a claim the copy is right.
//
// Amounts and dates are NEVER translated: they are rendered by the
// page itself (৳ + en-IN digits, formatDateBD) and only slotted into
// the templates as {amount} / {date} / {cap} / {remaining} — the
// dictionary holds no amount or date formatting of its own.

export type RetailerLang = "bn" | "en";

export const RETAILER_LANG_COOKIE = "duemate-retailer-lang";

/** Bangla unless the cookie says English — the retailer page
 *  defaults to Bangla (J-P1-13). An unknown value is Bangla too:
 *  a bad cookie must never strand a retailer on a page they cannot
 *  read. */
export function retailerLangFromCookie(cookieHeader: string | null): RetailerLang {
  if (!cookieHeader) return "bn";
  for (const part of cookieHeader.split(";")) {
    const [name, ...rest] = part.trim().split("=");
    if (name === RETAILER_LANG_COOKIE) {
      return rest.join("=").trim() === "en" ? "en" : "bn";
    }
  }
  return "bn";
}

/** Fill {name} slots in a template. Unknown slots are left as-is so
 *  a missing value shows up visibly instead of silently vanishing. */
export function fill(template: string, vars: Record<string, string>): string {
  return template.replace(/\{(\w+)\}/g, (m, key) => (key in vars ? vars[key] : m));
}

export interface RetailerStrings {
  eyebrow: string;
  hero: string;
  noShopIntro: string;
  noShopPhone: string;
  disclosureNoShop: string;
  disclosureShop: string;
  afterOpen: string;
  backLink: string;
  shopIntro: string;
  invoiceLabel: string;
  invoicePlaceholder: string;
  findInvoice: string;
  noInvoiceNumber: string;
  noInvoices: string;
  due: string;
  statusSettled: string;
  statusDisputed: string;
  statusOpen: string;
  confirmed: string;
  disputeOpen: string;
  agreed: string;
  toggleLabel: string;
  // Confirm this balance
  confirmHeading: string;
  notePlaceholder: string;
  amountLabel: string;
  confirmButton: string;
  confirming: string;
  amountHint: string;
  confirmFootnote: string;
  confirmSuccess: string;
  // Dispute
  disputeHeading: string;
  disputeLabels: Record<string, string>;
  disputeAmountLabel: string;
  disputePlaceholder: string;
  reportButton: string;
  reporting: string;
  disputeSuccess: string;
  // v0.26.0 — review-and-confirm before a dispute opens
  disputeChooseType: string;
  disputeScopeWhole: string;
  disputeScopePart: string;
  disputeDetailLabel: string;
  disputeReview: string;
  disputeReviewHeading: string;
  disputeReviewNote: string;
  disputeConfirm: string;
  disputeBack: string;
  disputeNeedType: string;
  disputeNeedScope: string;
  disputeNeedAmount: string;
  disputeNeedDetail: string;
  disputeInvoiceLabel: string;
  disputeAmountRow: string;
  disputeTypeRow: string;
  disputeReasonRow: string;
  // Pay with bKash
  payHeading: string;
  paySandbox: string;
  payBody: string;
  ofTotal: string;
  payButton: string;
  openingBkash: string;
  payAmountHint: string;
  payAmountLabel: string;
  payOutstanding: string;
  // Weekly cap
  capHeading: string;
  capBody: string;
  perWeek: string;
  saveCapButton: string;
  savingCap: string;
  capHint: string;
  capLabel: string;
  capSuccess: string;
  // Delete call transcripts
  deleteHeading: string;
  deleteBody: string;
  deleteButton: string;
  deleteConfirmButton: string;
  deleting: string;
  deleteSuccess: string;
  deleteError: string;
  // Call permission (v0.19.0, item A1 — strict consent): the
  // retailer grants on their own link page. Bangla copy is a draft,
  // unverified by a native speaker, like the rest of this file.
  consentHeading: string;
  consentBody: string;
  consentButton: string;
  consentWithdrawButton: string;
  consentStopped: string;
  connectionError: string;
  consenting: string;
  consentSuccess: string;
  consentGranted: string;
  consentGrantedLink: string;
  consentGrantedAttested: string;
  consentHowInPerson: string;
  consentHowPhone: string;
  consentWithdrawConfirmButton: string;
  consentError: string;
  // Paste-a-link
  pasteHeading: string;
  pasteLabel: string;
  pastePlaceholder: string;
  pasteButton: string;
  pasteEmptyHint: string;
  pasteInvalidHint: string;
}

const en: RetailerStrings = {
  eyebrow: "DueMate · Retailer",
  hero: "Your bills, checked by you.",
  noShopIntro:
    "To see your invoices, open the secure link your distributor sent you. Each link works once and lasts 24 hours — if yours has expired or you never got one, ask your distributor for a new link.",
  noShopPhone:
    "Your phone number alone does not open your bills, and it is never typed in here: only the link proves the bills are yours.",
  disclosureNoShop:
    "DueMate never calls you. Only your distributor's staff may call you, from their own phone, and only if you allow it.",
  disclosureShop:
    "DueMate never calls you. Your distributor's staff may call you from their own phone if you allow it below — a real person, not a machine. What you choose here is kept by your distributor; DueMate does not share it with other distributors.",
  afterOpen:
    "Once your bills are open you can confirm what you owe, report a missing payment, a return, or a wrong charge, pay with bKash, and set your own weekly promise cap.",
  backLink: "← Back to the distributor view",
  shopIntro:
    "Showing invoices for {shop}. Confirm what you owe, or report a missing payment, a return, or a wrong charge. Nothing here is shared with other shops.",
  invoiceLabel: "Invoice number (optional)",
  invoicePlaceholder: "INV-221",
  findInvoice: "Find invoice",
  noInvoiceNumber: "No invoice {number} for {shop}.",
  noInvoices: "{shop} has no invoices on record.",
  due: "Due {date}",
  statusSettled: "Settled",
  statusDisputed: "Dispute open",
  statusOpen: "Open",
  confirmed: "You confirmed",
  disputeOpen: "Dispute open — “{reason}”. The whole bill is paused — no payment will be asked for on any part of it until a person decides.",
  agreed: "Dispute decision: “{note}”",
  toggleLabel: "Language",
  confirmHeading: "Confirm this balance",
  notePlaceholder: "Note (optional)",
  amountLabel: "Amount to confirm",
  confirmButton: "Confirm {amount} — this is correct",
  confirming: "Confirming…",
  amountHint: "Enter the amount above first — the button stays grey until there is one.",
  confirmFootnote: "Confirming records an agreement, not a payment. Money still moves through settlement.",
  confirmSuccess: "Confirmed — recorded as an agreement, not a payment.",
  disputeHeading: "Something is wrong with this bill?",
  disputeLabels: {
    MISSING_PAYMENT: "Missing payment — I paid, it is not showing",
    RETURN: "Return — goods were returned",
    WRONG_CHARGE: "Wrong charge — the bill is wrong",
    DAMAGED_OR_MISSING: "Goods missing or damaged",
    DELIVERY: "Delivery problem — not delivered as billed",
    DUPLICATE_INVOICE: "Billed twice for the same goods",
    PAYMENT_ALLOCATION: "My payment was put on the wrong bill",
    OTHER: "Something else",
  },
  disputeAmountLabel: "Amount you disagree with (৳) — leave empty if it is the whole bill",
  disputePlaceholder: "What happened? (e.g. paid ৳5,000 on 2 Dec, not showing)",
  reportButton: "Report it — a person reviews, no calls until then",
  reporting: "Reporting…",
  disputeSuccess: "Dispute open. The whole bill is paused — no payment will be asked for on any part of it until a person decides.",
  disputeChooseType: "Choose what is wrong",
  disputeScopeWhole: "The whole amount still owed ({amount})",
  disputeScopePart: "Only part of it (the whole bill still pauses until a person decides)",
  disputeDetailLabel: "What happened? (required)",
  disputeReview: "Review before sending",
  disputeReviewHeading: "Check your dispute",
  disputeReviewNote: "Nothing is sent until you press Confirm. A person at the distributor reviews it; even if you dispute only part of it, the whole bill is paused and no payment is asked for on any part of it until a person decides.",
  disputeConfirm: "Confirm and send dispute",
  disputeBack: "Go back and change",
  disputeNeedType: "Choose what is wrong with the bill.",
  disputeNeedScope: "Say whether you dispute the whole amount or only part of it.",
  disputeNeedAmount: "Enter the amount you disagree with, in whole taka, up to {amount}.",
  disputeNeedDetail: "Say what happened in a few words (at least 4 characters).",
  disputeInvoiceLabel: "Bill",
  disputeAmountRow: "Amount disputed",
  disputeTypeRow: "Problem",
  disputeReasonRow: "Your words",
  payHeading: "Pay with bKash — from your own phone",
  paySandbox: "Sandbox — test payment, no real money moves.",
  payBody:
    "You pay in bKash with your own wallet, OTP and PIN. Starting a payment is not a payment: your bill changes only after bKash confirms it. You can pay part now; the bill closes only when fully paid. {remaining} still outstanding.",
  ofTotal: "of {amount} total",
  payButton: "Pay with bKash — {amount}",
  openingBkash: "Opening bKash…",
  payAmountHint: "Enter an amount between ৳1 and {remaining}.",
  payAmountLabel: "bKash amount",
  payOutstanding: "Still outstanding on this invoice: {remaining}",
  capHeading: "Your weekly promise cap — you set it",
  capBody:
    "Promises in any one week cannot total more than this cap. It is yours to set — the distributor cannot raise it for you, and a promise above it is refused with a smaller amount suggested instead. Current cap: {cap} per week.",
  perWeek: "taka per week",
  saveCapButton: "Save my weekly cap",
  savingCap: "Saving…",
  capHint: "Enter a cap of more than ৳0 first.",
  capLabel: "Weekly promise cap in taka",
  capSuccess: "Your weekly promise cap is now {cap}. Promises in any one week cannot total more than this.",
  deleteHeading: "Your call transcripts — you can delete them",
  deleteBody:
    "Transcripts of calls to you are kept for 90 days and then deleted automatically. You can delete them sooner here. Call dates, outcomes and duration are retained. Only the words go — your financial records are retained.",
  deleteButton: "Delete my call transcripts",
  deleteConfirmButton: "Tap again to delete — this cannot be undone",
  deleting: "Deleting…",
  deleteSuccess: "Call transcripts deleted. Your invoices, promises, and payments are untouched.",
  deleteError: "The transcripts could not be deleted.",
  consentHeading: "Calls about your bills — your permission",
  consentBody:
    "May your distributor's staff phone you about unpaid bills? A person calls from their own phone. You can stop calls any time — tap the button again or tell them — and saying yes never means you agree to pay.",
  consentButton: "Yes, you may call me about my bills",
  consentWithdrawButton: "Withdraw call permission",
  consentStopped: "Calls stopped",
  connectionError: "Connection interrupted. Please retry.",
  consenting: "Saving…",
  consentSuccess: "Thank you — your permission is recorded. You can withdraw it here any time.",
  consentGranted:
    "You have allowed your distributor's staff to phone you about your bills. You can withdraw this any time.",
  consentGrantedLink:
    "You allowed your distributor's staff to phone you about your bills, on this link. You can withdraw this any time.",
  consentGrantedAttested:
    "Staff recorded that you agreed to calls about your bills ({how}). If that is not right, withdraw it here — staff must stop calling.",
  consentHowInPerson: "agreed in person",
  consentHowPhone: "agreed on a call you started",
  consentWithdrawConfirmButton: "Tap again to withdraw — staff will stop calling",
  consentError: "Your permission could not be saved.",
  pasteHeading: "Already have a link?",
  pasteLabel: "Paste your retailer link here",
  pastePlaceholder: "https://…/retailer/link?token=… or just the token",
  pasteButton: "Open your bills",
  pasteEmptyHint: "Paste your retailer link or its token first.",
  pasteInvalidHint: "That does not look like a retailer link — paste the full link your distributor sent you.",
};

const bn: RetailerStrings = {
  eyebrow: "DueMate · খুচরা বিক্রেতা",
  hero: "আপনার বিল, আপনিই যাচাই করুন।",
  noShopIntro:
    "আপনার চালান দেখতে, পরিবেশক আপনাকে যে নিরাপদ লিংক পাঠিয়েছেন সেটি খুলুন। প্রতিটি লিংক একবারই কাজ করে এবং ২৪ ঘণ্টা থাকে — আপনার লিংকের মেয়াদ শেষ হয়ে গেলে বা না পেয়ে থাকলে, পরিবেশকের কাছে নতুন লিংক চান।",
  noShopPhone:
    "শুধু আপনার ফোন নম্বর দিয়ে আপনার বিল খোলে না, আর এখানে নম্বর লেখাও হয় না: শুধু লিংকই প্রমাণ করে বিলগুলো আপনার।",
  disclosureNoShop:
    "DueMate নিজে কখনো আপনাকে ফোন করে না। শুধু আপনার পরিবেশকের কর্মী নিজের ফোন থেকে ফোন করতে পারেন, এবং তা শুধু আপনি অনুমতি দিলে।",
  disclosureShop:
    "DueMate নিজে কখনো আপনাকে ফোন করে না। আপনি নিচে অনুমতি দিলে আপনার পরিবেশকের কর্মী নিজের ফোন থেকে আপনাকে ফোন করতে পারেন — একজন মানুষ, কোনো যন্ত্র নয়। এখানে আপনি যা বেছে নেন তা আপনার পরিবেশকের কাছে থাকে; DueMate অন্য পরিবেশককে তা জানায় না।",
  afterOpen:
    "বিল খুললে আপনি যা দিতে হবে তা নিশ্চিত করতে পারবেন, হারিয়ে যাওয়া পরিশোধ, ফেরত বা ভুল বিল জানাতে পারবেন, বিকাশে পরিশোধ করতে পারবেন এবং নিজের সাপ্তাহিক প্রতিশ্রুতির সীমা ঠিক করতে পারবেন।",
  backLink: "← পরিবেশকের পাতায় ফিরুন",
  shopIntro:
    "{shop}-এর চালানগুলো দেখানো হচ্ছে। যা দিতে হবে তা নিশ্চিত করুন, অথবা হারিয়ে যাওয়া পরিশোধ, ফেরত বা ভুল বিল জানান। এখানকার কিছুই অন্য দোকানের সঙ্গে ভাগ করা হয় না।",
  invoiceLabel: "চালান নম্বর (ঐচ্ছিক)",
  invoicePlaceholder: "INV-221",
  findInvoice: "চালান খুঁজুন",
  noInvoiceNumber: "{shop}-এর নামে {number} চালান নেই।",
  noInvoices: "{shop}-এর নামে কোনো চালান নেই।",
  due: "পরিশোধের শেষ তারিখ {date}",
  statusSettled: "পরিশোধিত",
  statusDisputed: "বিরোধ খোলা আছে",
  statusOpen: "খোলা আছে",
  confirmed: "আপনি নিশ্চিত করেছেন",
  disputeOpen: "বিরোধ খোলা আছে — “{reason}”। পুরো বিলটি স্থগিত আছে — একজন মানুষ সিদ্ধান্ত না দেওয়া পর্যন্ত এই বিলের কোনো অংশের টাকাই চাওয়া হবে না।",
  agreed: "আপত্তির সিদ্ধান্ত: “{note}”",
  toggleLabel: "ভাষা",
  confirmHeading: "এই হিসাবটি নিশ্চিত করুন",
  notePlaceholder: "মন্তব্য (ঐচ্ছিক)",
  amountLabel: "নিশ্চিত করার অঙ্ক",
  confirmButton: "{amount} নিশ্চিত করুন — এটি সঠিক",
  confirming: "নিশ্চিত করা হচ্ছে…",
  amountHint: "আগে উপরে টাকার অঙ্ক লিখুন — অঙ্ক না থাকলে বোতামটি ধূসর থাকবে।",
  confirmFootnote: "নিশ্চিত করা মানে একটি চুক্তি লিপিবদ্ধ করা, পরিশোধ নয়। টাকা এখনও নিষ্পত্তির মাধ্যমেই যাবে।",
  confirmSuccess: "নিশ্চিত হয়েছে — চুক্তি হিসেবে লিপিবদ্ধ হয়েছে, পরিশোধ হিসেবে নয়।",
  disputeHeading: "এই বিলে কিছু ভুল আছে?",
  disputeLabels: {
    MISSING_PAYMENT: "হারিয়ে যাওয়া পরিশোধ — আমি টাকা দিয়েছি, দেখাচ্ছে না",
    RETURN: "ফেরত — পণ্য ফেরত দেওয়া হয়েছে",
    WRONG_CHARGE: "ভুল বিল — বিলটি ভুল",
    DAMAGED_OR_MISSING: "মাল কম বা নষ্ট এসেছে",
    DELIVERY: "ডেলিভারিতে সমস্যা — বিল অনুযায়ী মাল আসেনি",
    DUPLICATE_INVOICE: "একই মালের জন্য দুইবার বিল",
    PAYMENT_ALLOCATION: "আমার পরিশোধ অন্য বিলে বসানো হয়েছে",
    OTHER: "অন্য কিছু",
  },
  disputeAmountLabel: "যত টাকা নিয়ে আপত্তি (৳) — পুরো বিল হলে খালি রাখুন",
  disputePlaceholder: "কী হয়েছে? (যেমন: 2 Dec-এ ৳5,000 দিয়েছি, দেখাচ্ছে না)",
  reportButton: "জানান — একজন মানুষ দেখবেন, ততক্ষণ কোনো ফোন নয়",
  reporting: "জানানো হচ্ছে…",
  disputeSuccess: "বিরোধ খোলা হয়েছে। পুরো বিলটি স্থগিত আছে — একজন মানুষ সিদ্ধান্ত না দেওয়া পর্যন্ত এই বিলের কোনো অংশের টাকাই চাওয়া হবে না।",
  disputeChooseType: "কী ভুল হয়েছে বেছে নিন",
  disputeScopeWhole: "পুরো বকেয়া টাকা ({amount})",
  disputeScopePart: "শুধু কিছু অংশ (তবু সিদ্ধান্ত না হওয়া পর্যন্ত পুরো বিল স্থগিত থাকবে)",
  disputeDetailLabel: "কী হয়েছে? (লিখতে হবে)",
  disputeReview: "পাঠানোর আগে দেখে নিন",
  disputeReviewHeading: "আপনার আপত্তি মিলিয়ে নিন",
  disputeReviewNote: "‘নিশ্চিত করুন’ না চাপা পর্যন্ত কিছু পাঠানো হবে না। ডিস্ট্রিবিউটরের একজন মানুষ দেখবেন; শুধু কিছু অংশ নিয়ে আপত্তি হলেও পুরো বিলটি স্থগিত থাকবে এবং সিদ্ধান্ত না হওয়া পর্যন্ত কোনো অংশের টাকাই চাওয়া হবে না।",
  disputeConfirm: "নিশ্চিত করে আপত্তি পাঠান",
  disputeBack: "ফিরে গিয়ে বদলান",
  disputeNeedType: "বিলে কী ভুল তা বেছে নিন।",
  disputeNeedScope: "পুরো টাকা নিয়ে নাকি কিছু অংশ নিয়ে আপত্তি, তা বেছে নিন।",
  disputeNeedAmount: "যত টাকা নিয়ে আপত্তি তা পূর্ণ সংখ্যায় লিখুন, {amount}-এর বেশি নয়।",
  disputeNeedDetail: "কী হয়েছে কয়েক শব্দে লিখুন (অন্তত ৪টি অক্ষর)।",
  disputeInvoiceLabel: "বিল",
  disputeAmountRow: "আপত্তির টাকা",
  disputeTypeRow: "সমস্যা",
  disputeReasonRow: "আপনার কথা",
  payHeading: "বিকাশে পরিশোধ করুন — আপনার নিজের ফোন থেকে",
  paySandbox: "স্যান্ডবক্স — পরীক্ষামূলক পরিশোধ, আসল টাকা যায় না।",
  payBody:
    "বিকাশে নিজের ওয়ালেট, ওটিপি ও পিন দিয়ে পরিশোধ করবেন। পরিশোধ শুরু করা মানেই পরিশোধ নয়: বিকাশ নিশ্চিত করার পরেই আপনার বিল বদলাবে। এখন আংশিক পরিশোধ করতে পারেন; পুরো টাকা পরিশোধ হলেই বিল বন্ধ হবে। এখনও {remaining} বাকি আছে।",
  ofTotal: "মোট {amount}-এর মধ্যে",
  payButton: "বিকাশে পরিশোধ করুন — {amount}",
  openingBkash: "বিকাশ খোলা হচ্ছে…",
  payAmountHint: "৳1 থেকে {remaining}-এর মধ্যে একটি অঙ্ক লিখুন।",
  payAmountLabel: "বিকাশের অঙ্ক",
  payOutstanding: "এই চালানে এখনও বাকি: {remaining}",
  capHeading: "আপনার সাপ্তাহিক প্রতিশ্রুতির সীমা — আপনিই ঠিক করুন",
  capBody:
    "কোনো এক সপ্তাহে প্রতিশ্রুতি মোট এই সীমার বেশি হতে পারবে না। এটি আপনার — পরিবেশক আপনার জন্য এটি বাড়াতে পারবেন না, আর সীমার বেশি প্রতিশ্রুতি দিলে তা ফিরিয়ে দিয়ে ছোট অঙ্কের প্রস্তাব দেওয়া হয়। বর্তমান সীমা: প্রতি সপ্তাহে {cap}।",
  perWeek: "টাকা প্রতি সপ্তাহে",
  saveCapButton: "আমার সাপ্তাহিক সীমা সংরক্ষণ করুন",
  savingCap: "সংরক্ষণ করা হচ্ছে…",
  capHint: "আগে ৳0-এর বেশি একটি সীমা লিখুন।",
  capLabel: "সাপ্তাহিক প্রতিশ্রুতির সীমা (টাকায়)",
  capSuccess: "আপনার সাপ্তাহিক প্রতিশ্রুতির সীমা এখন {cap}। কোনো এক সপ্তাহে প্রতিশ্রুতি মোট এর চেয়ে বেশি হতে পারবে না।",
  deleteHeading: "আপনার কলের লিখিত কথোপকথন — আপনি মুছে ফেলতে পারেন",
  deleteBody:
    "আপনাকে করা কলের লিখিত কথোপকথন ৯০ দিন রাখা হয়, তারপর নিজে থেকেই মুছে যায়। চাইলে এখান থেকে আরও আগেও মুছে ফেলতে পারেন। কলের তারিখ, ফলাফল ও সময়কাল সংরক্ষিত থাকে। শুধু কথাগুলোই যাবে — আপনার চালান, প্রতিশ্রুতি ও পরিশোধ যেমন আছে তেমনই থাকবে।",
  deleteButton: "আমার কলের লিখিত কথোপকথন মুছুন",
  deleteConfirmButton: "আবার চাপ দিয়ে মুছুন — এটি ফেরানো যাবে না",
  deleting: "মোছা হচ্ছে…",
  deleteSuccess: "কলের লিখিত কথোপকথন মুছে ফেলা হয়েছে। আপনার চালান, প্রতিশ্রুতি ও পরিশোধ যেমন ছিল তেমনই আছে।",
  deleteError: "লিখিত কথোপকথন মোছা যায়নি।",
  consentHeading: "আপনার বিল নিয়ে ফোন — আপনার অনুমতি",
  consentBody:
    "আপনার পরিবেশকের কর্মী কি অপরিশোধিত বিল নিয়ে আপনাকে ফোন করতে পারবেন? একজন মানুষ নিজের ফোন থেকে ফোন করবেন। যেকোনো সময় ফোন বন্ধ করতে পারবেন — আবার বোতাম চাপুন বা তাঁদের বলুন। হ্যাঁ বলা মানে টাকা দিতে রাজি হওয়া নয়।",
  consentButton: "হ্যাঁ, আমার বিল নিয়ে আমাকে ফোন করতে পারেন",
  consentWithdrawButton: "কলের অনুমতি প্রত্যাহার করুন",
  consentStopped: "কল বন্ধ করা হয়েছে",
  connectionError: "সংযোগ বিচ্ছিন্ন। আবার চেষ্টা করুন।",
  consenting: "সংরক্ষণ করা হচ্ছে…",
  consentSuccess: "ধন্যবাদ — আপনার অনুমতি লিপিবদ্ধ হয়েছে। যেকোনো সময় এখানে তা প্রত্যাহার করতে পারবেন।",
  consentGranted: "আপনি আপনার পরিবেশকের কর্মীদের বিল নিয়ে ফোন করার অনুমতি দিয়েছেন। যেকোনো সময় তা প্রত্যাহার করতে পারবেন।",
  consentGrantedLink: "আপনি এই লিংকেই আপনার পরিবেশকের কর্মীদের বিল নিয়ে ফোন করার অনুমতি দিয়েছেন। যেকোনো সময় তা প্রত্যাহার করতে পারবেন।",
  consentGrantedAttested: "কর্মীরা লিখেছেন যে আপনি বিল নিয়ে ফোনে রাজি হয়েছেন ({how})। এটি ঠিক না হলে এখান থেকে প্রত্যাহার করুন — কর্মীদের ফোন বন্ধ করতে হবে।",
  consentHowInPerson: "সামনাসামনি রাজি হয়েছেন",
  consentHowPhone: "আপনার শুরু করা ফোনে রাজি হয়েছেন",
  consentWithdrawConfirmButton: "প্রত্যাহার করতে আবার চাপুন — কর্মীরা ফোন বন্ধ করবেন",
  consentError: "আপনার অনুমতি সংরক্ষণ করা যায়নি।",
  pasteHeading: "ইতিমধ্যে লিংক আছে?",
  pasteLabel: "আপনার খুচরা বিক্রেতার লিংক এখানে বসান",
  pastePlaceholder: "https://…/retailer/link?token=… অথবা শুধু টোকেনটি",
  pasteButton: "আপনার বিল খুলুন",
  pasteEmptyHint: "আগে আপনার খুচরা বিক্রেতার লিংক বা তার টোকেনটি বসান।",
  pasteInvalidHint: "এটি খুচরা বিক্রেতার লিংক বলে মনে হচ্ছে না — পরিবেশক আপনাকে যে পুরো লিংক পাঠিয়েছেন সেটি বসান।",
};

export const RETAILER_STRINGS: Record<RetailerLang, RetailerStrings> = { bn, en };

export function retailerStrings(lang: RetailerLang): RetailerStrings {
  return RETAILER_STRINGS[lang];
}

// Server error messages shown on the Bangla retailer page (v0.21.0, §8.4).
// API routes answer in English; a Bangla reader must never see a raw
// English sentence. Known messages map to a plain Bangla line with the next
// action; anything unknown gets a generic Bangla line instead of the
// English text. DRAFT COPY — needs native-speaker review like the rest of
// this file (see CONGRESS/rc3/bangla-review-checklist.md).
const BN_ERRORS: Array<[RegExp, string]> = [
  [/press Confirm to send/i, "আপত্তিটি দেখে ‘নিশ্চিত করুন’ চাপুন — তার আগে কিছু পাঠানো হয় না।"],
  [/Choose what is wrong/i, "বিলে কী ভুল তা বেছে নিন।"],
  [/Say what happened in 4/i, "কী হয়েছে কয়েক শব্দে লিখুন (অন্তত ৪টি অক্ষর)।"],
  [/whole amount or only part/i, "পুরো টাকা নিয়ে নাকি কিছু অংশ নিয়ে আপত্তি, তা বেছে নিন।"],
  // Specific gate messages first (v0.23.5): the bKash approval-gate
  // text contains "links", which the generic link-expired pattern
  // below used to claim — misdiagnosing it as an expired link.
  [/sandbox bKash test payments only run in the sample workspace/i, "এই দোকানে পরীক্ষামূলক বিকাশ পরিশোধ চালু নেই। অনুগ্রহ করে সরাসরি পরিবেশককে টাকা দিন।"],
  [/live bKash payments cannot run in the sample workspace/i, "এই নমুনা হিসাবে আসল বিকাশ পরিশোধ করা যায় না। কোনো টাকা কাটা হয়নি।"],
  [/online payment links unlock|online payment is not available/i, "এই দোকানে এখন অনলাইনে টাকা দেওয়া যাচ্ছে না। অনুগ্রহ করে সরাসরি পরিবেশককে টাকা দিন।"],
  [/workspace is suspended|suspended/i, "এই পরিবেশকের হিসাব এখন বন্ধ আছে। অনুগ্রহ করে সরাসরি পরিবেশকের সঙ্গে যোগাযোগ করুন।"],
  [/historical payment/i, "পুরোনো একটি পরিশোধ যাচাই হচ্ছে। এখন কিছু করতে হবে না — যাচাই শেষে আবার দেখুন।"],
  [/confirm amount must match/i, "নিশ্চিত করার অঙ্কটি উপরে দেখানো বকেয়ার সমান হতে হবে। বকেয়া ভুল মনে হলে নিচে আপত্তি জানান।"],
  [/disputed amount exceeds/i, "আপত্তির অঙ্কটি এই বিলের বকেয়ার চেয়ে বেশি। বকেয়া বা তার কম লিখুন, অথবা পুরো বিলের জন্য খালি রাখুন।"],
  [/balance changed|current balance|latest proposal|proposal expired/i, "বকেয়ার হিসাব বদলেছে। পৃষ্ঠাটি আবার লোড করে নতুন হিসাব দেখুন, অথবা আপত্তি জানান।"],
  [/settled/i, "এই বিল পরিশোধ হয়ে গেছে। এতে আর কিছু করার দরকার নেই।"],
  [/closed or under review|under review|paused/i, "এই বিল এখন পর্যালোচনায় আছে, তাই এটি বদলানো যাচ্ছে না। প্রয়োজনে সাহায্য চান।"],
  [/not found|does not belong|unavailable/i, "বিলটি পাওয়া যায়নি। পরিবেশকের পাঠানো লিংকটি আবার খুলুন।"],
  [/cannot be below.*committed/i, "এই সপ্তাহে ইতিমধ্যে প্রতিশ্রুত টাকার চেয়ে সীমা কম করা যাবে না। বেশি সীমা লিখুন, অথবা আগামী সপ্তাহ পর্যন্ত অপেক্ষা করুন।"],
  [/category must be one of/i, "বিলে কী সমস্যা, সেটি বেছে নিন।"],
  [/disputed amount must be|disputed amount.*up to the remaining/i, "আপত্তির টাকার পরিমাণ বকেয়ার মধ্যে পূর্ণ সংখ্যায় লিখুন।"],
  [/reason/i, "অনুগ্রহ করে কারণটি লিখুন।"],
  [/choose the invoice/i, "অনুগ্রহ করে বিলটি বেছে নিন।"],
  [/weekly limit/i, "সাপ্তাহিক সীমাটি পূর্ণ টাকায় লিখুন (০ বা তার বেশি)।"],
  [/checkout is already open/i, "এই বিলের জন্য বিকাশ পরিশোধ ইতিমধ্যে শুরু হয়েছে। সেই পরিশোধটি শেষ করুন, অথবা কিছুক্ষণ পরে আবার চেষ্টা করুন।"],
  [/exceeds the invoice balance/i, "টাকার পরিমাণ বকেয়ার চেয়ে বেশি। বকেয়া পরিমাণ বা তার কম লিখুন।"],
  [/whole number of taka|whole taka|weeklycap|non-negative/i, "টাকার পরিমাণটি পূর্ণ সংখ্যায় লিখুন (যেমন ৫০০০)।"],
  [/too many|rate|wait/i, "অনেকবার চেষ্টা হয়েছে। কিছুক্ষণ পরে আবার চেষ্টা করুন।"],
  [/csrf|session|sign in|expired|link/i, "লিংকের মেয়াদ শেষ হয়েছে। পরিবেশকের কাছ থেকে নতুন লিংক চেয়ে নিন।"],
];
// English mode (v0.25.6, D2): the API answers in English, but some of
// those answers are internal shorthand ("invoice is retailer_hold",
// "category must be one of …", "allowed (boolean) is required") or
// name the wrong fix. Map those to a plain, correct English line;
// already-plain sentences pass through unchanged.
const EN_ERRORS: Array<[RegExp, string]> = [
  [/press Confirm to send/i, "Review the dispute and press Confirm — nothing is sent before that."],
  [/sandbox bKash test payments only run in the sample workspace/i, "Test bKash payments are not available for this shop. Please pay your distributor directly."],
  [/live bKash payments cannot run in the sample workspace/i, "Real bKash payments cannot run in this sample account. No money was taken."],
  [/online payment links unlock|online payment is not available/i, "Online payment is not available for this shop right now. Please pay your distributor directly."],
  [/category must be one of/i, "Choose what is wrong with this bill."],
  [/allowed \(boolean\) is required/i, "Your call permission could not be saved. Reload the page and try again."],
  [/invoice is (retailer_hold|delivery_review|allocation_review|historical_review)/i, "This bill is paused while a person reviews it, so it cannot be changed right now. Ask for help if you need it."],
  [/invoice is disputed/i, "This bill already has an open dispute. A person is reviewing it — no payment is being asked for meanwhile."],
  [/invoice is settled|already settled/i, "This bill is already settled. Nothing more is owed on it."],
  [/shop not found|invoice not found|does not belong/i, "We could not find that bill from this link. Open the newest link your distributor sent, or ask them for a new one."],
  [/csrf|sign in required|session/i, "This link session has ended. Ask your distributor for a new link and open it again."],
  [/checkout is already open/i, "A bKash payment for this bill is already open. Finish that payment, or wait a little and try again."],
  [/exceeds the invoice balance/i, "That amount is more than this bill still owes. Enter the amount still owed, or less."],
  // Field-specific confirm/dispute amount errors: name the field and
  // the fix, never a generic line (confirm 101 / dispute 101 on a
  // ৳100 bill both landed here).
  [/confirm amount must match|review the current balance or open a dispute/i, "That amount does not match what this bill still owes. Enter the exact remaining amount shown above to confirm it — or report a dispute below if the balance is wrong."],
  [/review the current balance and submit whole taka/i, "Enter the amount to confirm in whole taka (for example 5000), matching the remaining amount shown above."],
  [/disputed amount exceeds/i, "The disputed amount is more than this bill still owes. Enter the amount still owed or less — or leave it empty to dispute the whole bill."],
  [/disputed amount/i, "Enter the disputed amount in whole taka, no more than this bill still owes."],
];
export function retailerError(t: RetailerStrings, error: unknown, fallback?: string): string {
  const text = typeof error === "string" && error.trim() ? error : "";
  // Language from the dictionary's own words, never object identity:
  // `t` reaches client components serialised from the server page, so
  // `t === en` was always false in the browser and English readers
  // got the Bangla generic error for every confirm/dispute failure.
  // toggleLabel is "Language" only in the English dictionary.
  const isEn = t.toggleLabel === "Language";
  if (isEn) {
    for (const [pattern, line] of EN_ERRORS) if (pattern.test(text)) return line;
    // Never leak internal shorthand (snake_case statuses, field names)
    // to an English reader either.
    if (text && /[a-z]+_[a-z]+|\(boolean\)|must be one of/i.test(text))
      return fallback || "The request could not be completed. Reload the page or ask for help.";
    return text || fallback || "The request could not be completed. Reload the page or ask for help.";
  }
  for (const [pattern, line] of BN_ERRORS) if (pattern.test(text)) return line;
  // A Bangla fallback from the caller beats the generic line; an
  // English fallback never leaks into the Bangla page (v0.23.8).
  if (fallback && /[\u0980-\u09FF]/.test(fallback)) return fallback;
  return "অনুরোধটি সম্পন্ন হয়নি। পৃষ্ঠাটি আবার লোড করুন, অথবা সাহায্য চান।";
}
