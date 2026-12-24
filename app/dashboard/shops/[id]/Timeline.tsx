"use client";
import { useState } from "react";
import { FILL } from "../../charts";
import type { Tone } from "../../kit";

export type EventGroup = "money" | "promises" | "problems" | "contact" | "other";
export interface ShopEvent { day: string; time: string; title: string; detail: string; state: string; tone: Tone; group: EventGroup }
const GROUPS: [EventGroup | "all", string][] = [["all", "Everything"], ["money", "Money"], ["promises", "Promises"], ["problems", "Problems"], ["contact", "Contact"]];
const FIRST = 12;

/** Everything that happened with one shop, newest first, under its date.
 *  A chip keeps one kind; nothing is loaded or left out by it. */
export default function Timeline({ events }: { events: ShopEvent[] }) {
  const [on, setOn] = useState<EventGroup | "all">("all"), [all, setAll] = useState(false);
  const rows = events.filter((e) => on === "all" || e.group === on), shown = all ? rows : rows.slice(0, FIRST);
  const days = [...new Set(shown.map((e) => e.day))];
  return (
    <div>
      <div role="group" aria-label="Show" className="flex flex-wrap gap-1.5">
        {GROUPS.map(([k, label]) => {
          const n = k === "all" ? events.length : events.filter((e) => e.group === k).length;
          return n > 0 && (
            <button key={k} type="button" aria-pressed={on === k} onClick={() => { setOn(k); setAll(false); }}
              className={`inline-flex min-h-11 items-center gap-1.5 rounded-full px-3.5 text-sm transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-vault-gold ${on === k ? "bg-vault-gold font-semibold text-white" : "bg-[#f3f6f4] hover:bg-accent-soft"}`}>{label}<span className="text-xs tabular-nums">{n}</span></button>
          );
        })}
      </div>
      <ol className="mt-5">
        {days.map((d) => (
          <li key={d} className="grid gap-x-6 sm:grid-cols-[7.5rem_minmax(0,1fr)]">
            <h3 className="pb-2 text-sm font-semibold sm:pt-0.5 sm:text-right sm:text-vault-muted">{d}</h3>
            <ul className="relative grid gap-4 border-l-2 border-hairline pb-6 pl-6">
              {shown.filter((e) => e.day === d).map((e, k) => (
                <li key={k} className="relative">
                  <span aria-hidden="true" className={`absolute -left-[1.92rem] top-1.5 h-3 w-3 rounded-full ring-4 ring-surface ${FILL[e.tone]}`} />
                  <p className="flex items-baseline justify-between gap-4 leading-snug"><span className="font-semibold">{e.title}</span><span className="shrink-0 text-[0.82rem] tabular-nums text-vault-muted">{e.time}</span></p>
                  {e.detail && <p className="mt-0.5 max-w-3xl text-sm leading-snug text-vault-muted [overflow-wrap:anywhere]">{e.detail}</p>}
                  {e.state && <p className="mt-0.5 text-[0.82rem] text-vault-muted">{e.state}</p>}
                </li>
              ))}
            </ul>
          </li>
        ))}
      </ol>
      {rows.length > shown.length && <button type="button" onClick={() => setAll(true)} className="inline-flex min-h-11 items-center rounded-lg border border-hairline px-4 text-sm font-semibold hover:border-vault-gold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-vault-gold sm:ml-[9rem]">Show {rows.length - shown.length} older</button>}
    </div>
  );
}
