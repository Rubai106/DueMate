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

// v0.28.0: `intro` is the page's own opening text (what you can do here, and
// that nothing is shared with other shops), moved here from above the total.
export default function RetailerExplainer({ bn, intro }: { bn: boolean; intro: string }) {
  const items = bn ? BN : EN;
  return (
    <details className="group rounded-xl border border-hairline bg-vault-panel px-4 text-sm shadow-card">
      <summary className="flex min-h-14 cursor-pointer list-none items-center justify-between gap-3 text-base font-semibold [&::-webkit-details-marker]:hidden">{bn ? "এই পাতা কীভাবে পড়বেন" : "How to read this page"}<span aria-hidden="true" className="text-vault-gold transition-transform group-open:rotate-90">›</span></summary>
      <p className="border-t border-hairline pt-3 leading-relaxed text-vault-muted">{intro}</p>
      <dl className="space-y-3 py-3">
        {items.map(([q, a]) => (
          <div key={q}><dt className="font-semibold">{q}</dt><dd className="mt-0.5 leading-relaxed text-vault-muted">{a}</dd></div>
        ))}
      </dl>
    </details>
  );
}
