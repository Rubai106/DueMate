"use client";
// v0.28.0 — date fields for plain GET forms on server-rendered pages (period
// and due-date filters). They hold their own state and post canonical
// YYYY-MM-DD under the same names as before, so every URL, bookmark, query
// parameter and export link keeps its meaning.
import { useState } from "react";
import DateInput from "./DateInput";
import { addDaysISO, dateProblem, isISODate, periodProblem } from "@/lib/date-input";
import { formatDateBD } from "@/lib/dates";
import { inputCls } from "@/lib/ui";

export function DateField({ name, label, defaultValue = "", min, max }: { name: string; label: string; defaultValue?: string; min?: string; max?: string }) {
  const [v, setV] = useState(defaultValue);
  return (
    <label className="block text-sm font-medium">{label}
      <DateInput name={name} value={v} onChange={setV} ariaLabel={label} className={inputCls + " mt-1"} min={min} max={max} quiet />
    </label>
  );
}

/** Start and end of a period. `strict` = close-out's rule: both required, start
 *  strictly before end, end not after today. `presets` fill both fields. */
export function DateRange({ from: f0, to: t0, today, fromLabel, toLabel, idPrefix, strict = false, presets = false, children }: {
  from: string; to: string; today: string; fromLabel: string; toLabel: string; idPrefix: string; strict?: boolean; presets?: boolean; children?: React.ReactNode;
}) {
  const [from, setFrom] = useState(f0), [to, setTo] = useState(t0);
  const max = strict ? today : undefined;
  const single = dateProblem(from, { max }) ?? dateProblem(to, { max });
  const problem = single ? null : strict ? (from && to ? periodProblem(from, to, today) : null)
    : isISODate(from) && isISODate(to) && from > to ? "The start date is after the end date." : null;
  const month = today.slice(0, 8) + "01", lastMonthEnd = addDaysISO(month, -1);
  const PRESETS: [string, string, string][] = [
    ["Last 7 days", addDaysISO(today, -7), today], ["Last 30 days", addDaysISO(today, -30), today],
    // Movements are counted after the opening date, so a calendar month opens
    // on the last day of the month before it.
    ["This month", lastMonthEnd, today], ["Last month", addDaysISO(lastMonthEnd.slice(0, 8) + "01", -1), lastMonthEnd],
  ];
  return (
    <div className="min-w-0">
      {presets && (
        <div role="group" aria-label="Quick periods" className="mb-3 flex flex-wrap gap-2">
          {PRESETS.map(([l, a, b]) => {
            const on = a === from && b === to;
            return <button key={l} type="button" aria-pressed={on} onClick={() => { setFrom(a); setTo(b); }}
              className={`min-h-10 rounded-full border px-3.5 text-sm font-medium transition-colors ${on ? "border-vault-gold bg-accent-soft text-vault-gold" : "border-hairline bg-surface text-vault-muted hover:border-vault-gold hover:text-vault-ink"}`}>{l}</button>;
          })}
        </div>
      )}
      <div className="flex flex-wrap items-start gap-3">
        <div className="w-full sm:w-52">
          <label htmlFor={`${idPrefix}-from`} className="mb-1 block text-sm font-medium">{fromLabel}</label>
          <DateInput id={`${idPrefix}-from`} name="from" value={from} onChange={setFrom} ariaLabel={fromLabel} className={inputCls} required={strict} max={max} describedBy={problem ? `${idPrefix}-err` : undefined} />
        </div>
        <span aria-hidden="true" className="hidden pt-9 text-vault-muted sm:block">→</span>
        <div className="w-full sm:w-52">
          <label htmlFor={`${idPrefix}-to`} className="mb-1 block text-sm font-medium">{toLabel}</label>
          <DateInput id={`${idPrefix}-to`} name="to" value={to} onChange={setTo} ariaLabel={toLabel} className={inputCls} required={strict} max={max} describedBy={problem ? `${idPrefix}-err` : undefined} />
        </div>
        {children && <div className="flex flex-wrap items-center gap-2 sm:pt-6">{children}</div>}
      </div>
      {problem && <p id={`${idPrefix}-err`} role="alert" className="mt-2 text-sm text-[#b3261e]">{problem}</p>}
      {!problem && !single && strict && isISODate(from) && isISODate(to) && <p className="sr-only" aria-live="polite">Period {formatDateBD(from)} to {formatDateBD(to)}</p>}
    </div>
  );
}
