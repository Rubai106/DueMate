"use client";
import { useState } from "react";
import { copyText } from "@/lib/clipboard";
import { FILL } from "../charts";
import type { Tone } from "../kit";

export interface Delivery { id: number; event: string; when: string; attempts: number; answer: string; status: "delivered" | "pending" | "failed" }
const SAY: Record<Delivery["status"], [string, Tone]> = { delivered: ["Delivered", "ok"], pending: ["Waiting", "warn"], failed: ["Failed", "stop"] };

/** The last events as squares, oldest first; choosing one says what happened. */
export function DeliveryStrip({ list }: { list: Delivery[] }) {
  const [on, setOn] = useState(list.length - 1), d = list[on];
  return (
    <div>
      <div className="flex flex-wrap gap-1.5">{list.map((x, k) => (
        <button key={x.id} type="button" aria-pressed={k === on} aria-label={`${x.event}, ${x.when}: ${SAY[x.status][0]}`} onClick={() => setOn(k)} onPointerEnter={() => setOn(k)}
          className={`grid h-11 w-11 place-items-center rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-vault-gold ${k === on ? "bg-[#e8eeeb]" : ""}`}><span aria-hidden="true" className={`h-7 w-7 rounded-md ${FILL[SAY[x.status][1]]}`} /></button>))}</div>
      {d && <dl aria-live="polite" className="mt-3 flex flex-wrap gap-x-10 gap-y-2 text-[0.95rem]">
        {[["Event", d.event], ["When", d.when], ["Result", SAY[d.status][0]], ["Tries", d.attempts], ["Answer", d.answer]].map(([k, v]) => <div key={k}><dt className="text-sm text-vault-muted">{k}</dt><dd className="font-semibold">{v}</dd></div>)}</dl>}
    </div>
  );
}

export function CopyBlock({ text }: { text: string }) {
  const [said, setSaid] = useState("");
  return (
    <div className="rounded-xl bg-accent-deep p-4 text-white">
      <pre className="overflow-x-auto whitespace-pre-wrap text-[0.85rem] leading-relaxed [overflow-wrap:anywhere]"><code>{text}</code></pre>
      <button type="button" onClick={() => copyText(text).then(() => setSaid("Copied"), () => setSaid("Not copied. Select the text and copy it."))} className="mt-3 inline-flex min-h-11 items-center rounded-lg border border-white/30 px-4 text-[0.92rem] font-semibold hover:border-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-sun">Copy request</button>
      <span role="status" className="ml-3 text-sm">{said}</span>
    </div>
  );
}
