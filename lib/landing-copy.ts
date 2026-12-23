// The home page's words, in English and Bangla, side by side so a change to
// one is not forgotten in the other. Every line must be true of the product
// today; nothing here is a customer quote or a measured result.
import type { Tone } from "@/app/dashboard/kit";

type Pair = [string, string];
export interface LandingCopy {
  nav: { how: string; features: string; plans: string; faq: string; signIn: string; start: string; short: string; other: string; otherHref: string };
  hero: { kicker: string; title: string; sub: string; start: string; have: string; note: string; talk: string };
  preview: { crumb: string; sample: string; bill: string; owed: string; rows: { t: string; s: string; d: string; tone: Tone }[]; verify: string; link: string; options: string[] };
  problems: { title: string; items: Pair[] };
  day: { title: string; sub: string; items: { when: string; who: string; text: string }[] };
  steps: { title: string; sub: string; owed: string; sample: string; items: { title: string; chip: string; tone: Tone; lead: string; text: string; owed: string }[] };
  receipt: { label: string; word: string; check: string };
  roles: { title: string; items: { who: string; points: string[] }[] };
  pieces: { waiting: string; confirm: string; rows: [string, string, string?][]; shop: string; cash: string; visit: string; receipt: string; left: string; stamp: string };
  start: { title: string; items: Pair[] };
  plans: { title: string; sub: string; month: string; trial: { name: string; price: string; points: string[] }; items: { name: string; price: string; points: string[] }[]; note: string };
  trust: { title: string; items: Pair[] };
  faq: { title: string; items: Pair[] };
  know: { title: string; items: Pair[] };
  close: { title: string; sub: string };
  foot: { help: string; privacy: string; terms: string };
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
  preview: {
    crumb: "New Market Store", sample: "Sample data", bill: "INV-218 · 7 days overdue", owed: "still owed",
    rows: [
      { t: "Promise · ৳10,000", s: "Confirmed", d: "By the retailer, on their own link", tone: "info" },
      { t: "Cash · ৳10,000", s: "Reported", d: "Waiting for the owner to verify", tone: "warn" },
    ],
    verify: "Verify ৳10,000 cash", link: "What the retailer sees",
    options: ["The amount is right — confirm it", "Something is wrong — report it", "Say when I can pay, or ask for help"],
  },
  problems: { title: "Fewer arguments about money", items: [
    ["“I already gave it to your SR.”", "The shop sees the cash your SR reported, on its own phone, before you confirm it. A difference shows up the same day."],
    ["“He said he will pay on Friday.”", "The retailer confirms the amount and the date. You see who promised what, and which dates have passed."],
    ["“Which shop do I visit first?”", "Each morning the list is ready: who is overdue, how much, and what happened last time."],
  ] },
  day: { title: "A day with DueMate", sub: "Four people, one record.", items: [
    { when: "Morning", who: "Office", text: "Opens Today: overdue bills, promises due and cash waiting. Knows whom to contact first." },
    { when: "On the route", who: "SR", text: "Sees only their own shops on the phone. Records the visit and the cash received." },
    { when: "At the shop", who: "Retailer", text: "Opens a private link in Bangla. Checks the bill and the cash, or reports a problem. No app, no account." },
    { when: "Evening", who: "Owner", text: "Counts the cash, confirms it, and the balance goes down. Checks the day’s totals and downloads the records." },
  ] },
  steps: { title: "A promise is not a payment.", sub: "Follow one ৳15,000 bill. The balance does not move until the money is verified.", owed: "Still owed", sample: "Sample figures.", items: [
    { title: "Promise", chip: "Proposed", tone: "muted", lead: "৳10,000 by Friday", text: "Checked against the retailer’s weekly limit. Over the limit, it is refused.", owed: "৳15,000" },
    { title: "Confirm", chip: "Agreed", tone: "info", lead: "The retailer says yes", text: "On their private link, or in person with staff recording the answer.", owed: "৳15,000" },
    { title: "Report", chip: "Not verified", tone: "warn", lead: "The SR records ৳10,000 cash", text: "The shop sees the same entry. It waits until the owner confirms it.", owed: "৳15,000" },
    { title: "Verify", chip: "Verified", tone: "ok", lead: "The owner confirms it arrived", text: "It is matched to the bill and a receipt is made. Now the balance goes down.", owed: "৳5,000" },
  ] },
  receipt: { label: "Sample · commitment receipt", word: "Receipt", check: "Check this receipt — anyone can verify it" },
  roles: { title: "Made for everyone who touches the money", items: [
    { who: "Owner", points: ["See what is owed, overdue, disputed and truly received", "Confirm cash before it counts", "Print a statement for any shop"] },
    { who: "Office and accounts", points: ["Bring in your khata: photograph a page, or upload Excel or CSV", "Credit notes, disputes and overdue ageing", "Check the day’s totals and export the records"] },
    { who: "SR", points: ["Only their own route, made for a phone", "Record a visit or cash in a few taps", "No more end-of-day memory work"] },
    { who: "Retailer", points: ["Bangla or English, on any phone", "Confirm, dispute or choose a date", "Verified receipts for every payment"] },
  ] },
  pieces: { waiting: "Cash waiting for you", confirm: "It arrived", rows: [["Bhai Bhai Store", "৳8,200"], ["Rahman Traders", "৳12,500"], ["Mayer Doa Store", "৳3,?50", "Not clear in the photo. Check this row."]], shop: "New Market Store", cash: "Cash received", visit: "Record visit", receipt: "Receipt · New Market Store", left: "৳5,000 still owed", stamp: "Verified" },
  start: { title: "Start in four steps", items: [
    ["Create your workspace", "Business name, your name, mobile number, password."],
    ["Bring in your dues", "Upload a sheet or photograph a page. You check every row before it is saved."],
    ["Invite your team", "Send each person a link. They see only what their job needs."],
    ["Send the first bill link", "The shop checks its bill. You see the answer at once."],
  ] },
  plans: { title: "Simple plans, by number of shops", sub: "Every plan has every feature.", month: "a month",
    trial: { name: "Free trial", price: "৳0", points: ["30 days, no card", "Up to 20 shops", "Up to 100 invoices"] },
    items: [
      { name: "Solo", price: "৳750", points: ["Up to 75 shops", "2 team members"] },
      { name: "Route", price: "৳1,500", points: ["Up to 250 shops", "6 team members"] },
      { name: "Branch", price: "৳3,500", points: ["Up to 750 shops", "15 team members"] },
    ],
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
  ] },
  know: { title: "Good to know", items: [
    ["Your mobile number", "It is your sign-in name. There is no SMS code; we confirm the number with you before approval."],
    ["Trial limits are firm", "An import over the limit is refused whole, so nothing is half-saved."],
    ["The weekly limit is private", "A retailer’s weekly limit is shown to the workspace owner only, never to other staff."],
  ] },
  close: { title: "Start with the khata you already keep.", sub: "Nothing is shared with a retailer until you send it." },
  foot: { help: "Help", privacy: "Privacy", terms: "Terms" },
};

