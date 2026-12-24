"use client";
import { useEffect, useMemo, useRef, useState } from "react";
import ConfirmedCommitments, { type ConfirmedRow } from "./ConfirmedCommitments";
import ProposalList, { type ProposalView } from "./ProposalList";
import { PromiseRow, PromiseTable, rowBtn } from "./PromiseTable";
import { FILL } from "./dashboard/charts";
import { primaryBtn, Section, type Tone } from "./dashboard/kit";
import { PickButton } from "./dashboard/SideSheet";
import { dayName, dayWords, weekday } from "@/lib/day-words";
import { addDaysISO } from "@/lib/rules";
import { formatTaka } from "@/lib/format";

export interface MissedRow { id: number; shopId?: number; shopName: string; invoiceNumber: string; amount: number; promisedDate: string; outstanding: number | null;
  /** A person marked it missed (otherwise its date simply passed). */
  marked: boolean;
  /** Our late delivery can still be recorded for it. */
  update: boolean; followUp: number | null }

type Kind = "waiting" | "agreed" | "missed";
const KIND: Record<Kind, [label: string, tone: Tone]> = { agreed: ["Agreed", "info"], waiting: ["Waiting for the shop’s yes", "muted"], missed: ["Date passed, not paid", "stop"] };
const BACK = 7, AHEAD = 7;
/** Taka in the little space over a bar: ৳5,000, and lakh from one lakh up. */
const short = (n: number) => (n >= 1e5 ? `৳${Math.round(n / 1e4) / 10} lakh` : formatTaka(n));

/** Promises on a line of days: a week back, today, a week ahead. The height of
 *  a bar is the taka promised for that day; choosing a day or a kind narrows
 *  the lists below. These are promises, so nothing here is green. */
