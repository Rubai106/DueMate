"use client";
import { FILL } from "./charts";
import type { Tone } from "./kit";

/** One slim bar of money, split by state. `of` is the full width: the bill's
 *  own amount, or the largest total on the page. The words beside it say the
 *  same, so the bar itself is hidden from screen readers. */
export default function MoneyBar({ parts, of, className = "h-2" }: { parts: [Tone, number][]; of: number; className?: string }) {
  return (
    <span aria-hidden="true" className={`flex gap-0.5 overflow-hidden rounded-full bg-[#e8eeeb] ${className}`}>
      {parts.map(([tone, n], k) => n > 0 && <span key={k} className={`bar-x h-full min-w-1 ${FILL[tone]}`} style={{ width: `${(n / Math.max(1, of)) * 100}%` }} />)}
    </span>
  );
}
