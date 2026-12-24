"use client";
import { useEffect, useState } from "react";
import { fmtMin } from "@/lib/contact-window";

const DAY = 1440;
const pct = (m: number) => `${(m / DAY) * 100}%`;

/** The day as one bar: the hours your team may contact shops, and the time
 *  now (Bangladesh time, from the server, then kept moving). `onHour` lets a
 *  tap on the bar move the nearest end; the two selects do the same. */
export default function HoursBar({ open, close, now, onHour }: { open: number; close: number; now: number; onHour?: (hour: number) => void }) {
  const [passed, setPassed] = useState(0);
  useEffect(() => { const from = Date.now(), t = setInterval(() => setPassed(Math.floor((Date.now() - from) / 60_000)), 15_000); return () => clearInterval(t); }, []);
  const t = (now + passed) % DAY, allDay = open === close;
  const inside = allDay || (open < close ? t >= open && t < close : t >= open || t < close);
  const parts = allDay ? [[0, DAY]] : open < close ? [[open, close]] : [[0, close], [open, DAY]];
  return (
    <span className="block w-full pt-6">
      <span className={`relative block h-9 rounded-lg bg-[#e8eeeb] ${onHour ? "cursor-pointer" : ""}`}
        onClick={onHour && ((e) => { const b = e.currentTarget.getBoundingClientRect(); onHour(Math.round(((e.clientX - b.left) / b.width) * 24)); })}>
        {parts.map(([a, b]) => <span key={a} aria-hidden="true" className="absolute inset-y-0 rounded-lg bg-[#0b7a54] transition-[left,width] duration-200" style={{ left: pct(a), width: pct(b - a) }} />)}
        <span aria-hidden="true" className="absolute -inset-y-1 w-[3px] -translate-x-1/2 rounded-full bg-vault-ink ring-2 ring-white" style={{ left: pct(t) }} />
        <span suppressHydrationWarning className="absolute -top-6 whitespace-nowrap text-[0.82rem] font-semibold tabular-nums" style={t > 1200 ? { right: `calc(${pct(DAY - t)} - 1.2rem)` } : { left: `max(0px, calc(${pct(t)} - 1.2rem))` }}>Now {fmtMin(t)}</span>
      </span>
      <span aria-hidden="true" className="mt-1.5 flex justify-between text-[0.82rem] tabular-nums text-vault-muted">{["00:00", "06:00", "12:00", "18:00", "24:00"].map((x) => <span key={x}>{x}</span>)}</span>
      <span className="mt-1 block text-[0.92rem]">{allDay ? "No daily limit is set." : inside ? <>Open until <b className="font-semibold tabular-nums">{fmtMin(close)}</b></> : <>Closed until <b className="font-semibold tabular-nums">{fmtMin(open)}</b></>}</span>
    </span>
  );
}
