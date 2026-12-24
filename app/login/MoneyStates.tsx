"use client";

import { useState } from "react";
import { BillPicture, stillOwed } from "@/app/SampleBill";
import { LANDING } from "@/lib/landing-copy";
import { formatTaka } from "@/lib/format";

const STATES = [["Proposed", "Waiting for the retailer"], ["Confirmed", "The retailer agreed. Still not money"], ["Reported cash", "Waiting for the owner to verify"], ["Verified", "The balance goes down"]];

/** Why the ledger can be trusted: press a state and watch the balance. */
export default function MoneyStates() {
  const [step, setStep] = useState(0), t = LANDING.en.sample;
  return (
    <>
      <h2 className="text-[1.9rem] font-extrabold leading-tight tracking-[-0.025em]">A promise is not a payment.</h2>
      <p className="mt-2 text-base leading-relaxed text-white/80">Press each state. Only the last one lowers what a retailer owes.</p>
      <div className="mt-6 overflow-hidden rounded-lg bg-surface text-ink">
        <div className="px-5 pb-4 pt-4">
          <p className="flex justify-between gap-3 text-sm text-muted"><span>A ৳15,000 bill, still owed</span><span>Sample</span></p>
          <p aria-live="polite" className={`text-[2.3rem] font-extrabold leading-tight tracking-[-0.04em] tabular-nums ${step === 3 ? "text-accent" : ""}`}>{formatTaka(stillOwed(step))}</p>
          <div className="mt-2"><BillPicture step={step} part={t.part[step]} rest={t.rest} /></div>
        </div>
        <ol className="khata border-t border-[#c5d9ea] [--margin:3rem]">
          {STATES.map(([k, v], i) => (
            <li key={k} className="khata-row last:border-0">
              <button type="button" aria-pressed={step === i} onClick={() => setStep(i)} className={`flex min-h-[4.25rem] w-full items-center gap-6 py-2.5 pr-4 text-left transition-colors focus-visible:outline-offset-[-3px] ${step === i ? "bg-accent-soft" : "hover:bg-paper"}`}>
                <span aria-hidden="true" className={`w-12 shrink-0 text-center text-sm font-bold ${step === i ? "text-accent" : "text-muted"}`}>{i + 1}</span>
                <span className="min-w-0 flex-1"><b className="block font-bold leading-snug">{k}</b><span className="block text-sm text-muted">{v}</span></span>
                {i === 3 && step === 3 && <span lang="bn" aria-hidden="true" className="stamp shrink-0 text-accent">জমা</span>}
              </button>
            </li>
          ))}
        </ol>
      </div>
    </>
  );
}
