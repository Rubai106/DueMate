"use client";
import { useId, useState } from "react";
import { formatTaka } from "@/lib/format";

// "What a commitment means" as four steps on an example bill: only the last one
// changes the balance.
const STEPS = [
  { name: "Bill", tone: "bg-[#33423b]", say: "A real bill is entered.", owed: 10000 },
  { name: "Promise", tone: "bg-[#5b86d0]", say: "The shop agrees an amount and a date. This is not a payment.", owed: 10000 },
  { name: "Cash reported", tone: "bg-[#e0a21b]", say: "Staff report the cash. It waits for the owner.", owed: 10000 },
  { name: "Confirmed", tone: "bg-[#0b7a54]", say: "The owner confirms it. Only now does the balance fall.", owed: 0 },
];
export default function PromiseSteps() {
  const [on, setOn] = useState(1), id = useId(), s = STEPS[on];
  return (
    <div className="mt-6 border-t border-hairline pt-4">
      <p className="!mt-0 font-semibold text-ink">When does the balance fall?</p>
      <div role="group" aria-label="Steps from bill to payment" className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-4">
        {STEPS.map((x, n) => <button key={x.name} type="button" aria-pressed={on === n} aria-controls={id} onClick={() => setOn(n)} className={`min-h-12 rounded-lg border px-3 py-2 text-left text-[0.95rem] font-semibold leading-snug text-ink transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent ${on === n ? "border-ink bg-[#f3f7f5]" : "border-hairline bg-surface hover:border-accent"}`}><span aria-hidden="true" className={`mb-1.5 block h-1.5 rounded-full ${n <= on ? x.tone : "bg-hairline"}`} />{n + 1}. {x.name}</button>)}
      </div>
      <p id={id} role="status" className="flex flex-wrap items-baseline justify-between gap-x-6 gap-y-1"><span>{s.say}</span><span className="text-muted">Example balance <b className="text-[1.15rem] tabular-nums">{formatTaka(s.owed)}</b></span></p>
    </div>
  );
}
