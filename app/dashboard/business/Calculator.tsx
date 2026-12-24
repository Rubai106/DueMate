"use client";
import { useState } from "react";
import { roi } from "@/lib/roi";
import { formatTaka } from "@/lib/format";
import { inputCls } from "@/lib/ui";
import { Disclosure } from "../kit";

type Key = "staff" | "hours" | "rate" | "reduction" | "price" | "other";
const MAIN: [Key, string, number, number][] = [["staff", "People who follow up", 20, 1], ["hours", "Hours each, a month", 200, 5], ["rate", "Cost an hour (৳)", 1000, 10], ["reduction", "Time you expect to save (%)", 100, 5]];
const NAME: Record<string, string> = { staff: "people", hoursPerMonth: "hours", costPerHour: "cost an hour", otherCost: "other monthly cost", subscription: "subscription" };

/** What the time spent on follow-up costs, and the most a subscription could
 *  cost before it is not worth it. The visitor's own assumptions, worked out
 *  as the sliders move; nothing is sent or saved. */
export default function Calculator({ start }: { start: Record<Key, string> }) {
  const [v, setV] = useState(start);
  const set = (k: Key, x: string) => setV((o) => ({ ...o, [k]: x }));
  const reductionPct = Number(v.reduction);
  const sim = roi({ staff: Number(v.staff), hoursPerMonth: Number(v.hours), costPerHour: Number(v.rate), reductionPct, subscription: v.price === "" ? null : Number(v.price), otherCost: Number(v.other) });
  return (
    <div className="grid gap-x-12 gap-y-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,24rem)]">
      <div className="order-1 grid content-start gap-5 max-lg:order-2">
        {MAIN.map(([k, label, max, step]) => (
          <div key={k} className="grid grid-cols-[minmax(0,1fr)_6.5rem] items-center gap-x-4">
            <span aria-hidden="true" className="col-span-2 mb-0.5 text-[0.95rem] font-medium">{label}</span>
            <input type="range" aria-label={`${label}, slider`} min={0} max={max} step={step} value={Math.min(max, Math.max(0, Number(v[k]) || 0))} onChange={(e) => set(k, e.target.value)} className="h-11 w-full cursor-pointer accent-vault-gold" />
            <input type="number" aria-label={label} min={0} max={k === "reduction" ? 100 : undefined} inputMode="numeric" value={v[k]} onChange={(e) => set(k, e.target.value)} className={inputCls + " text-right tabular-nums"} />
          </div>
        ))}
        <Disclosure summary="Add other costs">
          <div className="grid gap-3 text-vault-ink sm:grid-cols-2">
            {([["price", "Subscription a month (৳)"], ["other", "Other cost a month (৳)"]] as [Key, string][]).map(([k, label]) => (
              <label key={k} className="text-[0.95rem] font-medium">{label}<input type="number" min={0} inputMode="numeric" value={v[k]} onChange={(e) => set(k, e.target.value)} className={inputCls + " mt-1 font-normal tabular-nums"} /></label>))}
          </div>
        </Disclosure>
      </div>
      <div aria-live="polite" className="order-2 self-start rounded-2xl border border-hairline bg-surface p-5 max-lg:sticky max-lg:top-2 max-lg:z-10 max-lg:order-1 max-sm:p-4">
        <p className="text-sm text-vault-muted">Worth paying, at most</p>
        <p className="text-[1.75rem] font-bold leading-tight tracking-[-0.03em] tabular-nums max-sm:text-[1.45rem]">{formatTaka(sim.breakEvenSubscription)}<span className="text-sm font-normal tracking-normal text-vault-muted"> a month</span></p>
        <div aria-hidden="true" className="mt-4 h-6 overflow-hidden rounded-lg bg-[#cfe0d8] max-sm:mt-2 max-sm:h-3"><div className="h-full rounded-lg bg-accent transition-[width] duration-200" style={{ width: `${sim.labour > 0 ? sim.effectiveReductionPct : 0}%` }} /></div>
        <dl className="mt-3 grid gap-1.5 text-[0.95rem] max-sm:mt-2 max-sm:text-sm">
          {([["bg-[#cfe0d8]", "Follow-up time costs", sim.labour], ["bg-accent", "Time saved is worth", sim.potentialSaving], ...(sim.netAtSubscription !== null ? [["", "Left after the subscription", sim.netAtSubscription]] : [])] as [string, string, number][]).map(([fill, k, n]) => (
            <div key={k} className="flex items-center gap-2.5"><dt className="flex items-center gap-2.5 text-vault-muted"><span aria-hidden="true" className={`h-2.5 w-2.5 rounded-full ${fill}`} />{k}</dt><dd className="ml-auto font-semibold tabular-nums">{formatTaka(n)}</dd></div>))}
        </dl>
      </div>
      <div className="order-3 lg:col-span-2">
        {sim.invalidInputs.length > 0 && <p role="alert" className="mb-3 rounded-lg border border-[#f0c1ba] bg-[#fdf1ef] px-3 py-2 text-sm text-[#7c1f15]">These cannot be negative: {sim.invalidInputs.map((k) => NAME[k] ?? k).join(", ")}. They were counted as 0. Enter 0 or more.</p>}
        {sim.reductionClamped && <p role="note" className="mb-3 rounded-lg border border-[#ecd894] bg-[#fdf6e2] px-3 py-2 text-sm text-[#5c4200]">You entered {reductionPct}% time saved, counted as {sim.effectiveReductionPct}%: saved time cannot be {reductionPct > 100 ? "more than all the follow-up time there is" : "negative"}.</p>}
        <p className="text-sm text-vault-muted">{sim.label}</p>
      </div>
    </div>
  );
}