const bn: LandingCopy = {
  nav: { how: "কীভাবে চলে", features: "সুবিধা", plans: "প্ল্যান", faq: "প্রশ্ন", signIn: "সাইন ইন", start: "ওয়ার্কস্পেস খুলুন", short: "ফ্রি শুরু", other: "English", otherHref: "/?lang=en" },
  hero: {
    kicker: "বাংলাদেশের যে ডিস্ট্রিবিউটররা বাকিতে মাল দেন, তাঁদের জন্য",
    title: "কার কাছে কত বাকি, আর আসলে কত টাকা এসেছে, সব জানুন।",
    sub: "প্রতিটি বিল, প্রতিটি কথা দেওয়া তারিখ আর এসআরের তোলা প্রতিটি টাকা এক জায়গায়। বিল মিলিয়ে নিন, তারিখ ঠিক করুন, টাকার হিসাব রাখুন।",
    start: "ওয়ার্কস্পেস খুলুন", have: "আগে থেকেই ব্যবহার করছেন?",
    note: "৩০ দিন ফ্রি, কার্ড লাগবে না। দোকানদার নিজের লিংকে ফ্রি ব্যবহার করেন।", talk: "কথা বলুন",
  },
  preview: {
    crumb: "নিউ মার্কেট স্টোর", sample: "নমুনা তথ্য", bill: "INV-218 · ৭ দিন পার হয়েছে", owed: "এখনও বাকি",
    rows: [
      { t: "কথা দিয়েছেন · ৳10,000", s: "নিশ্চিত", d: "দোকানদার নিজের লিংকে জানিয়েছেন", tone: "info" },
      { t: "নগদ · ৳10,000", s: "জানানো হয়েছে", d: "মালিকের যাচাই বাকি", tone: "warn" },
    ],
    verify: "৳10,000 নগদ যাচাই করুন", link: "দোকানদার যা দেখেন",
    options: ["হিসাব ঠিক আছে — নিশ্চিত করুন", "ভুল আছে — জানান", "কবে দিতে পারব, বা সাহায্য চাই"],
  },
  problems: { title: "টাকা নিয়ে তর্ক কমান", items: [
    ["“টাকা তো আপনার এসআরকে দিয়ে দিয়েছি।”", "এসআর কত টাকা লিখেছেন, আপনি নিশ্চিত করার আগেই দোকানদার নিজের ফোনে তা দেখেন। গরমিল থাকলে সেদিনই ধরা পড়ে।"],
    ["“বলেছে শুক্রবার দেবে।”", "দোকানদার নিজে টাকার অঙ্ক আর তারিখ নিশ্চিত করেন। কে কী কথা দিয়েছেন, কোন তারিখ পার হয়েছে, সব দেখা যায়।"],
    ["“আজ আগে কোন দোকানে যাব?”", "সকালেই তালিকা তৈরি: কার বাকি পার হয়েছে, কত টাকা, আর গতবার কী কথা হয়েছিল।"],
  ] },
  day: { title: "DueMate-এ একটি দিন", sub: "চারজন মানুষ, একটাই হিসাব।", items: [
    { when: "সকাল", who: "অফিস", text: "আজকের পাতা খোলেন: পার হওয়া বিল, আজকের কথা দেওয়া টাকা, যাচাই বাকি নগদ। আগে কাকে ধরতে হবে বোঝা যায়।" },
    { when: "রুটে", who: "এসআর", text: "ফোনে শুধু নিজের দোকানগুলো দেখেন। সেখানেই ভিজিট আর নগদ টাকা লেখেন।" },
    { when: "দোকানে", who: "দোকানদার", text: "বাংলায় নিজের লিংক খোলেন। বিল আর নগদ মিলিয়ে দেখেন, ভুল থাকলে জানান। অ্যাপ বা অ্যাকাউন্ট লাগে না।" },
    { when: "সন্ধ্যা", who: "মালিক", text: "নগদ গুনে নিশ্চিত করেন, তখনই বাকি কমে। দিনের মোট মিলিয়ে রেকর্ড নামিয়ে রাখেন।" },
  ] },
  steps: { title: "কথা দেওয়া মানে টাকা পাওয়া নয়।", sub: "৳15,000 টাকার একটি বিল দেখুন। টাকা যাচাই না হওয়া পর্যন্ত বাকি কমে না।", owed: "এখনও বাকি", sample: "নমুনা অঙ্ক।", items: [
    { title: "কথা", chip: "প্রস্তাব", tone: "muted", lead: "শুক্রবারের মধ্যে ৳10,000", text: "দোকানদারের সাপ্তাহিক সীমার সঙ্গে মেলানো হয়। সীমার বেশি হলে নেওয়া হয় না।", owed: "৳15,000" },
    { title: "নিশ্চিত", chip: "রাজি", tone: "info", lead: "দোকানদার হ্যাঁ বলেন", text: "নিজের লিংকে, অথবা সামনাসামনি বললে কর্মী লিখে রাখেন।", owed: "৳15,000" },
    { title: "জানানো", chip: "যাচাই হয়নি", tone: "warn", lead: "এসআর ৳10,000 নগদ লেখেন", text: "দোকানদারও একই লেখা দেখেন। মালিক নিশ্চিত না করা পর্যন্ত অপেক্ষায় থাকে।", owed: "৳15,000" },
    { title: "যাচাই", chip: "যাচাই হয়েছে", tone: "ok", lead: "মালিক বলেন টাকা এসেছে", text: "বিলের সঙ্গে মেলানো হয়, রসিদ তৈরি হয়। এবার বাকি কমে।", owed: "৳5,000" },
  ] },
  receipt: { label: "নমুনা · কথা দেওয়ার রসিদ", word: "রসিদ", check: "রসিদটি যাচাই করুন — যে কেউ পারেন" },
  roles: { title: "টাকার হিসাবে যাঁরা আছেন, সবার জন্য", items: [
    { who: "মালিক", points: ["কত বাকি, কত পার হয়েছে, কত আপত্তি, কত টাকা সত্যি এসেছে", "নগদ নিজে নিশ্চিত করলে তবেই গোনা হয়", "যেকোনো দোকানের হিসাব ছাপিয়ে দিন"] },
    { who: "অফিস ও হিসাব", points: ["পুরনো খাতা আনুন: পাতার ছবি, এক্সেল বা CSV", "ক্রেডিট নোট, আপত্তি আর পুরনো বাকির হিসাব", "দিন শেষে মোট মিলিয়ে রেকর্ড নামান"] },
    { who: "এসআর", points: ["শুধু নিজের রুট, ফোনের জন্য তৈরি", "কয়েক চাপে ভিজিট বা নগদ লেখা", "দিন শেষে মনে করে লেখার ঝামেলা নেই"] },
    { who: "দোকানদার", points: ["বাংলা বা ইংরেজি, যেকোনো ফোনে", "নিশ্চিত করুন, আপত্তি জানান বা তারিখ দিন", "প্রতিটি টাকার যাচাই করা রসিদ"] },
  ] },
  pieces: { waiting: "আপনার যাচাই বাকি", confirm: "টাকা পেয়েছি", rows: [["ভাই ভাই স্টোর", "৳8,200"], ["রহমান ট্রেডার্স", "৳12,500"], ["মায়ের দোয়া স্টোর", "৳3,?50", "ছবিতে স্পষ্ট নয়। সারিটি মিলিয়ে নিন।"]], shop: "নিউ মার্কেট স্টোর", cash: "নগদ পেয়েছি", visit: "ভিজিট লিখুন", receipt: "রসিদ · নিউ মার্কেট স্টোর", left: "৳5,000 এখনও বাকি", stamp: "যাচাই হয়েছে" },
  start: { title: "চার ধাপে শুরু", items: [
    ["ওয়ার্কস্পেস খুলুন", "ব্যবসার নাম, আপনার নাম, মোবাইল নম্বর, পাসওয়ার্ড।"],
    ["বাকির হিসাব আনুন", "শিট আপলোড করুন বা পাতার ছবি তুলুন। সেভ হওয়ার আগে প্রতিটি সারি আপনি দেখে নেবেন।"],
    ["কর্মীদের ডাকুন", "প্রত্যেককে একটি লিংক পাঠান। যাঁর কাজে যতটুকু লাগে, তিনি ততটুকুই দেখেন।"],
    ["প্রথম বিলের লিংক পাঠান", "দোকানদার বিল মিলিয়ে দেখেন। উত্তর সঙ্গে সঙ্গে পান।"],
  ] },
  plans: { title: "দোকানের সংখ্যা অনুযায়ী সহজ প্ল্যান", sub: "সব প্ল্যানে সব সুবিধা।", month: "মাসে",
    trial: { name: "ফ্রি ট্রায়াল", price: "৳0", points: ["৩০ দিন, কার্ড লাগবে না", "২০টি দোকান পর্যন্ত", "১০০টি বিল পর্যন্ত"] },
    items: [
      { name: "সোলো", price: "৳750", points: ["৭৫টি দোকান পর্যন্ত", "২ জন কর্মী"] },
      { name: "রুট", price: "৳1,500", points: ["২৫০টি দোকান পর্যন্ত", "৬ জন কর্মী"] },
      { name: "ব্রাঞ্চ", price: "৳3,500", points: ["৭৫০টি দোকান পর্যন্ত", "১৫ জন কর্মী"] },
    ],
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
    ["৩০ দিন পরে কী হবে?", "আপনার হিসাব থেকে যাবে, দেখতে ও নামাতে পারবেন। চালিয়ে যেতে অনুমোদনের জন্য আমাদের সঙ্গে যোগাযোগ করুন।"],
    ["কেউ পাসওয়ার্ড ভুলে গেলে?", "কর্মীর জন্য মালিক নতুন পাসওয়ার্ডের লিংক তৈরি করেন। মালিক ভুলে গেলে, কে চাইছেন যাচাই করে DueMate সাপোর্ট লিংক দেয়।"],
  ] },
  know: { title: "জেনে রাখুন", items: [
    ["আপনার মোবাইল নম্বর", "এটাই সাইন ইন নাম। কোনো SMS কোড নেই; অনুমোদনের আগে আমরা নম্বরটি আপনার সঙ্গে মিলিয়ে নিই।"],
    ["ট্রায়ালের সীমা পাকা", "সীমার বেশি আপলোড করলে পুরোটাই ফেরত যায়, অর্ধেক সেভ হয় না।"],
    ["সাপ্তাহিক সীমা গোপন", "দোকানদারের সাপ্তাহিক সীমা শুধু মালিক দেখেন, অন্য কোনো কর্মী নয়।"],
  ] },
  close: { title: "যে খাতা এখন রাখেন, সেটা দিয়েই শুরু করুন।", sub: "আপনি না পাঠালে দোকানদার কিছুই দেখেন না।" },
  foot: { help: "সাহায্য", privacy: "গোপনীয়তা", terms: "শর্ত" },
};

export const LANDING: Record<"en" | "bn", LandingCopy> = { en, bn };