export default function PromiseBoard({ today, agreed, waiting, missed, missedTotal }: { today: string; agreed: ConfirmedRow[]; waiting: ProposalView[]; missed: MissedRow[]; missedTotal: number }) {
  const [day, setDay] = useState(""), [kind, setKind] = useState<Kind | "">("");
  const strip = useRef<HTMLDivElement>(null);
  const from = addDaysISO(today, -BACK), to = addDaysISO(today, AHEAD);
  // On a phone the line starts near today, not a week ago.
  useEffect(() => { const s = strip.current, t = s?.querySelector<HTMLElement>("[data-today]"); if (s && t) s.scrollLeft = t.offsetLeft - s.offsetLeft - 60; }, []);
  const days = useMemo(() => {
    const all = [...agreed.map((p) => ({ k: "agreed" as Kind, d: p.promisedDate, n: p.amount })), ...waiting.map((p) => ({ k: "waiting" as Kind, d: p.date, n: p.amount })), ...missed.map((p) => ({ k: "missed" as Kind, d: p.promisedDate, n: p.amount }))];
    return Array.from({ length: BACK + 1 + AHEAD }, (_, i) => {
      const iso = addDaysISO(from, i), mine = all.filter((x) => x.d === iso), sum = (k?: Kind) => mine.reduce((n, x) => n + (!k || x.k === k ? x.n : 0), 0);
      return { iso, count: mine.length, total: sum(), parts: (["missed", "agreed", "waiting"] as Kind[]).map((k) => ({ k, n: sum(k) })).filter((x) => x.n > 0) };
    });
  }, [agreed, waiting, missed, from]);
  const max = Math.max(1, ...days.map((d) => d.total));
  const onDay = (d: string) => !day || (day === "before" ? d < from : day === "after" ? d > to : d === day);
  const pick = (k: Kind) => !kind || kind === k;
  const A = pick("agreed") ? agreed.filter((p) => onDay(p.promisedDate)) : [], W = pick("waiting") ? waiting.filter((p) => onDay(p.date)) : [], M = pick("missed") ? missed.filter((p) => onDay(p.promisedDate)) : [];
  const dates = [...agreed.map((p) => p.promisedDate), ...waiting.map((p) => p.date), ...missed.map((p) => p.promisedDate)];
  const before = dates.filter((d) => d < from).length, after = dates.filter((d) => d > to).length;
  const count: Record<Kind, number> = { agreed: agreed.length, waiting: waiting.length, missed: missedTotal };
  if (dates.length === 0) return (
    <section id="confirmed" className="rounded-2xl border border-hairline bg-surface p-5 sm:p-6">
      <h2 className="text-[1.1rem] font-bold">No promises yet</h2>
      <p className="mt-1 max-w-xl text-[0.95rem] text-vault-muted">When a shop says when it will pay, save the date in Follow-up. It appears here on its day.</p>
      <a href="/dashboard/queue" className={`${primaryBtn} mt-4`}>Open Follow-up</a>
    </section>);
  // Older missed dates are counted but not drawn; every sum here says so.
  const cut = missedTotal > missed.length ? `Latest ${missed.length} of ${missedTotal} shown` : "";
  const chosen = days.find((d) => d.iso === day), shownN = A.length + W.length + M.length;
  const pill = (on: boolean) => `inline-flex min-h-11 items-center gap-2 whitespace-nowrap rounded-full border px-3.5 text-[0.88rem] font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-vault-gold ${on ? "border-accent-deep bg-accent-deep text-white" : "border-hairline bg-surface hover:border-vault-gold"}`;
  return (
    <>
      <section aria-label="Promises by day" className="min-w-0 rounded-2xl border border-hairline bg-surface p-3 sm:p-5">
        <div ref={strip} role="group" aria-label="Choose a day" className="flex gap-1 overflow-x-auto p-1 [scrollbar-width:thin]">
          {days.map((d) => {
            const on = day === d.iso, now = d.iso === today;
            return (
              <button key={d.iso} type="button" data-today={now || undefined} aria-pressed={on} onClick={() => setDay(on ? "" : d.iso)}
                aria-label={`${dayName(d.iso)}, ${dayWords(d.iso, today, false)}: ${d.count ? `${d.count} promise${d.count === 1 ? "" : "s"}, ${d.parts.map((x) => `${formatTaka(x.n)} ${KIND[x.k][0].toLowerCase()}`).join(", ")}` : "nothing"}`}
                className={`flex min-w-[3.9rem] flex-1 flex-col items-stretch rounded-xl border px-1 pb-2 pt-2 text-center transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-vault-gold ${on ? "border-accent-deep bg-[#eef5f1]" : now ? "border-[#9db3aa]" : "border-transparent hover:bg-[#f3f7f5]"}`}>
                <span className="flex h-28 flex-col items-center justify-end">
                  {d.total > 0 && <span className="mb-1 whitespace-nowrap font-mono text-[0.72rem] font-semibold tabular-nums">{short(d.total)}</span>}
                  <span className="flex w-7 flex-col gap-px overflow-hidden rounded-t-md" style={{ height: d.total ? `max(6px, ${(d.total / max) * 78}%)` : 2 }}>
                    {d.parts.length ? d.parts.map((x) => <span key={x.k} className={`bar w-full ${FILL[KIND[x.k][1]]}`} style={{ flexGrow: x.n }} />) : <span className="h-full bg-hairline" />}
                  </span>
                </span>
                <span className="mt-1.5 border-t border-hairline pt-1.5 text-[0.8rem] text-vault-muted">{now ? <b className="font-semibold text-vault-ink">Today</b> : weekday(d.iso)}</span>
                <span className="text-[1.05rem] font-bold leading-tight tabular-nums">{Number(d.iso.slice(8))}</span>
              </button>);
          })}
        </div>
        <div className="mt-3 flex flex-wrap gap-1.5">
          {(Object.keys(KIND) as Kind[]).filter((k) => count[k] > 0).map((k) => (
            <button key={k} type="button" aria-pressed={kind === k} onClick={() => setKind(kind === k ? "" : k)} className={pill(kind === k)}>
              <span aria-hidden="true" className={`h-2.5 w-2.5 rounded-full ${FILL[KIND[k][1]]}`} />{KIND[k][0]} <span className="font-normal tabular-nums">{count[k]}</span></button>))}
          {before > 0 && <button type="button" aria-pressed={day === "before"} onClick={() => setDay(day === "before" ? "" : "before")} className={pill(day === "before")}>‹ Earlier <span className="font-normal tabular-nums">{before}</span></button>}
          {after > 0 && <button type="button" aria-pressed={day === "after"} onClick={() => setDay(day === "after" ? "" : "after")} className={pill(day === "after")}>Later <span className="font-normal tabular-nums">{after}</span> ›</button>}
        </div>
      </section>
      {(day || kind) && (
        <div role="status" className="-mb-6 -mt-5 flex flex-wrap items-center justify-between gap-x-4">
          <span className="text-[0.98rem]"><b className="font-semibold">{chosen ? dayName(chosen.iso) : day === "before" ? "Earlier" : day === "after" ? "Later" : KIND[kind as Kind][0]}</b>
            <span className="text-vault-muted"> · {shownN === 0 ? "nothing promised" : `${shownN} promise${shownN === 1 ? "" : "s"}, ${formatTaka([...A, ...W, ...M].reduce((n, p) => n + p.amount, 0))}`}{cut && M.length > 0 && ` · ${cut.toLowerCase()}`}</span></span>
          <button type="button" onClick={() => { setDay(""); setKind(""); }} className="min-h-11 text-sm font-semibold text-vault-gold hover:text-vault-goldsoft">Show everything</button>
        </div>)}
      {W.length > 0 && <Section id="proposals" tone="muted" title="Waiting for the shop’s yes" count={W.length}><ProposalList rows={W} /></Section>}
      {(A.length > 0 || (!day && !kind)) && <Section id="confirmed" tone="info" title="Agreed dates" count={A.length}><ConfirmedCommitments rows={A} /></Section>}
      {M.length > 0 && (
        <Section id="missed" tone="stop" title="Date passed" count={day ? M.length : missedTotal} actions={cut ? <span className="text-[0.85rem] text-vault-muted">{cut}</span> : undefined}>
          <PromiseTable caption="Missed commitments">
            {M.map((p) => (
              <PromiseRow key={p.id} p={p} today={today} kind="missed" notes={p.marked ? <span className="block text-[0.85rem] text-vault-muted">Marked missed</span> : undefined}>
                {p.update && <PickButton id={p.id} label={`Update ${p.shopName} ${p.invoiceNumber}`}>Update</PickButton>}
                {p.followUp && <a href={`/dashboard/follow-up/${p.followUp}`} aria-label={`Follow up ${p.shopName} ${p.invoiceNumber}`} className={rowBtn}>Follow up</a>}
              </PromiseRow>))}
          </PromiseTable>
        </Section>)}
    </>
  );
}
