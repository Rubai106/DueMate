"use client";
import { useEffect, useState } from "react";
import { dayName } from "@/lib/day-words";
import { formatTaka } from "@/lib/format";
import AllocationReview from "./AllocationReview";
import { Avatar, Chip, type Tone } from "./dashboard/kit";

export interface PaymentView {
  id: number; day: string; shop: string; bill: string; amount: number; how: string; more: string[];
  state: string; tone: Tone;
  /** Set when the owner may reverse this entry, or finish its review. */
  review: { reversed: boolean } | null;
}
const FIRST = 12;
const ORDER = ["Recorded", "Confirmed", "Matched", "Settled", "Reversed"];
const chip = (on: boolean) => `inline-flex min-h-11 items-center gap-1.5 whitespace-nowrap rounded-full border px-3.5 text-[0.88rem] font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-vault-gold ${on ? "border-accent-deep bg-accent-deep text-white" : "border-hairline bg-surface hover:border-vault-gold"}`;

/** The payments, newest day first. Choose a state, type a shop, or tap a day
 *  in the chart above (its bars link to #day-YYYY-MM-DD). `received` holds
 *  each day's verified total from the same count as the chart. */
export default function PaymentRows({ rows, received = {}, plain = false }: { rows: PaymentView[]; received?: Record<string, number>; plain?: boolean }) {
  const [state, setState] = useState(""), [day, setDay] = useState(""), [find, setFind] = useState(""), [all, setAll] = useState(false);
  useEffect(() => {
    if (plain) return;
    const read = () => {
      const d = /^#day-(\d{4}-\d{2}-\d{2})$/.exec(location.hash)?.[1];
      if (!d) return;
      setDay(d); setState(""); setFind("");
      history.replaceState(null, "", location.pathname + location.search);
      document.getElementById("on-record")?.scrollIntoView({ block: "start" });
    };
    read(); window.addEventListener("hashchange", read);
    return () => window.removeEventListener("hashchange", read);
  }, [plain]);
  const q = find.normalize("NFC").trim().toLowerCase();
  const inDay = rows.filter((r) => (!day || r.day === day) && (!q || `${r.shop} ${r.bill} ${r.how}`.toLowerCase().includes(q)));
  const match = inDay.filter((r) => !state || r.state === state);
  const shown = all || day || q || state ? match : match.slice(0, FIRST);
  const days: [string, PaymentView[]][] = [];
  for (const r of shown) { const last = days[days.length - 1]; if (last?.[0] === r.day) last[1].push(r); else days.push([r.day, [r]]); }
  const narrowed = Boolean(state || day || q);
  return (
    <div>
      {!plain && (
        <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 py-3">
          <div role="group" aria-label="Show payments by state" className="-mx-1 flex max-w-full gap-1.5 overflow-x-auto p-1 [scrollbar-width:none]">
            <button type="button" aria-pressed={!state && !day} onClick={() => { setState(""); setDay(""); }} className={chip(!state && !day)}>All <span className="font-normal tabular-nums">{rows.length}</span></button>
            {day && <button type="button" onClick={() => setDay("")} aria-label={`Showing ${dayName(day)}. Show every day`} className={chip(true)}>{dayName(day)}<span aria-hidden="true">✕</span></button>}
            {ORDER.filter((s) => s === state || inDay.some((r) => r.state === s)).map((s) => (
              <button key={s} type="button" aria-pressed={state === s} onClick={() => setState(state === s ? "" : s)} className={chip(state === s)}>{s} <span className="font-normal tabular-nums">{inDay.filter((r) => r.state === s).length}</span></button>))}
          </div>
          {rows.length > FIRST && <input type="search" value={find} onChange={(e) => setFind(e.target.value)} aria-label="Find a payment by shop or bill" placeholder="Shop or bill number"
            className="min-h-11 w-full rounded-lg border border-hairline bg-surface px-3.5 text-[0.95rem] focus:border-vault-gold focus:outline-none focus-visible:ring-2 focus-visible:ring-vault-gold sm:w-56" />}
        </div>
      )}
      {match.length === 0 && <p role="status" className="border-t border-hairline py-6 text-[0.95rem] text-vault-muted">{day && !q && !state ? "The payments of this day are further back than this list." : "No payment matches."}</p>}
      {days.map(([d, list], k) => (
        <section key={d || k} aria-label={d ? dayName(d) : "No date"}>
          <h3 className="flex flex-wrap items-baseline justify-between gap-x-4 rounded-lg bg-[#f3f7f5] px-3 py-2 text-[0.9rem] font-semibold">{d ? dayName(d) : "No date"}
            {received[d] > 0 && <span className="font-normal text-vault-muted">Received <b className="font-mono font-semibold tabular-nums text-[#0a6646]">{formatTaka(received[d])}</b></span>}</h3>
          <ul className="divide-y divide-hairline">
            {list.map((r) => (
              <li key={r.id} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-0.5 px-3 py-3 sm:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)_7rem_11.5rem]">
                <span className="flex min-w-0 items-center gap-3"><Avatar name={r.shop} /><span className="min-w-0"><span className="block text-[0.98rem] font-semibold [overflow-wrap:anywhere]">{r.shop}</span><span className="block text-[0.85rem] text-vault-muted">{r.bill}</span></span></span>
                <span className="min-w-0 text-[0.85rem] text-vault-muted [overflow-wrap:anywhere] max-sm:order-3 max-sm:pl-[3.25rem]">{r.how}{r.more.map((m) => <span key={m} className="block">{m}</span>)}</span>
                <span className="text-right font-mono text-[1.02rem] font-semibold tabular-nums max-sm:order-2">{formatTaka(r.amount)}</span>
                <span className="flex min-h-8 items-center justify-between gap-1 max-sm:order-4 max-sm:-mr-2"><Chip tone={r.tone}>{r.state}</Chip>
                {r.review && <AllocationReview paymentId={r.id} reversed={r.review.reversed} about={`${formatTaka(r.amount)} · ${r.shop} · ${r.bill}`} />}</span>
              </li>))}
          </ul>
        </section>
      ))}
      {!narrowed && match.length > FIRST && <button type="button" aria-expanded={all} onClick={() => setAll(!all)} className="min-h-11 text-sm font-semibold text-vault-gold hover:text-vault-goldsoft">{all ? "Hide older payments" : `Show ${match.length - FIRST} older payments`}</button>}
    </div>
  );
}
