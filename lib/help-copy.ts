// The help page, English and Bangla. Each answer is the shortest set of
// steps that works, with the words that are on the screen.
export interface HelpSection { id: string; title: string; items: { q: string; steps: string[] }[] }
type Help = { title: string; other: string; otherHref: string; contact: string; contactText: string; noContact: string; sections: HelpSection[] };

const en: Help = {
  title: "What do you need to do?", other: "বাংলা", otherHref: "/help?lang=bn",
  contact: "Contact support", contactText: "Tell us your business name and what happened. Never send your password.", noContact: "Contact the person who set up DueMate for your business. Never send anyone your password.",
  sections: [
    { id: "start", title: "Owner: getting started", items: [
      { q: "Bring in what shops owe you", steps: ["Open Retailers, then Add or import.", "Download the template, fill it in, and choose the file. You can also photograph a khata page.", "Check each row. Fix the marked ones.", "Press Confirm. Nothing is saved before this."] },
      { q: "Add one shop or bill by hand", steps: ["Open Retailers, then Add or import.", "Enter the shop’s name and mobile number.", "Add the bill: number, amount and due date."] },
      { q: "Invite your team", steps: ["Open Settings, then Team.", "Enter the person’s mobile number and choose their role.", "Copy the invite link and send it to them. It works once, for 7 days."] },
      { q: "Send a shop its bills", steps: ["Open the shop from Retailers.", "Go to Contact. Press Make a one-time link and send on WhatsApp, or Copy link.", "Paste it into WhatsApp or SMS on your own phone and send it. It works once, for 24 hours."] },
    ] },
    { id: "money", title: "Owner: cash and payments", items: [
      { q: "Confirm cash your SR collected", steps: ["Open Money, then Payments.", "Count the cash. Compare it with the amount reported, and with what the shop says.", "If it matches, confirm it. The balance goes down and a receipt is made.", "If it does not, reject it with a reason and record the right amount."] },
      { q: "Record bKash you received", steps: ["Check the payment in your own bKash statement.", "Open Money, then Payments. Note the bKash transaction number on the bill.", "Record the amount the same way as cash, then confirm it. For now bKash is totalled together with cash."] },
      { q: "Give a shop its statement", steps: ["Open the shop from Retailers.", "Press Statement, choose English or Bangla, then Print or save as PDF."] },
      { q: "Check the day’s totals", steps: ["Open Money, then Daily totals & export.", "Choose the day and compare the total with the cash in your hand.", "Download the file and keep it."] },
    ] },
    { id: "team", title: "Staff and SR", items: [
      { q: "SR: record a visit", steps: ["Sign in on your phone. You see only your own shops.", "Open the shop and press Record visit.", "Choose what happened and save."] },
      { q: "SR: report cash", steps: ["Open the shop and press Cash received.", "Choose the bill and write the amount you were given.", "Press Report cash. The owner confirms it later."] },
      { q: "Who should I contact first?", steps: ["Open Follow-up. The most urgent bills are on top, each with the reason.", "Press the bill, call or visit, then save the result."] },
      { q: "The shop asked us to stop contacting them", steps: ["Record it at once. DueMate then blocks calls, visits and links.", "Only the shop can allow contact again."] },
    ] },
    { id: "retailer", title: "Shopkeepers", items: [
      { q: "Open your bills", steps: ["Tap the link your distributor sent. No app and no password.", "If it does not open, ask for a new link. Each one works once, for 24 hours."] },
      { q: "The amount is wrong", steps: ["Press the button that says there is a problem with the bill.", "Say what is wrong and, if you can, the right amount.", "Nobody may ask you to pay that bill until a person has decided."] },
      { q: "I cannot pay yet", steps: ["Choose the date and amount you can pay, or ask to talk to a person.", "A date is a promise, not a payment. You can see it on your page."] },
      { q: "Is DueMate asking me for money?", steps: ["No. You pay your distributor as you do now.", "Never give anyone your bKash PIN or a code. DueMate never asks for one."] },
    ] },
    { id: "password", title: "Passwords", items: [
      { q: "A team member forgot their password", steps: ["The owner opens Settings, then Team.", "Press Reset password next to the name and copy the link.", "Send it only to that person. It works once, for 24 hours."] },
      { q: "The owner forgot their password", steps: ["Contact support, at the end of this page. We call you back on your number to check it is you.", "You then get a link to choose a new password."] },
    ] },
  ],
};

