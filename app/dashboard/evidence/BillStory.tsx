"use client";
import { useRef, useState } from "react";
import { formatTaka } from "@/lib/format";
import { Chip, type Tone } from "../kit";
import { FILL } from "../charts";

export interface StoryEvent {
  key: string; date: string; title: string; detail: string;
  /** What it did to the amount owed, in words; and whether it moved it. */
  effect: string; tone: Tone; moves: boolean; pending: boolean; /** The bill itself. */ issued: boolean;
  amount: number | null; after: number | null;
}

/** One bill from first record to last. The picture shows what was owed after
 *  each record that changed it; choosing a step points at its record below. */
export default function BillStory({ events, original }: { events: StoryEvent[]; original: number }) {
  // The picture always starts from the full bill, even when a payment carries
  // an earlier date than the day the bill was typed in.
  const issued = events.find((e) => e.issued);
  const steps = [...(issued ? [{ ...issued, after: original }] : []), ...events.filter((e) => e.after !== null && !e.issued)];
  const [on, setOn] = useState<string | null>(null), [open, setOpen] = useState<string | null>(null), [all, setAll] = useState(true);
  const list = useRef<HTMLOListElement>(null);
  const top = Math.max(1, original, ...steps.map((s) => s.after!)), shown = all ? events : events.filter((e) => e.moves || e.pending);
  const choose = (key: string) => {
    setOn(key);
    const row = list.current?.querySelector<HTMLElement>(`[data-key="${CSS.escape(key)}"]`);
    if (row) { const r = row.getBoundingClientRect(); if (r.top < 0 || r.bottom > innerHeight) row.scrollIntoView({ block: "center" }); }
  };
  const now = steps.find((s) => s.key === on) ?? steps[steps.length - 1];
  return (
    <>
      {steps.length > 1 ? (
        <figure className="mt-6">
          <figcaption aria-live="polite" className="text-[0.95rem]"><b className="font-semibold">Owed after each step.</b> <span className="text-vault-muted">{now.date}: {now.title}{!now.issued && <>, <span className="whitespace-nowrap">{formatTaka(Math.max(0, now.after!))} left</span></>}</span></figcaption>
          <div className="mt-3 flex h-36 items-stretch border-b border-hairline">
            {steps.map((s, k) => {
              const after = Math.max(0, s.after!), before = k ? Math.max(0, steps[k - 1].after!) : after, cut = Math.max(0, before - after), back = Math.max(0, after - before), sel = now.key === s.key;
              return (
                <button key={s.key} type="button" aria-pressed={on === s.key} aria-label={`${s.date}: ${s.title}. ${formatTaka(after)} owed after it`} onPointerEnter={(e) => { if (e.pointerType === "mouse") setOn(s.key); }} onFocus={() => setOn(s.key)} onClick={() => choose(s.key)}
                  className={`flex min-w-0 flex-1 flex-col justify-end transition-opacity focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-vault-gold ${sel || !on ? "" : "opacity-55"}`}>
                  {cut > 0 && <span className={s.tone === "ok" ? "bg-[repeating-linear-gradient(135deg,#0b7a54_0_3px,#dff0e7_3px_8px)]" : "bg-[repeating-linear-gradient(135deg,#8b9891_0_3px,#eef1ef_3px_8px)]"} style={{ height: `${(cut / top) * 100}%` }} />}
                  {back > 0 && <span className={FILL.stop} style={{ height: `${(back / top) * 100}%` }} />}
                  <span className={`border-t-2 border-accent-deep ${sel ? "bg-[#b7c3bd]" : "bg-[#dfe6e2]"}`} style={{ height: `max(2px, ${((after - back) / top) * 100}%)` }} />
                </button>
              );
            })}
          </div>
          <div aria-hidden="true" className="flex text-center text-[0.8rem] text-vault-muted">{steps.map((s, k) => <span key={s.key} className={`min-w-0 flex-1 truncate pt-1.5 ${now.key === s.key ? "font-semibold text-vault-ink" : ""}`}>{steps.length <= 6 || k === 0 || k === steps.length - 1 ? (s.issued ? "Bill" : s.date.replace(/ \d{4}$/, "")) : ""}</span>)}</div>
        </figure>
      ) : <p className="mt-5 rounded-xl bg-[#f3f7f5] px-4 py-3 text-[0.95rem] text-vault-muted">Nothing has changed this amount yet: no confirmed payment and no approved credit note.</p>}

      <div className="mt-8 flex flex-wrap items-center justify-between gap-3 border-b border-hairline pb-2">
        <h3 id="timeline-h" className="text-[1.05rem] font-bold">What happened</h3>
        <div role="group" aria-label="Show" className="flex gap-1">
          {([[true, "Everything", events.length], [false, "Only money", events.filter((e) => e.moves || e.pending).length]] as const).map(([v, name, n]) => (
            <button key={name} type="button" aria-pressed={all === v} onClick={() => setAll(v)} className={`min-h-11 rounded-lg px-3 text-sm font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-vault-gold ${all === v ? "bg-accent-soft text-vault-gold" : "text-vault-muted hover:text-vault-ink"}`}>{name} <span className="font-normal tabular-nums">{n}</span></button>
          ))}
        </div>
      </div>
      <ol ref={list} aria-labelledby="timeline-h" className="mt-2">
        {shown.map((e, k) => {
          const loud = e.moves || e.pending, more = open === e.key;
          return (
            <li key={e.key} data-key={e.key} className={`relative -mx-3 rounded-xl py-3 pl-10 pr-3 transition-colors ${on === e.key ? "bg-accent-soft" : ""}`}>
              {k < shown.length - 1 && <span aria-hidden="true" className="absolute -bottom-3 left-[1.18rem] top-6 w-0.5 bg-hairline" />}
              <span aria-hidden="true" className={`absolute left-3 top-[1.15rem] h-3.5 w-3.5 rounded-full border-2 ${loud && !e.pending ? `border-transparent ${FILL[e.tone]}` : `bg-surface ${{ ok: "border-[#0b7a54]", warn: "border-[#e0a21b]", info: "border-[#5b86d0]", stop: "border-[#d9604f]", muted: "border-[#b7c3bd]" }[e.tone]}`}`} />
              <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-1">
                <div className="min-w-0 flex-1 basis-56">
                  <p className="text-sm text-vault-muted">{e.date}</p>
                  <h4 className="font-semibold">{e.title}</h4>
                </div>
                {loud && <div className="flex flex-wrap items-center gap-2 sm:flex-col sm:items-end sm:gap-1"><Chip tone={e.tone}>{e.effect}</Chip>{e.after !== null && !e.issued && <span className="text-sm text-vault-muted">owed after <b className="font-semibold tabular-nums text-vault-ink">{formatTaka(e.after)}</b></span>}</div>}
              </div>
              {loud || more ? <p id={`d-${e.key}`} className="mt-1 max-w-3xl text-[0.92rem] leading-relaxed text-vault-muted">{e.detail}{!loud && ` ${e.effect}.`}</p> : null}
              {!loud && <button type="button" aria-expanded={more} onClick={() => setOpen(more ? null : e.key)} className="-my-1.5 inline-flex min-h-11 items-center text-sm font-semibold text-vault-gold hover:text-vault-goldsoft">{more ? "Less" : "Details"}<span className="sr-only"> about {e.title}</span></button>}
            </li>
          );
        })}
      </ol>
    </>
  );
}
