// v0.22.0 — plain explanations for the retailer, Bangla first. What this
// page is, what each number means, and what the retailer's choices do.
// Static text only: no claims about features that do not exist.
const BN: [string, string][] = [
  ["এই লিংক কেন পেলাম?", "আপনার পরিবেশক এই লিংক দিয়েছেন যাতে আপনি নিজের চালান দেখতে ও উত্তর দিতে পারেন। লিংক ব্যবহার করা ঐচ্ছিক — না খুললেও আপনার হিসাবে কিছু বদলাবে না।"],
  ["মূল চালান কী?", "মাল দেওয়ার সময় চালানে লেখা মোট টাকা। এই সংখ্যা কখনো বদলায় না।"],
  ["যাচাইকৃত পরিশোধ কী?", "যে টাকা পরিবেশক নিশ্চিতভাবে পেয়েছেন। নগদ দিলে, পরিবেশক মিলিয়ে দেখার পরেই এখানে যোগ হয়।"],
  ["বাকি কীভাবে হিসাব হয়?", "মূল চালান থেকে যাচাইকৃত পরিশোধ আর অনুমোদিত ক্রেডিট নোট বাদ দিলে যা থাকে, সেটাই বাকি।"],
  ["মাল ফেরত বা নষ্ট হলে?", "পরিবেশক ক্রেডিট নোট তৈরি করেন। মালিক অনুমোদন করলে তবেই বাকি কমে; তার আগে “যাচাই হচ্ছে” দেখাবে।"],
  ["আপত্তি জানালে কী হয়?", "ঐ চালানের টাকা চাওয়া বন্ধ থাকে যতক্ষণ না পরিবেশকের একজন মানুষ বিষয়টি দেখেন।"],
  ["কবে দেব জানালে কি টাকা দেওয়া হয়ে যায়?", "না। কবে দেবেন জানানো একটি প্রতিশ্রুতি, পরিশোধ নয় — টাকা পৌঁছানো ও যাচাই হওয়া পর্যন্ত বাকি একই থাকে।"],
  ["মানুষের সাথে কথা বলতে চাই", "আপনার এসআর বা পরিবেশকের অফিসে সরাসরি যোগাযোগ করুন। এই পাতা ব্যবহার না করেও আগের মতো লেনদেন করা যাবে।"],
];
const EN: [string, string][] = [
  ["Why did I get this link?", "Your distributor sent it so you can see your own invoices and reply. Using it is optional — nothing changes in your account if you never open it."],
  ["What is the original invoice?", "The total written on the invoice when the goods were delivered. It never changes."],
  ["What are verified payments?", "Money the distributor has confirmed receiving. Cash is added here only after the distributor checks it."],
  ["How is the amount owed worked out?", "Original invoice minus verified payments minus approved credit notes."],
  ["Goods returned or damaged?", "The distributor prepares a credit note. The amount owed goes down only after it is approved; until then it shows as being checked."],
  ["What happens if I dispute?", "Collection on that invoice stops until a person at the distributor looks at it."],
  ["Is telling a payment date the same as paying?", "No. A date is a commitment, not a payment — the amount owed stays the same until the money arrives and is verified."],
  ["I want to talk to a person", "Contact your SR or the distributor's office directly. You can keep dealing with them as before without using this page."],
];

export default function RetailerExplainer({ bn, distributor }: { bn: boolean; distributor: string }) {
  const items = bn ? BN : EN;
  return (
    <details className="mt-4 rounded-2xl border border-[rgba(169,178,204,0.18)] bg-vault-panel px-4 py-3 text-sm">
      <summary className="min-h-11 cursor-pointer py-2 font-semibold">{bn ? "এই পাতা কীভাবে পড়বেন" : "How to read this page"}{distributor ? ` · ${distributor}` : ""}</summary>
      <dl className="mt-2 space-y-3">
        {items.map(([q, a]) => (
          <div key={q}><dt className="font-semibold">{q}</dt><dd className="mt-0.5 text-white/75">{a}</dd></div>
        ))}
      </dl>
    </details>
  );
}
