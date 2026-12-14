// Strings for the v0.23.0 follow-up surfaces (collection policy,
// period close-out, guided onboarding). English + Bangla with the
// same keys — parity is pinned by tests. The dashboard renders
// English today (like the rest of the staff dashboard); the Bangla
// copy is a DRAFT, unverified by a native speaker, kept in lockstep
// so a future dashboard language toggle never ships half-translated.
// Amounts/dates are never in here — pages format and slot them in.

export type IntelligenceLang = "en" | "bn";

export interface IntelligenceStrings {
  policyAllowed: string;
  policyBlocked: string;
  policyReconsider: string;
  policyHumanReview: string;
  closeOutTitle: string;
  closeOutIntro: string;
  periodFrom: string;
  periodTo: string;
  applyPeriod: string;
  opening: string;
  newInvoices: string;
  verifiedAllocations: string;
  pendingCash: string;
  pendingCredits: string;
  approvedCredits: string;
  reversals: string;
  writeOffs: string;
  expectedClosing: string;
  actualClosing: string;
  discrepancy: string;
  unallocated: string;
  disputes: string;
  unknown: string;
  downloadCsv: string;
  downloadJson: string;
  onboardingTitle: string;
  onboardingIntro: string;
  stepDone: string;
  stepTodo: string;
  warningsTitle: string;
}

const en: IntelligenceStrings = {
  policyAllowed: "Follow-up allowed",
  policyBlocked: "Follow-up blocked",
  policyReconsider: "Reconsider",
  policyHumanReview: "Human review",
  closeOutTitle: "Period close-out",
  closeOutIntro:
    "Opening to closing for one period, from real records only. Pending cash and credit notes are shown, never subtracted. A missing snapshot stays unknown — never invented.",
  periodFrom: "Period from (opening date)",
  periodTo: "Period to (closing date)",
  applyPeriod: "Show period",
  opening: "Opening outstanding",
  newInvoices: "New invoices in period",
  verifiedAllocations: "Verified allocations in period",
  pendingCash: "Cash waiting for a check (not collected)",
  pendingCredits: "Credit notes waiting for approval",
  approvedCredits: "Approved credits in period (debt reduction, not payment)",
  reversals: "Reversals in period (debt restored)",
  writeOffs: "Write-offs in period (not recovered money)",
  expectedClosing: "Expected closing (opening + movements)",
  actualClosing: "Actual closing (snapshot)",
  discrepancy: "Discrepancy (actual − expected)",
  unallocated: "Confirmed cash not yet allocated to an invoice",
  disputes: "Disputed outstanding (not chased)",
  unknown: "unknown",
  downloadCsv: "Download CSV",
  downloadJson: "Download JSON",
  onboardingTitle: "Getting started",
  onboardingIntro:
    "Each step is checked against real records in this workspace. Nothing is marked done by hand, and sample data is labelled, never counted as your progress.",
  stepDone: "Done",
  stepTodo: "To do",
  warningsTitle: "Missing configuration and warnings",
};

const bn: IntelligenceStrings = {
  policyAllowed: "ফলো-আপ অনুমোদিত",
  policyBlocked: "ফলো-আপ বন্ধ",
  policyReconsider: "আবার বিবেচনা",
  policyHumanReview: "মানুষের পর্যালোচনা",
  closeOutTitle: "সময়কালের হিসাব বন্ধ",
  closeOutIntro:
    "একটি সময়কালের শুরু থেকে শেষের হিসাব, শুধু আসল রেকর্ড থেকে। যাচাই বাকি নগদ ও ক্রেডিট নোট দেখানো হয়, কখনো বাদ দেওয়া হয় না। স্ন্যাপশট না থাকলে অজানা থাকে — কখনো বানানো হয় না।",
  periodFrom: "সময়কাল শুরু (শুরুর তারিখ)",
  periodTo: "সময়কাল শেষ (শেষের তারিখ)",
  applyPeriod: "সময়কাল দেখুন",
  opening: "শুরুর বকেয়া",
  newInvoices: "সময়কালে নতুন চালান",
  verifiedAllocations: "সময়কালে যাচাই করা বরাদ্দ",
  pendingCash: "যাচাই বাকি নগদ (সংগ্রহ হয়নি)",
  pendingCredits: "অনুমোদন বাকি ক্রেডিট নোট",
  approvedCredits: "সময়কালে অনুমোদিত ক্রেডিট (ঋণ কমা, পেমেন্ট নয়)",
  reversals: "সময়কালে উল্টানো বরাদ্দ (ঋণ ফিরেছে)",
  writeOffs: "সময়কালে মওকুফ (উদ্ধার হওয়া টাকা নয়)",
  expectedClosing: "প্রত্যাশিত শেষ বকেয়া (শুরু + পরিবর্তন)",
  actualClosing: "আসল শেষ বকেয়া (স্ন্যাপশট)",
  discrepancy: "পার্থক্য (আসল − প্রত্যাশিত)",
  unallocated: "নিশ্চিত নগদ, এখনো কোনো চালানে বরাদ্দ হয়নি",
  disputes: "আপত্তি থাকা বকেয়া (তাগাদা দেওয়া হয় না)",
  unknown: "অজানা",
  downloadCsv: "CSV ডাউনলোড",
  downloadJson: "JSON ডাউনলোড",
  onboardingTitle: "শুরু করা",
  onboardingIntro:
    "প্রতিটি ধাপ এই ওয়ার্কস্পেসের আসল রেকর্ড দিয়ে যাচাই করা হয়। হাতে করে কিছু সম্পন্ন দেখানো হয় না, আর নমুনা তথ্য চিহ্নিত থাকে — আপনার অগ্রগতি হিসেবে গণনা হয় না।",
  stepDone: "সম্পন্ন",
  stepTodo: "বাকি",
  warningsTitle: "অনুপস্থিত সেটিং ও সতর্কতা",
};

export const INTELLIGENCE_STRINGS: Record<IntelligenceLang, IntelligenceStrings> = { en, bn };
export const intelligenceStrings = (lang: IntelligenceLang = "en") => INTELLIGENCE_STRINGS[lang];
