// The home page's words, in English and Bangla, side by side so a change to
// one is not forgotten in the other. Every line must be true of the product
// today; nothing here is a customer quote or a measured result.
import type { Tone } from "@/app/dashboard/kit";

type Pair = [string, string];
/** A piece of the product drawn on the page: rows of a name, an amount and a state. */
export interface ScreenCopy { title: string; lang?: "bn"; rows: { name: string; amount?: string; note?: string; chip?: string; tone?: Tone }[] }
/** The sample bill anyone can walk through: the shop agrees, the SR reports,
 *  the owner confirms. Lists of four go by step, lists of three by person. */
export interface SampleCopy {
  title: string; sub: string; crumb: string; label: string; owed: string; view: string;
  who: { name: string; does: string; on: string }[];
  said: string[]; part: string[]; rest: string;
  promise: string; promiseBy: string; agreed: string; asked: string;
  cash: string; cashNote: string[]; cashChip: string[];
  acts: string[]; next: string[]; again: string; stamp: string;
}
export interface LandingCopy {
  nav: { how: string; features: string; plans: string; faq: string; signIn: string; start: string; short: string; other: string; otherHref: string };
  hero: { kicker: string; title: string; sub: string; start: string; have: string; note: string; talk: string };
  facts: { text: string; more: string; href: string }[];
  sampleWord: string;
  sample: SampleCopy;
  problems: { title: string; items: { said: string; answer: string; screen: ScreenCopy }[] };
  day: { title: string; sub: string; items: { when: string; who: string; text: string; points: string[]; screen: ScreenCopy }[] };
  receipt: { label: string; word: string; check: string };
  start: { title: string; items: Pair[] };
  plans: { title: string; sub: string; month: string; ask: string; shops: string; fits: string; items: { name: string; points: string[] }[]; trialFits: string; planFits: string; tooMany: string; note: string };
  trust: { title: string; items: Pair[] };
  faq: { title: string; items: Pair[] };
  close: { title: string; sub: string };
  foot: { groups: string[]; try: string; questions: string; help: string; receipt: string; privacy: string; terms: string; limit: string };
}

