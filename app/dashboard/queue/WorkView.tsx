"use client";
import { useEffect, useState, useTransition, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import type { WorkGroup } from "@/lib/worklist";
import type { Tone } from "../kit";

export type Show = WorkGroup | "all";
export interface Choice { key: Show; label: string; count: number; note: string; tone: Tone; href: string }

const BOX: Record<Tone, string> = {
  ok: "border-[#cfe8da] bg-[#eef8f2] text-[#0a6646]", info: "border-[#cfdcef] bg-[#f1f6fd] text-[#24466b]", stop: "border-[#f3cfc9] bg-[#fdf3f1] text-[#a1261b]",
  warn: "border-[#f0dfae] bg-[#fff8e4] text-[#8a5200]", muted: "border-hairline bg-surface text-vault-ink",
};

/** The figures are the choices: press one and only that list stays. When every
 *  bill is on the page (`whole`) this is instant, and typing in the search box
 *  looks through all the lists at once; otherwise the server sends the list. */
export default function WorkView({ choices, show, searching, whole, children }: { choices: Choice[]; show: Show; /** The list is a search result: no single list is chosen. */ searching: boolean; whole: boolean; children: ReactNode }) {
  const [on, setOn] = useState(show), [typing, setTyping] = useState(false), [busy, start] = useTransition(), router = useRouter();
  useEffect(() => setOn(show), [show]);
  const pick = (e: React.MouseEvent, c: Choice) => {
    if (e.button || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    e.preventDefault(); setOn(c.key);
    if (whole) window.history.replaceState(null, "", c.href); else start(() => router.push(c.href, { scroll: false }));
  };
  const only = !whole || typing || on === "all" ? "" : { now: "[&_[data-group]:not([data-group=now])]:hidden", waiting: "[&_[data-group]:not([data-group=waiting])]:hidden", blocked: "[&_[data-group]:not([data-group=blocked])]:hidden" }[on];
  const none = whole && !typing && !searching && choices.find((c) => c.key === on)?.count === 0;
  return (
    <>
      <nav aria-label="Choose a list" className="mt-5 grid grid-cols-2 gap-3 lg:grid-cols-4">
        {choices.map((c) => {
          const sel = on === c.key && !typing && !searching;
          return (
            <a key={c.key} href={c.href} aria-current={sel ? "true" : undefined} onClick={(e) => pick(e, c)}
              className={`flex min-w-0 flex-col rounded-2xl border px-4 py-3.5 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-vault-gold focus-visible:ring-offset-2 sm:px-5 ${sel ? "border-accent-deep bg-accent-deep text-white" : `${BOX[c.count ? c.tone : "muted"]} hover:border-vault-gold`}`}>
              <span className={`font-mono text-[1.75rem] font-bold leading-tight tracking-[-0.03em] tabular-nums ${sel ? "text-accent-sun" : ""}`}>{c.count}</span>
              <span className={`text-[0.95rem] font-semibold ${sel ? "" : "text-vault-ink"}`}>{c.label}</span>
              <span className={`text-[0.82rem] tabular-nums ${sel ? "text-white/80" : "text-vault-muted"}`}>{c.note}</span>
            </a>
          );
        })}
      </nav>
      {/* A list whose rows are all filtered out goes with its heading. */}
      <div aria-busy={busy} onInput={(e) => { const t = e.target as HTMLInputElement; if (whole && t.type === "search") setTyping(!!t.value.trim()); }}
        className={`transition-opacity [&_[data-group]:not(:has([data-find]:not([hidden])))]:hidden ${busy ? "opacity-50" : ""} ${only}`}>{children}</div>
      {none && <p role="status" className="mt-6 rounded-2xl border border-hairline px-5 py-8 text-[0.95rem]">Nothing in this list. <button type="button" onClick={() => setOn("all")} className="min-h-11 font-semibold text-vault-gold hover:text-vault-goldsoft">See all unpaid bills</button></p>}
    </>
  );
}
