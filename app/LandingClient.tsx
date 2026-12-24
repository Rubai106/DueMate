"use client";

// The parts of the home page people can press: a day seen by each person, and
// the plan for a number of shops. Without JavaScript every panel is shown and
// the plans are a plain list (see the <noscript> style in Landing.tsx).
import { inputCls } from "@/lib/ui";
import { useId, useState } from "react";
import { Chip } from "./dashboard/kit";
import { tabKeys } from "./SampleBill";
import { formatTaka } from "@/lib/format";
import type { LandingCopy, ScreenCopy } from "@/lib/landing-copy";

/** A piece of the product, drawn in HTML so it stays sharp. It shows a state
 *  and holds no buttons, so nothing in it looks pressable and is not. */
export function Screen({ s, word }: { s: ScreenCopy; word: string }) {
  return (
    <div lang={s.lang} className="overflow-hidden rounded-xl border border-hairline bg-surface text-ink">
      <p className="flex items-center justify-between gap-3 border-b border-hairline bg-paper px-4 py-2.5 text-sm sm:px-5"><b className="font-bold">{s.title}</b><span className="shrink-0 text-muted">{word}</span></p>
      <ul className="divide-y divide-hairline">
        {s.rows.map((r) => (
          <li key={r.name} className="flex min-h-[3.75rem] items-center justify-between gap-3 px-4 py-2 sm:px-5">
            <span className="min-w-0 font-semibold leading-snug">{r.name}{r.note && <span className="block text-sm font-normal text-muted">{r.note}</span>}</span>
            <span className="shrink-0 text-right"><b className="block font-bold tabular-nums">{r.amount}</b>{r.chip && <span className="mt-1 block"><Chip tone={r.tone}>{r.chip}</Chip></span>}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** Each person in the day keeps one colour. */
const WHO = ["retailers", "follow-up", "agreements", "money"];

export function DayTabs({ t, word }: { t: LandingCopy["day"]; word: string }) {
  const [on, setOn] = useState(0), id = useId();
  return (
    <div className="mt-5 min-[901px]:mt-8">
      <div role="tablist" aria-label={t.title} className="js-only grid grid-cols-2 gap-2 min-[901px]:grid-cols-4" onKeyDown={tabKeys(id, on, t.items.length, setOn)}>
        {t.items.map((d, i) => (
          <button key={d.who} id={`${id}-${i}`} data-part={WHO[i]} type="button" role="tab" aria-selected={on === i} aria-controls={`${id}-p${i}`} tabIndex={on === i ? 0 : -1} onClick={() => setOn(i)}
            className={`min-h-16 rounded-lg border px-4 py-2.5 text-left leading-tight transition-colors ${on === i ? "border-[var(--hue)] bg-[var(--hue)] text-white" : "border-hairline bg-surface text-ink hover:border-[var(--hue)] hover:text-[var(--hue)]"}`}>
            <span className={`block text-sm ${on === i ? "text-white/90" : "text-muted"}`}>{d.when}</span><b className="mt-0.5 block text-[1.1rem] font-bold">{d.who}</b>
          </button>
        ))}
      </div>
      {t.items.map((d, i) => (
        <div key={d.who} data-part={WHO[i]} role="tabpanel" id={`${id}-p${i}`} aria-labelledby={`${id}-${i}`} hidden={on !== i} className="js-panel">
          <div className="grid items-start gap-x-14 gap-y-6 pt-6 min-[901px]:grid-cols-2 min-[901px]:pt-9">
            <div>
              <h3 className="max-w-[26ch] text-[1.4rem] font-bold leading-snug tracking-[-0.02em] text-ink"><span className="sr-only">{d.who}: </span>{d.text}</h3>
              <ul className="mt-3 grid gap-2 text-[1.02rem] min-[901px]:mt-4 min-[901px]:gap-2.5">{d.points.map((p) => <li key={p} className="flex gap-3"><span aria-hidden="true" className="font-bold text-[var(--hue)]">✓</span>{p}</li>)}</ul>
            </div>
            <Screen s={d.screen} word={word} />
          </div>
        </div>
      ))}
    </div>
  );
}

// The same limits and planned prices as the plans the product applies.
const PLANS = [{ max: 20, fee: 0 }, { max: 75, fee: 750 }, { max: 250, fee: 1500 }, { max: 750, fee: 3500 }];
// Where the slider stops: small steps for small businesses, larger ones after.
const STOPS = [1, 5, 10, 15, 20, 25, 30, 40, 50, 60, 75, 100, 125, 150, 200, 250, 300, 400, 500, 600, 750];
const digits = (v: string) => v.replace(/[০-৯]/g, (d) => String("০১২৩৪৫৬৭৮৯".indexOf(d))).replace(/\D/g, "").slice(0, 4);

export function PlanPicker({ t }: { t: LandingCopy["plans"] }) {
  const [text, setText] = useState("40"), id = useId();
  const shops = Number(text), pick = shops > 0 ? PLANS.findIndex((p) => shops <= p.max) : -1;
  const stop = STOPS.reduce((best, s, i) => (Math.abs(s - shops) < Math.abs(STOPS[best] - shops) ? i : best), 0);
  const say = !shops ? "" : pick === -1 ? t.tooMany : pick === 0 ? t.trialFits
    : t.planFits.replace("{plan}", t.items[pick].name).replace("{price}", formatTaka(PLANS[pick].fee)).replace("{each}", formatTaka(Math.round(PLANS[pick].fee / shops)));
  return (
    <div className="mt-5 min-[901px]:mt-7">
      <div className="js-only grid gap-x-10 gap-y-3 rounded-xl bg-paper p-4 sm:p-6 min-[901px]:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)] min-[901px]:items-center">
        <div>
          <label htmlFor={`${id}-n`} className="font-semibold text-ink">{t.ask}</label>
          <div className="mt-2.5 flex items-center gap-4">
            <input id={`${id}-n`} type="text" inputMode="numeric" autoComplete="off" value={text} onChange={(e) => setText(digits(e.target.value))} className={`${inputCls} !w-20 text-center !text-[1.2rem] font-bold tabular-nums`} />
            <input type="range" aria-label={t.ask} aria-valuetext={`${shops} ${t.shops}`} min={0} max={STOPS.length - 1} value={stop} onChange={(e) => setText(String(STOPS[Number(e.target.value)]))} className="h-11 min-w-0 flex-1 cursor-pointer accent-[#0b7a54]" />
          </div>
        </div>
        <p aria-live="polite" className="min-h-[4.5rem] text-[1.05rem] leading-normal text-ink min-[901px]:min-h-0">{say}</p>
      </div>
      <ul className="mt-3 grid gap-2 min-[901px]:mt-4 min-[901px]:grid-cols-4 min-[901px]:gap-3">
        {t.items.map((p, i) => {
          const on = i === pick;
          return (
            <li key={p.name}>
              <button type="button" aria-pressed={on} onClick={() => setText(String(PLANS[i].max))}
                className={`grid h-full w-full grid-cols-[minmax(0,1fr)_auto] gap-x-4 rounded-xl border px-4 py-3 text-left transition-colors min-[901px]:flex min-[901px]:flex-col min-[901px]:p-6 ${on ? "border-accent bg-accent text-white" : "border-hairline bg-surface hover:border-accent"}`}>
                <span className={`flex min-h-6 items-center justify-between gap-3 text-[1.1rem] font-bold min-[901px]:w-full ${on ? "" : "text-ink"}`}>{p.name}{on && <span className="rounded-md bg-accent-sun px-2 py-0.5 text-xs font-bold text-accent-deep">{t.fits}</span>}</span>
                <span className={`max-[900px]:text-right ${on ? "" : "text-ink"}`}><b className="text-[1.7rem] font-extrabold leading-tight tracking-[-0.03em] tabular-nums min-[901px]:text-[2.3rem]">{formatTaka(PLANS[i].fee)}</b>{i > 0 && <span className={`ml-1.5 text-sm ${on ? "text-white/85" : "text-muted"}`}>{t.month}</span>}</span>
                <span className="mt-0.5 text-sm leading-relaxed max-[900px]:col-span-2 min-[901px]:mt-3 min-[901px]:text-[0.95rem]">{p.points.map((x, k) => <span key={x} className="min-[901px]:block">{k > 0 && <span className="min-[901px]:hidden"> · </span>}{x}</span>)}</span>
              </button>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