const en: LandingCopy = {
  nav: { how: "How it works", features: "Features", plans: "Plans", faq: "Questions", signIn: "Sign in", start: "Create your workspace", short: "Start free", other: "বাংলা", otherHref: "/?lang=bn" },
  hero: {
    kicker: "For distributors in Bangladesh who sell on credit",
    title: "Know who owes you, and what has really been paid.",
    sub: "Every bill, every promise and every taka your SRs collect, in one place. Check the bill, agree a date, and track each payment.",
    start: "Create your workspace", have: "Already using DueMate?",
    note: "Free for 30 days, no card. Retailers use their controls free, on a private link.", talk: "Talk to us",
  },
  facts: [
    { text: "4 roles, 1 record", more: "Office, SR, shop and owner", href: "#how" },
    { text: "No app for the shop", more: "A private link, Bangla or English", href: "#questions" },
    { text: "30 days free, no card", more: "Up to 20 shops", href: "#plans" },
    { text: "Receipts anyone can check", more: "Type the code, no sign-in", href: "/receipts/verify" },
  ],
  sampleWord: "Sample data",
  sample: {
    title: "A promise is not a payment.", sub: "Try it: the balance moves only when the owner confirms the cash.",
    crumb: "New Market Store · INV-218", label: "One bill, seen by three people", owed: "Still owed", view: "Whose screen",
    who: [
      { name: "Shop", does: "agrees", on: "The shop’s phone, on a private link" },
      { name: "SR", does: "reports", on: "The SR’s phone, on the route" },
      { name: "Owner", does: "confirms", on: "The owner’s screen, in the evening" },
    ],
    said: ["The SR asked for ৳10,000 by Friday.", "The shop agreed. The balance has not moved.", "Cash is written down. The balance has not moved.", "The owner has the cash. Now the balance goes down."],
    part: ["৳10,000 asked for", "৳10,000 agreed for Friday", "৳10,000 reported, not checked", "৳10,000 received"], rest: "৳5,000 left",
    promise: "Promise · ৳10,000", promiseBy: "By Friday", asked: "Waiting for the shop", agreed: "Agreed",
    cash: "Cash", cashNote: ["Nothing given yet", "Nothing given yet", "৳10,000, written down by the SR", "৳10,000, a receipt is made"], cashChip: ["None", "None", "Not confirmed", "Received"],
    acts: ["Yes, ৳10,000 by Friday", "Write down ৳10,000 cash", "Yes, I have the ৳10,000"],
    next: ["Open the shop’s phone", "Next: the SR collects", "Next: the owner checks"], again: "Start again", stamp: "Verified",
  },
  problems: { title: "Fewer arguments about money", items: [
    { said: "“I already gave it to your SR.”", answer: "The shop sees the cash your SR reported, on its own phone, before you confirm it. A difference shows up the same day.",
      screen: { title: "What the shop sees", rows: [{ name: "Cash you gave", amount: "৳10,000", note: "Written down by the SR today", chip: "Not confirmed", tone: "warn" }, { name: "You still owe", amount: "৳15,000", note: "Goes down when the owner confirms" }] } },
    { said: "“He said he will pay on Friday.”", answer: "The retailer confirms the amount and the date. You see who promised what, and which dates have passed.",
      screen: { title: "Promises to pay", rows: [{ name: "New Market Store", amount: "৳10,000", note: "For Friday", chip: "Agreed", tone: "info" }, { name: "Rahman Traders", amount: "৳8,000", note: "Was for Monday", chip: "Date passed", tone: "warn" }] } },
    { said: "“Which shop do I visit first?”", answer: "Each morning the list is ready: who is overdue, how much, and what happened last time.",
      screen: { title: "Who to contact", rows: [{ name: "Rahman Traders", amount: "৳12,500", note: "Missed Monday’s date", chip: "35 days late", tone: "warn" }, { name: "Bhai Bhai Store", amount: "৳8,200", note: "Not asked yet", chip: "7 days late", tone: "warn" }, { name: "New Market Store", amount: "৳15,000", note: "Agreed to pay on Friday", chip: "Wait", tone: "info" }] } },
  ] },
  day: { title: "A day with DueMate", sub: "Four people, one record. Choose a person.", items: [
    { when: "Morning", who: "Office", text: "Brings in the khata and knows whom to contact first.", points: ["Photograph a page, or upload Excel or CSV", "Late bills, promises due and cash waiting", "Credit notes, disputes and daily totals"],
      screen: { title: "Rows read from a khata photo", rows: [{ name: "Bhai Bhai Store", amount: "৳8,200", chip: "Ready", tone: "ok" }, { name: "Rahman Traders", amount: "৳12,500", chip: "Ready", tone: "ok" }, { name: "Mayer Doa Store", amount: "৳3,?50", note: "Not clear in the photo", chip: "Check this row", tone: "warn" }] } },
    { when: "On the route", who: "SR", text: "Sees only their own shops, on a phone.", points: ["Record a visit or cash in a few taps", "The shop gets the same entry on its own link", "No end-of-day memory work"],
      screen: { title: "Today’s route", rows: [{ name: "New Market Store", amount: "৳15,000", note: "Cash ৳10,000 written down", chip: "Not confirmed", tone: "warn" }, { name: "Bhai Bhai Store", amount: "৳8,200", note: "Visited, will pay Sunday", chip: "Agreed", tone: "info" }, { name: "Mayer Doa Store", amount: "৳3,750", note: "Next stop" }] } },
    { when: "At the shop", who: "Retailer", text: "Opens a private link in Bangla or English. No app, no account.", points: ["Confirm, dispute or choose a date", "See the cash the SR wrote down", "Verified receipts for every payment"],
      screen: { title: "আপনার বাকি", lang: "bn", rows: [{ name: "INV-218", amount: "৳15,000", note: "7 দিন পার হয়েছে" }, { name: "নগদ দিয়েছেন", amount: "৳10,000", note: "এসআর আজ লিখেছেন", chip: "মালিকের যাচাই বাকি", tone: "warn" }] } },
    { when: "Evening", who: "Owner", text: "Counts the cash and confirms it. Only then does the balance go down.", points: ["See what is owed, late, disputed and truly received", "Check the day’s totals and download the records", "Print a statement for any shop"],
      screen: { title: "Cash today", rows: [{ name: "New Market Store", amount: "৳10,000", note: "You counted it at 7:10 pm", chip: "Received", tone: "ok" }, { name: "Rahman Traders", amount: "৳4,500", note: "Written down by the SR", chip: "Waiting for you", tone: "warn" }] } },
  ] },
  receipt: { label: "Sample · commitment receipt", word: "Receipt", check: "Check this receipt — anyone can verify it" },
  start: { title: "Start in four steps", items: [
    ["Create your workspace", "Business name, your name, mobile number, password."],
    ["Bring in your dues", "Upload a sheet or photograph a page. You check every row before it is saved."],
    ["Invite your team", "Send each person a link. They see only what their job needs."],
    ["Send the first bill link", "The shop checks its bill. You see the answer at once."],
  ] },
  plans: { title: "Simple plans, by number of shops", sub: "Every plan has every feature.", month: "a month",
    ask: "How many shops buy on credit from you?", shops: "shops", fits: "Fits you",
    items: [
      { name: "Free trial", points: ["30 days, no card", "Up to 20 shops", "Up to 100 invoices"] },
      { name: "Solo", points: ["Up to 75 shops", "2 team members"] },
      { name: "Route", points: ["Up to 250 shops", "6 team members"] },
      { name: "Branch", points: ["Up to 750 shops", "15 team members"] },
    ],
    trialFits: "The free trial covers all your shops for 30 days.",
    planFits: "{plan} fits: {price} a month, about {each} a shop. The free trial covers your first 20.",
    tooMany: "More than 750 shops is above our plans. Talk to us before you start.",
    note: "These are planned prices. Nobody is charged today. A paid plan starts only after you agree to it in writing." },
  trust: { title: "Records both sides can trust", items: [
    ["Your data stays yours", "Each business sees only its own records. You can download them at any time."],
    ["Nothing is quietly changed", "Payments and decisions are never edited away. A correction is added, with a name and a reason."],
    ["Only the owner confirms cash", "An SR or staff member can report money. It counts after you say it arrived."],
    ["The retailer can say stop", "A shop can turn off contact. DueMate then blocks calls, visits and links from your team."],
  ] },
  faq: { title: "Questions owners ask", items: [
    ["Do my retailers need an app?", "No. They open a private link in the phone’s browser, in Bangla or English. It is free for them."],
    ["Can I bring my old dues?", "Yes. Upload Excel or CSV, or photograph a khata page. You see and correct every row before anything is saved. Photos are read less exactly than a sheet, so check the marked rows."],
    ["Can I use it with bKash?", "Yes. Retailers pay you by bKash as they do today. Staff note the transaction number and record the amount; it counts after you check your bKash statement and confirm. For now it is totalled together with cash. Payment links inside DueMate need your own bKash merchant account, connected after approval."],
    ["Will DueMate call my retailers?", "No. Your staff press Call and their own phone dials. The Bangla AI conversation is practice-only, for training staff. Automatic calls are not switched on for any business."],
    ["What happens after 30 days?", "Your records stay and you can still read and export them. Contact us to be approved and continue."],
    ["What if someone forgets the password?", "The owner makes a new-password link for a team member. DueMate support does it for an owner, after checking who is asking."],
    ["Do I get an SMS code?", "No. Your mobile number is your sign-in name. We confirm the number with you before approval."],
    ["What if my sheet is over the trial limit?", "The import is refused whole, so nothing is half-saved. Upload fewer shops, or ask us to approve you."],
  ] },
  close: { title: "Start with the khata you already keep.", sub: "Nothing is shared with a retailer until you send it." },
  foot: { groups: ["Product", "Help", "Check", "Account"], try: "Try the sample bill", questions: "Questions", help: "Help", receipt: "Check a receipt", privacy: "Privacy", terms: "Terms", limit: "DueMate keeps records. It does not hold or move your money." },
};

