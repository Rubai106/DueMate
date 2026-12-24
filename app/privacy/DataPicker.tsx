"use client";
import { useId, useState } from "react";

// The three lists of the notice (stored, sent, how long) joined for one kind of
// information at a time. Every answer repeats the full text below it.
const KINDS = [
  { name: "Bills and payments", who: "The distributor and its staff. A shop sees only its own bills, through its link.", where: "Our database in Singapore. bKash gets the amount and bill reference only if the shop chooses to pay with bKash.", long: "As long as the workspace exists." },
  { name: "Words in a conversation", who: "The distributor whose workspace it is. The shop can delete its own from its bills page.", where: "Only when an approved workspace uses the voice or AI option: Groq in the United States, and Google for a spoken reply.", long: "90 days, then the words are deleted. Dates and outcomes remain." },
  { name: "Photos", who: "The distributor and its staff, with the delivery or dispute the photo belongs to.", where: "Our database in Singapore. A khata photo goes to Groq in the United States only when staff press “Read with AI”; otherwise our own server reads it.", long: "DueMate does not keep a khata photo after reading. The others stay with the record." },
  { name: "Sign-in details", who: "The DueMate team, to confirm your number with you. Your password is never stored, only a hash of it.", where: "Our database in Singapore.", long: "Staff stay signed in for 8 hours, a shop’s link session lasts 24. Signup attempts are kept up to one day." },
  { name: "A shop’s weekly limit", who: "The business owner only. Staff see just whether a proposal fits.", where: "Our database in Singapore. It is not sent to partner systems.", long: "As long as the workspace exists." },
];
export default function DataPicker() {
  const [on, setOn] = useState(0), id = useId(), k = KINDS[on];
  return (
    <>
      <div role="group" aria-label="Kind of information" className="!mt-4 flex flex-wrap gap-2">
        {KINDS.map((x, n) => <button key={x.name} type="button" aria-pressed={on === n} aria-controls={id} onClick={() => setOn(n)} className={`min-h-11 rounded-lg border px-3.5 text-[0.95rem] font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent ${on === n ? "border-accent bg-accent-soft text-accent" : "border-hairline bg-surface text-muted hover:border-accent hover:text-ink"}`}>{x.name}</button>)}
      </div>
      <dl id={id} role="status" className="mt-4 grid gap-x-8 gap-y-4 border-t border-hairline pt-4 sm:min-h-[9.5rem] sm:grid-cols-3">
        {[["Who sees it", k.who], ["Where it goes", k.where], ["How long", k.long]].map(([q, a]) => <div key={q}><dt className="text-sm text-muted">{q}</dt><dd className="mt-0.5 font-medium leading-[1.55] text-ink">{a}</dd></div>)}
      </dl>
    </>
  );
}
