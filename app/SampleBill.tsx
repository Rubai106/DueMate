"use client";

import { useId, useState, type KeyboardEvent } from "react";
import { FILL } from "./dashboard/charts";
import { Chip, type Tone } from "./dashboard/kit";
import { formatTaka } from "@/lib/format";
import type { SampleCopy } from "@/lib/landing-copy";

const BILL = 15000, CASH = 10000;
// Asked, agreed, reported, received. The colours mean the same as inside the app.
const TONE: Tone[] = ["muted", "info", "warn", "ok"];

/** Only cash the owner has confirmed lowers a balance. */
export const stillOwed = (step: number) => (step === 3 ? BILL - CASH : BILL);

/** The ৳15,000 bill as one bar: the ৳10,000 in question, then the rest. */
export function BillPicture({ step, part, rest }: { step: number; part: string; rest: string }) {
  return (
    <div>
      <div aria-hidden="true" className="flex h-3.5 gap-0.5 overflow-hidden rounded-full">
        <span className={`w-2/3 transition-colors duration-300 ${FILL[TONE[step]]}`} />
        <span className="flex-1 bg-[#e3e9e6]" />
      </div>
      <p className="mt-2 flex justify-between gap-4 text-sm text-muted"><span className="font-medium text-ink">{part}</span><span className="whitespace-nowrap">{rest}</span></p>
    </div>
  );
}

/** Arrow keys move along a row of tabs, as people expect of tabs. */
export function tabKeys(id: string, on: number, count: number, choose: (n: number) => void) {
  return (e: KeyboardEvent) => {
    const go = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0;
    if (!go) return;
    e.preventDefault();
    const n = (on + go + count) % count;
    choose(n);
    document.getElementById(`${id}-${n}`)?.focus();
  };
}

/** One bill to walk through on the home page. Nothing here is saved or sent:
 *  three buttons in order, and three people looking at the same record. */
export default function SampleBill({ t, word }: { t: SampleCopy; word: string }) {
  const [step, setStep] = useState(0), [who, setWho] = useState(0), id = useId();
  const mine = step === who, done = step === 3;
  return (
    <figure id="sample" className="min-w-0 scroll-mt-20 text-ink">
      <div className="overflow-hidden rounded-xl bg-surface">
        <div className="flex items-center justify-between gap-3 border-b border-hairline px-4 py-3 text-sm sm:px-6"><b className="font-bold">{t.crumb}</b><span className="shrink-0 text-muted">{word}</span></div>

        <div role="tablist" aria-label={t.view} className="js-only grid grid-cols-3 border-b border-hairline bg-paper" onKeyDown={tabKeys(id, who, 3, setWho)}>
          {t.who.map((w, i) => (
            <button key={w.name} id={`${id}-${i}`} type="button" role="tab" aria-selected={who === i} aria-controls={`${id}-p`} tabIndex={who === i ? 0 : -1} onClick={() => setWho(i)}
              className={`flex min-h-14 items-center gap-2.5 border-b-[3px] px-2.5 py-2 text-left leading-tight transition-colors focus-visible:outline-offset-[-3px] sm:px-5 ${who === i ? "border-accent bg-surface" : "border-transparent hover:bg-white/60"}`}>
              <span aria-hidden="true" className={`grid h-6 w-6 shrink-0 place-items-center rounded-full text-xs font-bold max-[379px]:hidden ${step > i ? "bg-accent text-white" : step === i ? "bg-accent-sun text-accent-deep" : "bg-[#dfe6e2] text-muted"}`}>{step > i ? "✓" : i + 1}</span>
              <span className="min-w-0"><b className="block text-[0.95rem] font-bold">{w.name}</b><span className="block text-xs text-muted">{w.does}</span></span>
            </button>
          ))}
        </div>

        <div role="tabpanel" id={`${id}-p`} aria-labelledby={`${id}-${who}`} className="px-4 pb-5 pt-4 sm:px-6 sm:pb-6">
          <p className="text-sm text-muted">{t.who[who].on}</p>
          <div className="mt-3 flex items-start justify-between gap-4">
            <p><span className="block text-sm text-muted">{t.owed}</span><b className={`text-[2.6rem] font-extrabold leading-[1.1] tracking-[-0.04em] tabular-nums ${done ? "text-accent" : ""}`}>{formatTaka(stillOwed(step))}</b></p>
            {done && <span className="stamp mt-3 shrink-0 text-accent">{t.stamp}</span>}
          </div>
          <div className="mt-3"><BillPicture step={step} part={t.part[step]} rest={t.rest} /></div>
          <dl className="mt-4 divide-y divide-hairline border-y border-hairline text-[0.95rem]">
            <Line name={t.promise} note={t.promiseBy} chip={step > 0 ? t.agreed : t.asked} tone={step > 0 ? "info" : "warn"} />
            <Line name={t.cash} note={t.cashNote[step]} chip={t.cashChip[step]} tone={step === 2 ? "warn" : done ? "ok" : "muted"} />
          </dl>
          <p aria-live="polite" className="mt-4 min-h-12 text-[0.95rem] font-medium leading-normal sm:min-h-6"><span className="sr-only">{t.owed} {formatTaka(stillOwed(step))}. </span>{t.said[step]}</p>
          {/* One button in one place: this person's step, or the way to the person whose turn it is. */}
          <button type="button" onClick={() => { if (done) { setStep(0); setWho(0); } else if (mine) setStep(step + 1); else setWho(step); }}
            className={`js-only mt-3 inline-flex min-h-12 w-full items-center justify-center rounded-lg px-5 font-bold transition-colors ${mine ? "bg-accent text-white hover:bg-accent-panel" : "border border-[#c9d3cd] bg-surface hover:border-accent"}`}>
            {done ? t.again : mine ? t.acts[step] : t.next[step]}
          </button>
          <noscript><ol className="mt-3 list-decimal space-y-1 pl-5 text-sm">{t.said.map((s) => <li key={s}>{s}</li>)}</ol></noscript>
        </div>
      </div>
      <figcaption className="mt-4 text-white/85"><b className="font-bold text-white">{t.title}</b> {t.sub}</figcaption>
    </figure>
  );
}

function Line({ name, note, chip, tone }: { name: string; note: string; chip: string; tone: Tone }) {
  return (
    <div className="flex min-h-[3.9rem] items-center justify-between gap-3 py-2">
      <dt className="min-w-0 font-semibold">{name}<span className="block text-sm font-normal text-muted">{note}</span></dt>
      <dd className="shrink-0"><Chip tone={tone}>{chip}</Chip></dd>
    </div>
  );
}