const bn: LandingCopy = {
  nav: { how: "কীভাবে চলে", features: "সুবিধা", plans: "প্ল্যান", faq: "প্রশ্ন", signIn: "সাইন ইন", start: "ওয়ার্কস্পেস খুলুন", short: "ফ্রি শুরু", other: "English", otherHref: "/?lang=en" },
  hero: {
    kicker: "বাংলাদেশের যে ডিস্ট্রিবিউটররা বাকিতে মাল দেন, তাঁদের জন্য",
    title: "কার কাছে কত বাকি, আর আসলে কত টাকা এসেছে, সব জানুন।",
    sub: "প্রতিটি বিল, প্রতিটি কথা দেওয়া তারিখ আর এসআরের তোলা প্রতিটি টাকা এক জায়গায়। বিল মিলিয়ে নিন, তারিখ ঠিক করুন, টাকার হিসাব রাখুন।",
    start: "ওয়ার্কস্পেস খুলুন", have: "আগে থেকেই ব্যবহার করছেন?",
    note: "30 দিন ফ্রি, কার্ড লাগবে না। দোকানদার নিজের লিংকে ফ্রি ব্যবহার করেন।", talk: "কথা বলুন",
  },
  facts: [
    { text: "4 জন মানুষ, 1টি হিসাব", more: "অফিস, এসআর, দোকানদার, মালিক", href: "#how" },
    { text: "দোকানদারের অ্যাপ লাগে না", more: "নিজের লিংক, বাংলা বা ইংরেজি", href: "#questions" },
    { text: "30 দিন ফ্রি, কার্ড ছাড়া", more: "20টি দোকান পর্যন্ত", href: "#plans" },
    { text: "রসিদ যে কেউ যাচাই করতে পারেন", more: "কোড লিখুন, সাইন ইন লাগে না", href: "/receipts/verify" },
  ],
  sampleWord: "নমুনা তথ্য",
  sample: {
    title: "কথা দেওয়া মানে টাকা পাওয়া নয়।", sub: "চেপে দেখুন: মালিক নগদ নিশ্চিত করলে তবেই বাকি কমে।",
    crumb: "নিউ মার্কেট স্টোর · INV-218", label: "একটি বিল, তিনজনের চোখে", owed: "এখনও বাকি", view: "কার স্ক্রিন",
    who: [
      { name: "দোকানদার", does: "রাজি হন", on: "দোকানদারের ফোন, নিজের লিংকে" },
      { name: "এসআর", does: "লেখেন", on: "এসআরের ফোন, রুটে" },
      { name: "মালিক", does: "নিশ্চিত করেন", on: "মালিকের স্ক্রিন, সন্ধ্যায়" },
    ],
    said: ["এসআর শুক্রবারের মধ্যে ৳10,000 চেয়েছেন।", "দোকানদার রাজি। বাকি কমেনি।", "নগদ লেখা হয়েছে। বাকি কমেনি।", "মালিক নগদ পেয়েছেন। এবার বাকি কমল।"],
    part: ["৳10,000 চাওয়া হয়েছে", "৳10,000 শুক্রবার দেবেন", "৳10,000 জানানো, যাচাই হয়নি", "৳10,000 পাওয়া গেছে"], rest: "আরও ৳5,000",
    promise: "কথা দেওয়া · ৳10,000", promiseBy: "শুক্রবারের মধ্যে", asked: "দোকানদারের উত্তর বাকি", agreed: "রাজি",
    cash: "নগদ", cashNote: ["এখনও দেননি", "এখনও দেননি", "৳10,000, এসআর লিখেছেন", "৳10,000, রসিদ তৈরি হয়েছে"], cashChip: ["নেই", "নেই", "যাচাই বাকি", "পাওয়া গেছে"],
    acts: ["হ্যাঁ, শুক্রবারের মধ্যে ৳10,000", "৳10,000 নগদ লিখুন", "হ্যাঁ, ৳10,000 পেয়েছি"],
    next: ["দোকানদারের ফোন দেখুন", "এরপর এসআর টাকা নেন", "এরপর মালিক মেলান"], again: "আবার শুরু করুন", stamp: "যাচাই হয়েছে",
  },
  problems: { title: "টাকা নিয়ে তর্ক কমান", items: [
    { said: "“টাকা তো আপনার এসআরকে দিয়ে দিয়েছি।”", answer: "এসআর কত টাকা লিখেছেন, আপনি নিশ্চিত করার আগেই দোকানদার নিজের ফোনে তা দেখেন। গরমিল থাকলে সেদিনই ধরা পড়ে।",
      screen: { title: "দোকানদার যা দেখেন", rows: [{ name: "নগদ দিয়েছেন", amount: "৳10,000", note: "এসআর আজ লিখেছেন", chip: "যাচাই বাকি", tone: "warn" }, { name: "এখনও বাকি", amount: "৳15,000", note: "মালিক নিশ্চিত করলে কমবে" }] } },
    { said: "“বলেছে শুক্রবার দেবে।”", answer: "দোকানদার নিজে টাকার অঙ্ক আর তারিখ নিশ্চিত করেন। কে কী কথা দিয়েছেন, কোন তারিখ পার হয়েছে, সব দেখা যায়।",
      screen: { title: "কথা দেওয়া টাকা", rows: [{ name: "নিউ মার্কেট স্টোর", amount: "৳10,000", note: "শুক্রবার দেবেন", chip: "রাজি", tone: "info" }, { name: "রহমান ট্রেডার্স", amount: "৳8,000", note: "সোমবার দেওয়ার কথা ছিল", chip: "তারিখ পার", tone: "warn" }] } },
    { said: "“আজ আগে কোন দোকানে যাব?”", answer: "সকালেই তালিকা তৈরি: কার বাকি পার হয়েছে, কত টাকা, আর গতবার কী কথা হয়েছিল।",
      screen: { title: "আজ কাকে ধরবেন", rows: [{ name: "রহমান ট্রেডার্স", amount: "৳12,500", note: "সোমবারের কথা রাখেননি", chip: "35 দিন পার", tone: "warn" }, { name: "ভাই ভাই স্টোর", amount: "৳8,200", note: "এখনও বলা হয়নি", chip: "7 দিন পার", tone: "warn" }, { name: "নিউ মার্কেট স্টোর", amount: "৳15,000", note: "শুক্রবার দিতে রাজি", chip: "অপেক্ষা করুন", tone: "info" }] } },
  ] },
  day: { title: "DueMate-এ একটি দিন", sub: "চারজন মানুষ, একটাই হিসাব। একজনকে বেছে নিন।", items: [
    { when: "সকাল", who: "অফিস", text: "খাতার হিসাব আনেন, আগে কাকে ধরতে হবে বোঝেন।", points: ["পাতার ছবি, এক্সেল বা CSV", "পার হওয়া বিল, আজকের কথা, যাচাই বাকি নগদ", "ক্রেডিট নোট, আপত্তি আর দিনের মোট"],
      screen: { title: "খাতার ছবি থেকে পড়া সারি", rows: [{ name: "ভাই ভাই স্টোর", amount: "৳8,200", chip: "ঠিক আছে", tone: "ok" }, { name: "রহমান ট্রেডার্স", amount: "৳12,500", chip: "ঠিক আছে", tone: "ok" }, { name: "মায়ের দোয়া স্টোর", amount: "৳3,?50", note: "ছবিতে স্পষ্ট নয়", chip: "মিলিয়ে নিন", tone: "warn" }] } },
    { when: "রুটে", who: "এসআর", text: "ফোনে শুধু নিজের দোকানগুলো দেখেন।", points: ["কয়েক চাপে ভিজিট বা নগদ লেখা", "একই লেখা দোকানদারও নিজের লিংকে দেখেন", "দিন শেষে মনে করে লেখার ঝামেলা নেই"],
      screen: { title: "আজকের রুট", rows: [{ name: "নিউ মার্কেট স্টোর", amount: "৳15,000", note: "নগদ ৳10,000 লেখা হয়েছে", chip: "যাচাই বাকি", tone: "warn" }, { name: "ভাই ভাই স্টোর", amount: "৳8,200", note: "দেখা হয়েছে, রবিবার দেবেন", chip: "রাজি", tone: "info" }, { name: "মায়ের দোয়া স্টোর", amount: "৳3,750", note: "এরপর এখানে" }] } },
    { when: "দোকানে", who: "দোকানদার", text: "বাংলা বা ইংরেজিতে নিজের লিংক খোলেন। অ্যাপ বা অ্যাকাউন্ট লাগে না।", points: ["নিশ্চিত করুন, আপত্তি জানান বা তারিখ দিন", "এসআর কত নগদ লিখেছেন তা দেখুন", "প্রতিটি টাকার যাচাই করা রসিদ"],
      screen: { title: "আপনার বাকি", lang: "bn", rows: [{ name: "INV-218", amount: "৳15,000", note: "7 দিন পার হয়েছে" }, { name: "নগদ দিয়েছেন", amount: "৳10,000", note: "এসআর আজ লিখেছেন", chip: "মালিকের যাচাই বাকি", tone: "warn" }] } },
    { when: "সন্ধ্যা", who: "মালিক", text: "নগদ গুনে নিশ্চিত করেন। তখনই বাকি কমে।", points: ["কত বাকি, কত পার, কত আপত্তি, কত সত্যি এসেছে", "দিনের মোট মিলিয়ে রেকর্ড নামান", "যেকোনো দোকানের হিসাব ছাপিয়ে দিন"],
      screen: { title: "আজকের নগদ", rows: [{ name: "নিউ মার্কেট স্টোর", amount: "৳10,000", note: "সন্ধ্যা 7:10-এ গুনেছেন", chip: "পাওয়া গেছে", tone: "ok" }, { name: "রহমান ট্রেডার্স", amount: "৳4,500", note: "এসআর লিখেছেন", chip: "আপনার যাচাই বাকি", tone: "warn" }] } },
  ] },
  receipt: { label: "নমুনা · কথা দেওয়ার রসিদ", word: "রসিদ", check: "রসিদটি যাচাই করুন — যে কেউ পারেন" },
  start: { title: "চার ধাপে শুরু", items: [
    ["ওয়ার্কস্পেস খুলুন", "ব্যবসার নাম, আপনার নাম, মোবাইল নম্বর, পাসওয়ার্ড।"],
    ["বাকির হিসাব আনুন", "শিট আপলোড করুন বা পাতার ছবি তুলুন। সেভ হওয়ার আগে প্রতিটি সারি আপনি দেখে নেবেন।"],
    ["কর্মীদের ডাকুন", "প্রত্যেককে একটি লিংক পাঠান। যাঁর কাজে যতটুকু লাগে, তিনি ততটুকুই দেখেন।"],
    ["প্রথম বিলের লিংক পাঠান", "দোকানদার বিল মিলিয়ে দেখেন। উত্তর সঙ্গে সঙ্গে পান।"],
  ] },
  plans: { title: "দোকানের সংখ্যা অনুযায়ী সহজ প্ল্যান", sub: "সব প্ল্যানে সব সুবিধা।", month: "মাসে",
    ask: "কয়টি দোকান আপনার কাছ থেকে বাকিতে নেয়?", shops: "দোকান", fits: "আপনার জন্য",
    items: [
      { name: "ফ্রি ট্রায়াল", points: ["30 দিন, কার্ড লাগবে না", "20টি দোকান পর্যন্ত", "100টি বিল পর্যন্ত"] },
      { name: "সোলো", points: ["75টি দোকান পর্যন্ত", "2 জন কর্মী"] },
      { name: "রুট", points: ["250টি দোকান পর্যন্ত", "6 জন কর্মী"] },
      { name: "ব্রাঞ্চ", points: ["750টি দোকান পর্যন্ত", "15 জন কর্মী"] },
    ],
    trialFits: "ফ্রি ট্রায়ালে 30 দিন আপনার সব দোকানই চলবে।",
    planFits: "{plan} প্ল্যান মানাবে: মাসে {price}, দোকান প্রতি প্রায় {each}। প্রথম 20টি দোকান ফ্রি ট্রায়ালে চলবে।",
    tooMany: "750টির বেশি দোকান আমাদের প্ল্যানের বাইরে। শুরু করার আগে কথা বলুন।",
    note: "এগুলো পরিকল্পিত দাম। এখন কারও কাছ থেকে টাকা নেওয়া হয় না। আপনি লিখিতভাবে রাজি হলে তবেই পেইড প্ল্যান শুরু হবে।" },
  trust: { title: "দুই পক্ষই ভরসা করতে পারে", items: [
    ["আপনার তথ্য আপনারই", "প্রতিটি ব্যবসা শুধু নিজের হিসাব দেখে। যখন ইচ্ছা নামিয়ে নিতে পারেন।"],
    ["চুপচাপ কিছু বদলানো যায় না", "টাকা বা সিদ্ধান্ত মুছে ফেলা যায় না। ভুল ঠিক করলে নাম আর কারণসহ নতুন করে লেখা হয়।"],
    ["নগদ নিশ্চিত করেন শুধু মালিক", "এসআর বা কর্মী টাকার কথা জানাতে পারেন। আপনি পেয়েছি বললে তবেই গোনা হয়।"],
    ["দোকানদার থামতে বলতে পারেন", "দোকানদার যোগাযোগ বন্ধ করতে পারেন। তখন আপনার দলের কল, ভিজিট আর লিংক DueMate আটকে দেয়।"],
  ] },
  faq: { title: "মালিকদের প্রশ্ন", items: [
    ["দোকানদারের কি অ্যাপ লাগবে?", "না। ফোনের ব্রাউজারেই নিজের লিংক খোলে, বাংলা বা ইংরেজিতে। তাঁদের জন্য ফ্রি।"],
    ["পুরনো বাকি আনা যাবে?", "হ্যাঁ। এক্সেল বা CSV আপলোড করুন, বা খাতার পাতার ছবি তুলুন। সেভ হওয়ার আগে প্রতিটি সারি দেখে ঠিক করতে পারবেন। ছবির লেখা শিটের মতো নিখুঁত পড়া যায় না, তাই চিহ্ন দেওয়া সারিগুলো মিলিয়ে নিন।"],
    ["বিকাশে চলবে?", "হ্যাঁ। দোকানদার এখনকার মতোই আপনাকে বিকাশ করেন। কর্মী ট্রানজেকশন নম্বর আর টাকা লেখেন; আপনি বিকাশ স্টেটমেন্ট মিলিয়ে নিশ্চিত করলে গোনা হয়। আপাতত এটি নগদের সঙ্গে একসাথে যোগ হয়। DueMate-এর ভেতরে পেমেন্ট লিংকের জন্য আপনার নিজের বিকাশ মার্চেন্ট অ্যাকাউন্ট লাগবে, অনুমোদনের পর যুক্ত হবে।"],
    ["DueMate কি আমার দোকানদারকে কল করবে?", "না। কর্মী কল চাপলে তাঁর নিজের ফোন থেকেই কল যায়। বাংলা AI কথোপকথন শুধু কর্মীদের অনুশীলনের জন্য। কোনো ব্যবসার জন্যই স্বয়ংক্রিয় কল চালু নেই।"],
    ["30 দিন পরে কী হবে?", "আপনার হিসাব থেকে যাবে, দেখতে ও নামাতে পারবেন। চালিয়ে যেতে অনুমোদনের জন্য আমাদের সঙ্গে যোগাযোগ করুন।"],
    ["কেউ পাসওয়ার্ড ভুলে গেলে?", "কর্মীর জন্য মালিক নতুন পাসওয়ার্ডের লিংক তৈরি করেন। মালিক ভুলে গেলে, কে চাইছেন যাচাই করে DueMate সাপোর্ট লিংক দেয়।"],
    ["SMS কোড আসবে?", "না। আপনার মোবাইল নম্বরই সাইন ইন নাম। অনুমোদনের আগে আমরা নম্বরটি আপনার সঙ্গে মিলিয়ে নিই।"],
    ["শিটে ট্রায়ালের সীমার বেশি দোকান থাকলে?", "পুরোটাই ফেরত যায়, অর্ধেক সেভ হয় না। কম দোকান দিন, অথবা অনুমোদন চেয়ে নিন।"],
  ] },
  close: { title: "যে খাতা এখন রাখেন, সেটা দিয়েই শুরু করুন।", sub: "আপনি না পাঠালে দোকানদার কিছুই দেখেন না।" },
  foot: { groups: ["DueMate", "সাহায্য", "যাচাই", "অ্যাকাউন্ট"], try: "নমুনা বিল দেখুন", questions: "প্রশ্ন", help: "সাহায্য", receipt: "রসিদ যাচাই", privacy: "গোপনীয়তা", terms: "শর্ত", limit: "DueMate হিসাব রাখে। আপনার টাকা ধরে রাখে না, পাঠায়ও না।" },
};

export const LANDING: Record<"en" | "bn", LandingCopy> = { en, bn };
