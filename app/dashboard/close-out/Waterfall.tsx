"use client";
import { useId, useState } from "react";
import { formatTaka } from "@/lib/format";
import { FILL } from "../charts";
import type { Tone } from "../kit";

export interface Step {
  key: string; label: string; sign: "" | "+" | "−" | "=";
  /** Null: no record was saved for it. It is drawn dashed, never estimated. */
  value: number | null;
  /** What to say in place of the amount when it is not known. */
  unknown?: string;
  /** What it means, shown when the line is chosen. */
  about: string; tone: Tone; link?: { href: string; text: string };
}

/** Start, what moved, end: one line each, read downwards like a sum. When the
 *  start is known each bar begins where the one before it stopped. When it is
 *  not, there is nothing to begin from, so each bar shows only its own size. */
export default function Waterfall({ steps }: { steps: Step[] }) {
  const [on, setOn] = useState<string | null>(null), id = useId();
  const known = steps[0]?.value !== null;
  let level = 0;
  const drawn = steps.map((s) => {
    const v = s.value ?? 0;
    if (s.sign === "" || s.sign === "=" || !known) { if (s.sign === "") level = v; return { ...s, a: 0, b: v }; }
    const from = level; level += s.sign === "+" ? v : -v;
    return { ...s, a: Math.min(from, level), b: Math.max(from, level) };
  });
  const max = Math.max(1, ...drawn.map((d) => d.b));
  return (
    <ol className="divide-y divide-hairline">
      {drawn.map((d) => {
        const open = on === d.key, total = d.sign === "" || d.sign === "=";
        return (
          <li key={d.key}>
            <button type="button" aria-expanded={open} aria-controls={`${id}-${d.key}`} onClick={() => setOn(open ? null : d.key)}
              className={`grid min-h-14 w-full grid-cols-[minmax(0,1fr)_auto_1rem] items-center gap-x-4 gap-y-1.5 rounded-lg py-2.5 text-left transition-colors hover:bg-[#f7f9f8] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-vault-gold sm:grid-cols-[13.5rem_minmax(0,1fr)_9rem_1rem]`}>
              <span className={`flex gap-2 text-[0.98rem] ${total ? "font-bold" : "font-medium"}`}><span aria-hidden="true" className="w-3 shrink-0 text-center text-vault-muted">{d.sign === "=" && !known ? "" : d.sign}</span><span>{d.label}</span></span>
              <span aria-hidden="true" className="relative order-last col-span-3 h-6 sm:order-none sm:col-span-1">
                {d.value === null ? <span className="absolute inset-0 rounded-md border-2 border-dashed border-[#b7c3bd]" />
                  : <span className={`bar-x absolute inset-y-0 rounded-md ${total ? "bg-accent-deep" : FILL[d.tone]}`} style={{ left: `${(d.a / max) * 100}%`, width: `max(3px, ${((d.b - d.a) / max) * 100}%)` }} />}
              </span>
              <span className={`whitespace-nowrap text-right ${d.value === null ? "text-[0.88rem] font-medium text-vault-muted" : `font-mono tabular-nums ${total ? "text-[1.1rem] font-bold" : "font-semibold"}`}`}>{d.value === null ? d.unknown : `${d.sign === "+" || d.sign === "−" ? `${d.sign} ` : ""}${formatTaka(d.value)}`}</span>
              <span aria-hidden="true" className={`text-vault-gold transition-transform ${open ? "rotate-90" : ""}`}>›</span>
            </button>
            <div id={`${id}-${d.key}`} hidden={!open} className="max-w-2xl pb-3 pl-5 text-[0.95rem] text-vault-muted">{d.about}{d.link && <> <a href={d.link.href} className="inline-flex min-h-11 items-center font-semibold text-vault-gold hover:text-vault-goldsoft">{d.link.text}</a></>}</div>
          </li>
        );
      })}
    </ol>
  );
}
