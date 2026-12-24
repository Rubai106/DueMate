"use client";
import { useEffect, useId, useState, type ReactNode } from "react";
import { formatCount, formatTaka } from "@/lib/format";
import { inputCls } from "@/lib/ui";
import type { Tone } from "./kit";

// Small charts drawn with plain elements: no library. Every one answers to
// the pointer, the keyboard and a tap; the figure is always written as words
// too, so nothing depends on colour or on hovering. One colour, one meaning:
// ok received, warn late or waiting, info an agreed date, stop a problem.
export const FILL: Record<Tone, string> = { ok: "bg-[#0b7a54]", warn: "bg-[#e0a21b]", info: "bg-[#5b86d0]", stop: "bg-[#d9604f]", muted: "bg-[#b7c3bd]" };

export interface Bar { key: string; /** Short name under the bar. */ label: string; /** Full name in the readout, e.g. "Thu, 24 Dec". */ name: string; value: number; tone?: Tone; note?: string; href?: string; /** Name this one under the axis even when bars are many. */ mark?: boolean }

/** Bars over time or by group. The line above says the total, or the bar under
 *  the pointer. `money` writes taka; otherwise a plain number and `unit`. */
export function Bars({ bars, title, total, tone = "ok", money = true, unit = "", height = 120, empty = "Nothing to show yet." }: {
  bars: Bar[]; title: string; total?: string; /** "part": the colour of this part of the site, for counts that are neither good nor bad. */ tone?: Tone | "part"; money?: boolean; unit?: string; height?: number; empty?: string;
}) {
  const [on, setOn] = useState<number | null>(null);
  const max = Math.max(0, ...bars.map((b) => b.value)), sum = bars.reduce((n, b) => n + b.value, 0);
  const say = (n: number) => (money ? formatTaka(n) : `${n}${unit && ` ${unit}${n === 1 ? "" : "s"}`}`), b = on === null ? null : bars[on];
  const every = Math.max(1, Math.ceil(bars.length / 7));
  return (
    <figure className="min-w-0">
      <figcaption className="flex min-h-[3.4rem] flex-col justify-end">
        <span className="text-sm text-vault-muted">{b ? b.name : title}</span>
        <span className="font-mono text-[1.45rem] font-bold leading-tight tracking-[-0.03em] tabular-nums">{b ? say(b.value) : total ?? say(sum)}{b?.note && <span className="ml-2 font-vault text-sm font-normal tracking-normal text-vault-muted">{b.note}</span>}</span>
      </figcaption>
      {max === 0 ? <p className="mt-3 rounded-xl bg-[#f3f7f5] px-4 py-6 text-center text-sm text-vault-muted">{empty}</p> : (
        <div className="mt-3" onPointerLeave={() => setOn(null)}>
          <div className="flex items-stretch gap-[2px] border-b border-hairline" style={{ height }}>
            {bars.map((x, k) => {
              const Tag = x.href ? "a" : "button";
              return (
                <Tag key={x.key} {...(x.href ? { href: x.href } : { type: "button" as const })} aria-label={`${x.name}: ${say(x.value)}${x.note ? `, ${x.note}` : ""}`} onPointerEnter={() => setOn(k)} onFocus={() => setOn(k)} onBlur={() => setOn(null)} onClick={() => setOn(k)}
                  className="group flex !min-h-0 min-w-0 flex-1 items-end justify-center rounded-t-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-vault-gold">
                  <span className={`bar w-full max-w-7 rounded-t ${x.value > 0 ? x.tone || tone !== "part" ? FILL[x.tone ?? (tone as Tone)] : "bg-[var(--hue)]" : "bg-hairline"} ${on !== null && on !== k ? "opacity-40" : ""}`} style={{ height: x.value > 0 ? `max(4px, ${(x.value / max) * 100}%)` : 2 }} />
                </Tag>
              );
            })}
          </div>
          <div aria-hidden="true" className="mt-1.5 flex gap-[2px] text-center text-[0.72rem] text-vault-muted">
            {bars.map((x, k) => <span key={x.key} className={`min-w-0 flex-1 whitespace-nowrap ${on === k ? "font-semibold text-vault-ink" : ""}`}>{x.mark || (bars.length <= 8) || (k % every === 0 && !bars.some((y) => y.mark)) ? x.label : ""}</span>)}
          </div>
        </div>
      )}
    </figure>
  );
}

export interface Part { key: string; label: string; value: number; tone: Tone; href?: string; note?: ReactNode }
/** One total split into parts: a bar, and the same parts as lines. Pointing at
 *  either one picks out the other. */
