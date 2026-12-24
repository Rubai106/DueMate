"use client";
import { useId, useState, type ReactNode } from "react";
import { formatTaka } from "@/lib/format";

const ring = "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent";
export const chip = (on: boolean) => `min-h-11 whitespace-nowrap rounded-lg border px-3.5 text-[0.95rem] font-semibold transition-colors ${ring} ${on ? "border-accent bg-accent-soft text-accent" : "border-hairline bg-surface text-muted hover:border-accent hover:text-ink"}`;

/** A diagram whose stages can be pressed. Side by side on a wide screen, one
 *  under the other on a phone, so nothing is cut off. */
export function Flow({ title, stages }: { title: string; stages: { name: string; sub: string; text: string }[] }) {
  const [on, setOn] = useState(0), id = useId();
  return (
    <figure className="mt-4">
      <div role="group" aria-label={title} className="flex flex-col sm:flex-row">
        {stages.map((s, k) => (
          <div key={s.name} className="flex min-w-0 flex-col items-center sm:flex-1 sm:flex-row">
            {k > 0 && <span aria-hidden="true" className="py-0.5 text-accent sm:px-1.5"><span className="sm:hidden">↓</span><span className="max-sm:hidden">→</span></span>}
            <button type="button" aria-pressed={on === k} aria-controls={id} onClick={() => setOn(k)} className={`flex min-h-14 w-full min-w-0 flex-1 flex-col justify-center self-stretch rounded-lg border px-3 py-2 text-left transition-colors sm:min-h-[4.75rem] ${ring} ${on === k ? "border-accent bg-accent-soft" : "border-hairline hover:border-accent"}`}>
              <span className="text-[0.92rem] font-bold leading-snug">{s.name}</span><span className="text-[0.82rem] leading-snug text-muted">{s.sub}</span>{on === k && <span className="mt-1.5 text-[0.95rem] leading-relaxed sm:hidden">{s.text}</span>}
            </button>
          </div>
        ))}
      </div>
      <figcaption id={id} role="status" className="mt-3 hidden min-h-[4.75rem] rounded-lg bg-paper px-4 py-3 text-[15px] leading-relaxed sm:block"><b>{stages[on].name}.</b> {stages[on].text}</figcaption>
    </figure>
  );
}

const CAP = 50000, HELD = 30000, TOP = 60000;
/** The worked example as a control: the same rule the server applies. */
export function CapExample() {
  const [ask, setAsk] = useState(20000), id = useId(), ok = ask <= CAP - HELD;
  const w = (n: number) => `${(n / (TOP + HELD)) * 100}%`;
  return (
    <div className="mt-4 rounded-xl border border-hairline p-4 sm:p-5">
      <p className="flex flex-wrap items-baseline justify-between gap-2"><label htmlFor={id} className="font-semibold">Try it: a new promise of <span className="tabular-nums">{formatTaka(ask)}</span></label>
        <output htmlFor={id} className={`rounded-md px-2.5 py-1 text-sm font-bold ${ok ? "bg-[#e6effb] text-[#24466b]" : "bg-[#fbe5e2] text-[#8e2318]"}`}>{ask === 0 ? "Nothing asked" : ok ? "Locked, with a receipt" : `Refused: ${formatTaka(HELD + ask - CAP)} over the limit`}</output></p>
      <input id={id} type="range" min={0} max={TOP} step={1000} value={ask} onChange={(e) => setAsk(Number(e.target.value))} aria-valuetext={`${formatTaka(ask)}, ${ok ? "within the limit" : "refused"}`} className={`mt-2 h-11 w-full cursor-pointer accent-[#0b7a54] ${ring}`} />
      <div aria-hidden="true" className="relative mt-1 flex h-4 overflow-hidden rounded-full bg-hairline"><span className="bg-[#33423b]" style={{ width: w(HELD) }} /><span className={ok ? "bg-[#5b86d0]" : "bg-[#d9604f]"} style={{ width: w(ask) }} /><span className="absolute inset-y-0 w-0.5 bg-ink" style={{ left: w(CAP) }} /></div>
      <p className="mt-2 flex flex-wrap justify-between gap-x-5 text-sm text-muted"><span>Already promised {formatTaka(HELD)}</span><span>Weekly limit {formatTaka(CAP)}</span></p>
    </div>
  );
}

/** The feature list, narrowed by what works today. */
export function Features({ rows }: { rows: { text: string; state: "Live" | "Partial" | "Planned"; badge: ReactNode }[] }) {
  const [on, setOn] = useState("All"), shown = rows.filter((r) => on === "All" || r.state === on);
  return (
    <div className="mt-3">
      <div role="group" aria-label="Show features" className="flex flex-wrap gap-2">{["All", "Live", "Partial", "Planned"].map((s) => <button key={s} type="button" aria-pressed={on === s} onClick={() => setOn(s)} className={chip(on === s)}>{s} <span className="font-normal tabular-nums">{s === "All" ? rows.length : rows.filter((r) => r.state === s).length}</span></button>)}</div>
      <ul className="mt-3 divide-y divide-hairline border-t border-hairline">{shown.map((r) => { const head = /^[^(—;]+/.exec(r.text)?.[0] ?? r.text; return <li key={r.text} className="flex items-start justify-between gap-4 py-3 text-[15px] leading-relaxed"><span className="min-w-0"><b className="font-semibold">{head}</b><span className="text-muted">{r.text.slice(head.length)}</span></span>{r.badge}</li>; })}</ul>
    </div>
  );
}