const bn: Help = {
  title: "আপনি কী করতে চান?", other: "English", otherHref: "/help?lang=en",
  contact: "সাপোর্টে যোগাযোগ", contactText: "আপনার ব্যবসার নাম আর কী হয়েছে জানান। পাসওয়ার্ড কখনও পাঠাবেন না।", noContact: "যিনি আপনার ব্যবসায় DueMate চালু করে দিয়েছেন, তাঁর সঙ্গে যোগাযোগ করুন। কাউকে পাসওয়ার্ড পাঠাবেন না।",
  sections: [
    { id: "start", title: "মালিক: শুরু করা", items: [
      { q: "দোকানের বাকি তুলে আনা", steps: ["Retailers খুলে Add or import চাপুন।", "টেমপ্লেট নামিয়ে পূরণ করে ফাইলটি দিন। খাতার পাতার ছবিও তুলতে পারেন।", "প্রতিটি সারি দেখুন। চিহ্ন দেওয়া সারি ঠিক করুন।", "Confirm চাপুন। এর আগে কিছুই সেভ হয় না।"] },
      { q: "একটি দোকান বা বিল হাতে যোগ করা", steps: ["Retailers খুলে Add or import চাপুন।", "দোকানের নাম আর মোবাইল নম্বর লিখুন।", "বিলের নম্বর, টাকা আর শেষ তারিখ দিন।"] },
      { q: "কর্মীদের যোগ করা", steps: ["Settings খুলে Team চাপুন।", "মোবাইল নম্বর লিখুন, কাজ বেছে নিন।", "লিংকটি কপি করে তাঁকে পাঠান। একবারই চলে, ৭ দিন পর্যন্ত।"] },
      { q: "দোকানকে বিলের লিংক পাঠানো", steps: ["Retailers থেকে দোকানটি খুলুন।", "Contact অংশে Make a one-time link and send on WhatsApp অথবা Copy link চাপুন।", "নিজের ফোনে WhatsApp বা SMS-এ পেস্ট করে দোকানকে পাঠান। একবারই চলে, ২৪ ঘণ্টা পর্যন্ত।"] },
    ] },
    { id: "money", title: "মালিক: নগদ ও পেমেন্ট", items: [
      { q: "এসআরের তোলা নগদ নিশ্চিত করা", steps: ["Money খুলে Payments চাপুন।", "টাকা গুনুন। এসআর যা লিখেছেন আর দোকানদার যা বলছেন, মিলিয়ে দেখুন।", "মিললে নিশ্চিত করুন। বাকি কমবে, রসিদ তৈরি হবে।", "না মিললে কারণ লিখে বাতিল করুন, তারপর সঠিক টাকা লিখুন।"] },
      { q: "বিকাশে পাওয়া টাকা লেখা", steps: ["আগে নিজের বিকাশ স্টেটমেন্টে টাকাটা দেখে নিন।", "Money খুলে Payments থেকে বিলে বিকাশের ট্রানজেকশন নম্বর লিখে রাখুন।", "টাকার অঙ্ক নগদের মতো করেই লিখে নিশ্চিত করুন। আপাতত বিকাশ নগদের সঙ্গে একসাথে যোগ হয়।"] },
      { q: "দোকানকে হিসাবের কাগজ দেওয়া", steps: ["Retailers থেকে দোকানটি খুলুন।", "Statement চাপুন, বাংলা বা ইংরেজি বেছে নিন, তারপর ছাপান বা PDF রাখুন।"] },
      { q: "দিনের মোট মেলানো", steps: ["Money খুলে Daily totals & export চাপুন।", "তারিখ বেছে হাতের নগদের সঙ্গে মোট মিলিয়ে নিন।", "ফাইল নামিয়ে রেখে দিন।"] },
    ] },
    { id: "team", title: "কর্মী ও এসআর", items: [
      { q: "এসআর: ভিজিট লেখা", steps: ["ফোনে সাইন ইন করুন। শুধু নিজের দোকান দেখবেন।", "দোকান খুলে Record visit চাপুন।", "কী হলো বেছে নিয়ে সেভ করুন।"] },
      { q: "এসআর: নগদ জানানো", steps: ["দোকান খুলে Cash received চাপুন।", "বিল বেছে, যত টাকা পেয়েছেন লিখুন।", "Report cash চাপুন। পরে মালিক নিশ্চিত করবেন।"] },
      { q: "আগে কাকে ধরব?", steps: ["Follow-up খুলুন। সবচেয়ে জরুরি বিল উপরে থাকে, পাশে কারণ লেখা।", "বিলে চাপুন, কল বা ভিজিট করুন, ফল সেভ করুন।"] },
      { q: "দোকানদার যোগাযোগ করতে মানা করেছেন", steps: ["সঙ্গে সঙ্গে লিখে রাখুন। তখন কল, ভিজিট আর লিংক বন্ধ হয়ে যায়।", "আবার চালু করতে পারেন শুধু দোকানদার নিজে।"] },
    ] },
    { id: "retailer", title: "দোকানদার", items: [
      { q: "নিজের বিল দেখা", steps: ["ডিস্ট্রিবিউটরের পাঠানো লিংকে চাপুন। অ্যাপ বা পাসওয়ার্ড লাগে না।", "না খুললে নতুন লিংক চান। প্রতিটি লিংক একবারই চলে, ২৪ ঘণ্টা পর্যন্ত।"] },
      { q: "টাকার হিসাব ভুল", steps: ["বিলে সমস্যা আছে, এই বোতামে চাপুন।", "কী ভুল আর পারলে সঠিক টাকা কত, লিখুন।", "একজন মানুষ সিদ্ধান্ত দেওয়ার আগে ওই বিলের টাকা কেউ চাইতে পারবেন না।"] },
      { q: "এখন দিতে পারছি না", steps: ["কবে কত দিতে পারবেন জানান, অথবা একজনের সঙ্গে কথা বলতে চান।", "তারিখ দেওয়া মানে কথা দেওয়া, টাকা দেওয়া নয়। নিজের পাতায় দেখতে পাবেন।"] },
      { q: "DueMate কি আমার কাছে টাকা চাইছে?", steps: ["না। টাকা আগের মতোই ডিস্ট্রিবিউটরকে দেবেন।", "বিকাশ পিন বা কোড কাউকে দেবেন না। DueMate কখনও চায় না।"] },
    ] },
    { id: "password", title: "পাসওয়ার্ড", items: [
      { q: "কর্মী পাসওয়ার্ড ভুলে গেছেন", steps: ["মালিক Settings খুলে Team চাপবেন।", "নামের পাশে Reset password চেপে লিংক কপি করবেন।", "শুধু তাঁকেই পাঠান। একবারই চলে, ২৪ ঘণ্টা পর্যন্ত।"] },
      { q: "মালিক পাসওয়ার্ড ভুলে গেছেন", steps: ["নিচের সাপোর্টে যোগাযোগ করুন। আপনার নম্বরে কল করে আমরা নিশ্চিত হব।", "তারপর নতুন পাসওয়ার্ড দেওয়ার লিংক পাবেন।"] },
    ] },
  ],
};
export const HELP: Record<"en" | "bn", Help> = { en, bn };

/** The screen each answer is about, by section and position, where one address
 *  opens it. Shopkeepers come in by their own link, so they have none. */
export const HELP_SCREENS: Record<string, (string | null)[]> = {
  start: ["/dashboard/add-records", "/dashboard/add-records", "/dashboard/team", "/dashboard/retailers"],
  money: ["/dashboard/settlement", "/dashboard/settlement", "/dashboard/retailers", "/dashboard/close-out"],
  team: ["/sr", "/sr", "/dashboard/queue", null],
  password: ["/dashboard/team", null],
};