export function Split({ parts, big = false }: { parts: Part[]; big?: boolean }) {
  const [on, setOn] = useState<string | null>(null);
  const all = parts.reduce((n, p) => n + p.value, 0), shown = parts.filter((p) => p.value > 0);
  return (
    <div onPointerLeave={() => setOn(null)}>
      <div aria-hidden="true" className={`flex gap-0.5 overflow-hidden rounded-full ${big ? "h-5" : "h-3"}`}>
        {shown.map((p) => <span key={p.key} onPointerEnter={() => setOn(p.key)} className={`bar-x h-full min-w-1.5 transition-opacity ${FILL[p.tone]} ${on && on !== p.key ? "opacity-35" : ""}`} style={{ width: `${(p.value / Math.max(1, all)) * 100}%` }} />)}
      </div>
      <ul className={`mt-2 ${big ? "grid gap-x-8 sm:grid-cols-2 lg:grid-cols-3" : ""}`}>
        {parts.map((p) => {
          const line = <><span aria-hidden="true" className={`h-2.5 w-2.5 shrink-0 rounded-full ${FILL[p.tone]}`} /><span className="min-w-0 flex-1">{p.label}{p.note && <span className="block text-xs text-vault-muted">{p.note}</span>}</span>
            <span className="whitespace-nowrap font-mono font-semibold tabular-nums">{formatTaka(p.value)}</span></>;
          const cls = `flex min-h-11 items-center gap-2.5 rounded-md text-[0.92rem] transition-colors ${on === p.key ? "text-vault-gold" : ""}`;
          return <li key={p.key} onPointerEnter={() => setOn(p.key)}>{p.href ? <a href={p.href} onFocus={() => setOn(p.key)} className={`${cls} hover:text-vault-gold`}>{line}</a> : <span className={cls}>{line}</span>}</li>;
        })}
      </ul>
    </div>
  );
}

export interface DayItem { key: string; title: string; sub?: string; amount: number; href: string; tone: Tone }
export interface Day { iso: string; weekday: string; day: string; name: string; items: DayItem[] }
/** The coming days side by side. Each shows what is expected; choosing one
 *  opens its list below. It starts on the first day that has something. */
export function DayStrip({ days, empty = "Nothing on this day." }: { days: Day[]; empty?: string }) {
  const first = Math.max(0, days.findIndex((d) => d.items.length)), [on, setOn] = useState(first), id = useId(), d = days[on];
  if (!d) return null;
  const sum = (x: Day) => x.items.reduce((n, i) => n + i.amount, 0);
  return (
    <div>
      <div role="tablist" aria-label="Choose a day" className="-mx-1 flex gap-1.5 overflow-x-auto px-1 pb-1 [scrollbar-width:thin]"
        onKeyDown={(e) => { const k = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0; if (k) { e.preventDefault(); const n = (on + k + days.length) % days.length; setOn(n); document.getElementById(`${id}-${n}`)?.focus(); } }}>
        {days.map((x, k) => (
          <button key={x.iso} id={`${id}-${k}`} type="button" role="tab" aria-selected={k === on} aria-controls={`${id}-p`} tabIndex={k === on ? 0 : -1} onClick={() => setOn(k)} aria-label={`${x.name}: ${x.items.length ? `${x.items.length}, ${formatTaka(sum(x))}` : "nothing"}`}
            className={`flex min-w-[4.6rem] flex-1 flex-col items-start rounded-xl border px-2.5 py-2 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-vault-gold ${k === on ? "border-accent-deep bg-accent-deep text-white" : x.items.length ? "border-[#cfdcef] bg-[#f1f6fd] hover:border-[#5b86d0]" : "border-hairline text-vault-muted hover:border-vault-gold"}`}>
            <span className={`text-xs ${k === on ? "text-white/75" : "text-vault-muted"}`}>{x.weekday}</span>
            <span className="text-[1.15rem] font-bold leading-tight">{x.day}</span>
            <span className={`mt-1 whitespace-nowrap font-mono text-[0.78rem] font-semibold tabular-nums ${k === on ? "text-accent-sun" : x.items.length ? "text-[#24466b]" : ""}`}>{x.items.length ? formatTaka(sum(x)) : "—"}</span>
          </button>
        ))}
      </div>
      <div id={`${id}-p`} role="tabpanel" aria-label={d.name} className="mt-2">
        {d.items.length ? <ul className="divide-y divide-hairline">{d.items.map((i) => (
          <li key={i.key}><a href={i.href} className="flex min-h-14 items-center gap-3 py-2 hover:text-vault-gold"><span aria-hidden="true" className={`h-2.5 w-2.5 shrink-0 rounded-full ${FILL[i.tone]}`} />
            <span className="min-w-0 flex-1"><span className="block font-semibold">{i.title}</span>{i.sub && <span className="block text-sm text-vault-muted">{i.sub}</span>}</span><span className="whitespace-nowrap font-mono font-semibold tabular-nums">{formatTaka(i.amount)}</span></a></li>))}</ul>
          : <p className="py-4 text-[0.95rem] text-vault-muted">{empty}</p>}
      </div>
    </div>
  );
}

