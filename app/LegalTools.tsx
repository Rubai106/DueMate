"use client";
import { useRef, useEffect, useState } from "react";
import { FIND_CSS, useFindMarks } from "./useFindMarks";
import { useSectionInView } from "./useSectionInView";

type Topic = { id: string; label: string };
const ring = "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent";

/** The list beside the text on a wide screen; the section being read is marked. */
export function LegalRail({ topics }: { topics: Topic[] }) {
  const now = useSectionInView(topics.map((t) => t.id));
  return <ul className="mt-2 border-l border-hairline">{topics.map((t) => <li key={t.id}><a href={`#${t.id}`} aria-current={now === t.id ? "true" : undefined} className={`-ml-px block border-l-2 py-1.5 pl-4 text-sm transition-colors hover:text-accent ${now === t.id ? "border-accent font-semibold text-accent" : "border-transparent text-muted"}`}>{t.label}</a></li>)}</ul>;
}

/** The same topics as chips that stay at the top of a phone. */
export function LegalChips({ topics }: { topics: Topic[] }) {
  const now = useSectionInView(topics.map((t) => t.id)), box = useRef<HTMLDivElement>(null);
  useEffect(() => { const el = box.current, a = el?.querySelector<HTMLElement>("[aria-current]"); if (el && a) el.scrollTo({ left: a.offsetLeft - 20 }); }, [now]);
  return (
    <nav aria-label="Topics" ref={box} className="sticky top-0 z-10 -mx-5 mt-6 flex gap-2 overflow-x-auto border-b border-hairline bg-surface px-5 py-2 [scrollbar-width:none] sm:-mx-8 sm:px-8 lg:hidden print:hidden">
      {topics.map((t) => <a key={t.id} href={`#${t.id}`} aria-current={now === t.id ? "true" : undefined} className={`inline-flex min-h-11 items-center whitespace-nowrap rounded-lg border px-3.5 text-[0.92rem] font-semibold ${ring} ${now === t.id ? "border-accent bg-accent-soft text-accent" : "border-hairline text-muted"}`}>{t.label}</a>)}
    </nav>
  );
}

/** Find words in the full text and step from one place to the next. */
export function LegalFind({ boxId }: { boxId: string }) {
  const box = useRef<HTMLElement | null>(null), [q, setQ] = useState("");
  useEffect(() => { box.current = document.getElementById(boxId); }, [boxId]);
  const { count, at, go } = useFindMarks(box, q), typed = q.trim().length > 1;
  const step = (by: 1 | -1, name: string, sign: string) => <button type="button" onClick={() => go(by)} disabled={!count} aria-label={name} className={`grid h-12 w-12 shrink-0 place-items-center rounded-lg border border-hairline text-lg text-accent hover:border-accent disabled:text-[#9db0a6] ${ring}`}>{sign}</button>;
  return (
    <form role="search" onSubmit={(e) => { e.preventDefault(); go(1); }} className="mt-4 print:hidden">
      <style>{FIND_CSS}</style>
      <div className="flex gap-2"><input type="search" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Find in the full text" placeholder="Find in the full text" className={`min-h-12 w-full min-w-0 rounded-lg border border-[#c9d3cd] bg-surface px-4 text-base text-ink focus:border-accent ${ring}`} />{step(-1, "Previous place", "↑")}{step(1, "Next place", "↓")}</div>
      <p role="status" className="!mt-1.5 min-h-6 text-sm text-muted">{!typed ? "" : count === 0 ? "These words are not in the text." : at < 0 ? `${count} place${count === 1 ? "" : "s"}. Press Enter to go to the first.` : `${at + 1} of ${count}`}</p>
    </form>
  );
}