/** How much of a limit is used. */
export function Meter({ label, value, max, say }: { label: string; value: number; max: number | null; say?: string }) {
  const part = max ? Math.min(1, value / max) : 0;
  return (
    <div>
      <div className="flex items-baseline justify-between gap-3 text-[0.95rem]"><span className="font-medium">{label}</span><span className="font-mono tabular-nums"><b className="font-bold">{formatCount(value)}</b><span className="text-vault-muted">{max ? ` of ${formatCount(max)}` : say ? ` ${say}` : ""}</span></span></div>
      {max !== null && <div role="meter" aria-label={label} aria-valuemin={0} aria-valuemax={max} aria-valuenow={Math.min(value, max)} className="mt-1.5 h-2 overflow-hidden rounded-full bg-[#e8eeeb]"><div className={`bar-x h-full rounded-full ${part >= 0.9 ? FILL.warn : FILL.ok}`} style={{ width: `${Math.max(part * 100, value > 0 ? 2 : 0)}%` }} /></div>}
    </div>
  );
}

/** Narrow a list on the page while typing. Rows carry data-find="words"; the
 *  list itself stays as the server wrote it. Only for lists that are complete
 *  on the page: a list that continues on other pages needs its own search. */
export function QuickFilter({ list, label, placeholder, noun = "row" }: { list: string; label: string; placeholder?: string; noun?: string }) {
  const [text, setText] = useState(""), [left, setLeft] = useState<number | null>(null);
  useEffect(() => {
    const q = text.normalize("NFC").trim().toLowerCase(), rows = [...document.querySelectorAll<HTMLElement>(`#${list} [data-find]`)];
    let n = 0;
    for (const r of rows) { const yes = !q || (r.dataset.find ?? "").toLowerCase().includes(q); r.hidden = !yes; if (yes) n++; }
    setLeft(q ? n : null);
  });
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
      <input type="search" value={text} onChange={(e) => setText(e.target.value)} aria-label={label} placeholder={placeholder ?? label} className={`${inputCls} min-h-11 sm:!w-72`} />
      <span role="status" className="text-sm text-vault-muted">{left === null ? "" : left === 0 ? `No ${noun} matches` : `${left} ${noun}${left === 1 ? "" : "s"}`}</span>
    </div>
  );
}

/** Panels that share one place: choose what to look at. All panels are on the
 *  page (search and print can reach them); #id in the address opens one. */
export function Tabs({ tabs, label }: { tabs: { id: string; label: string; count?: number; content: ReactNode }[]; label: string }) {
  const [on, setOn] = useState(tabs[0]?.id);
  useEffect(() => {
    const read = () => { const h = location.hash.slice(1), t = tabs.find((x) => x.id === h || (h && document.getElementById(`tab-${x.id}`)?.querySelector(`#${CSS.escape(h)}`))); if (t) { setOn(t.id); setTimeout(() => document.getElementById(h)?.scrollIntoView({ block: "nearest" })); } };
    read(); window.addEventListener("hashchange", read); return () => window.removeEventListener("hashchange", read);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return (
    <div>
      <div role="tablist" aria-label={label} className="flex gap-1 overflow-x-auto border-b border-hairline [scrollbar-width:none]"
        onKeyDown={(e) => { const k = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0; if (k) { e.preventDefault(); const n = tabs[(tabs.findIndex((t) => t.id === on) + k + tabs.length) % tabs.length].id; setOn(n); document.getElementById(`tabof-${n}`)?.focus(); } }}>
        {tabs.map((t) => (
          <button key={t.id} id={`tabof-${t.id}`} type="button" role="tab" aria-selected={on === t.id} aria-controls={`tab-${t.id}`} tabIndex={on === t.id ? 0 : -1} onClick={() => { setOn(t.id); history.replaceState(null, "", `#${t.id}`); }}
            className={`-mb-px inline-flex min-h-12 items-center gap-1.5 whitespace-nowrap border-b-2 px-3 text-[0.95rem] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-vault-gold ${on === t.id ? "border-vault-gold font-semibold text-vault-gold" : "border-transparent font-medium text-vault-muted hover:text-vault-ink"}`}>
            {t.label}{t.count !== undefined && <span className="text-sm font-normal tabular-nums">{t.count}</span>}</button>
        ))}
      </div>
      {tabs.map((t) => <div key={t.id} id={`tab-${t.id}`} role="tabpanel" aria-labelledby={`tabof-${t.id}`} hidden={on !== t.id} className="pt-5 print:!block">{t.content}</div>)}
    </div>
  );
}
