"use client";
import { inputCls } from "@/lib/ui";
import { useEffect, useState, type ReactNode } from "react";
import type { HelpSection } from "@/lib/help-copy";

// The help page as one question at a time: say who you are, or type a word, and
// the answer opens beside the question (under it on a phone). The address keeps
// the open question (#money-1), so an answer can be sent to someone.
const GROUPS = [["owner", "Owner", "মালিক", ["start", "money"]], ["team", "Staff and SR", "কর্মী ও এসআর", ["team"]], ["retailer", "Shopkeeper", "দোকানদার", ["retailer"]], ["password", "Password", "পাসওয়ার্ড", ["password"]]] as const;
const S = {
  en: { find: "Search help", hint: "For example: cash, link, password", who: "Who are you?", open: "Open this screen", none: "No answer has these words.", clear: "Clear search", ask: "Contact support", one: "answer", many: "answers", steps: "Steps", wait: "Reported: waiting", yes: "Confirmed: balance goes down" },
  bn: { find: "সাহায্য খুঁজুন", hint: "যেমন: নগদ, লিংক, পাসওয়ার্ড", who: "আপনি কে?", open: "এই পাতাটি খুলুন", none: "এই কথায় কোনো উত্তর নেই।", clear: "মুছে ফেলুন", ask: "সাপোর্টে যোগাযোগ", one: "টি উত্তর", many: "টি উত্তর", steps: "ধাপ", wait: "জানানো হয়েছে: অপেক্ষায়", yes: "নিশ্চিত: বাকি কমেছে" },
};
// Words that are on DueMate's own buttons and menus, drawn as such.
const SCREEN = /(Make a one-time link and send on WhatsApp|Daily totals & export|Add or import|Reset password|Cash received|Record visit|Report cash|Copy link|Follow-up|Retailers|Statement|Payments|Settings|Contact(?! support)|Confirm|Money|Team)(?![a-z’])/g;
const norm = (s: string) => s.normalize("NFC").toLowerCase();

function mark(text: string, q: string): ReactNode {
  if (!q) return text;
  const k = norm(text).indexOf(q);
  return k < 0 ? text : <>{text.slice(0, k)}<mark className="rounded-sm bg-[#fbf1d3] text-inherit">{text.slice(k, k + q.length)}</mark>{text.slice(k + q.length)}</>;
}
const step = (text: string, q: string) => text.split(SCREEN).map((x, k) => (k % 2 ? <span key={k} className="mx-px inline-block rounded-md border border-[#c9d3cd] bg-paper px-1.5 text-[0.92em] font-semibold leading-[1.5]">{x}</span> : <span key={k}>{mark(x, q)}</span>));

export default function HelpFinder({ sections, screens, lang }: { sections: HelpSection[]; screens: Record<string, (string | null)[]>; lang: "en" | "bn" }) {
  const t = S[lang], bn = lang === "bn";
  const [who, setWho] = useState<string>("owner"), [text, setText] = useState(""), [pick, setPick] = useState<string | null>("start-0");
  const all = sections.flatMap((s) => s.items.map((it, k) => ({ ...it, id: `${s.id}-${k}`, sec: s.id, part: s.title, group: GROUPS.find((g) => (g[3] as readonly string[]).includes(s.id))?.[0] ?? "owner", href: screens[s.id]?.[k] ?? null })));
  const q = norm(text).trim(), shown = q ? all.filter((a) => q.split(/\s+/).every((x) => norm([a.q, ...a.steps].join(" ")).includes(x))) : all.filter((a) => a.group === who);
  const open = shown.find((a) => a.id === pick) ?? null, beside = open ?? shown[0] ?? null;

  useEffect(() => {
    const read = () => { const h = location.hash.slice(1), sec = h.replace(/-\d+$/, ""), g = GROUPS.find((x) => x[0] === h || (x[3] as readonly string[]).includes(sec)); if (!g) return; setText(""); setWho(g[0]); setPick(/-\d+$/.test(h) ? h : `${g[3][0] === sec || g[0] === h ? g[3][0] : sec}-0`); };
    read(); window.addEventListener("hashchange", read); return () => window.removeEventListener("hashchange", read);
  }, []);
  const keep = (h: string) => history.replaceState(null, "", `#${h}`);

  const answer = (a: (typeof all)[number]) => (
    <>
      <ol aria-label={t.steps}>
        {a.steps.map((x, k) => (
          <li key={x} className="relative flex gap-3.5 pb-5 last:pb-0">
            {k < a.steps.length - 1 && <span aria-hidden="true" className="absolute bottom-0 left-[0.9rem] top-7 w-px bg-hairline" />}
            <span aria-hidden="true" className="grid h-[1.85rem] w-[1.85rem] shrink-0 place-items-center rounded-full border border-[#a9d8c3] bg-[#edf8f2] text-sm font-bold tabular-nums text-accent">{bn ? "০১২৩৪৫৬৭৮৯"[k + 1] : k + 1}</span>
            <p className="min-w-0 pt-0.5 leading-[1.65]">{step(x, q)}</p>
          </li>
        ))}
      </ol>
      {(a.id === "money-0" || a.id === "team-1") && <p className="mt-5 flex flex-wrap items-center gap-2 text-sm font-semibold"><span className="rounded-md bg-[#fbf1d3] px-2.5 py-1 text-[#6b4a00]">{t.wait}</span><span aria-hidden="true" className="text-muted">→</span><span className="rounded-md bg-[#e3f1e6] px-2.5 py-1 text-[#1d5b2c]">{t.yes}</span></p>}
      {a.href && <p className="mt-6"><a href={a.href} className="inline-flex min-h-11 items-center rounded-lg bg-accent px-4 font-semibold text-white hover:bg-accent-deep">{t.open}</a></p>}
    </>
  );
  const ring = "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent";
  return (
    <div className="mt-6">
      <div className="flex flex-col gap-4 lg:flex-row lg:items-center">
        <input type="search" value={text} onChange={(e) => setText(e.target.value)} aria-label={t.find} placeholder={t.hint} className={`${inputCls} min-h-[3.25rem] !text-base lg:max-w-[26rem]`} />
        <div role="group" aria-label={t.who} className="grid grid-cols-2 gap-1 rounded-xl bg-white/70 p-1 sm:grid-cols-4 lg:flex-1">
          {GROUPS.map(([key, e, b, ids]) => <button key={key} type="button" aria-pressed={!q && who === key} onClick={() => { setText(""); setWho(key); setPick(`${ids[0]}-0`); keep(key); }}
            className={`min-h-11 rounded-lg px-3 text-[0.95rem] font-semibold transition-colors ${ring} ${!q && who === key ? "bg-[#0b6877] text-white shadow-card" : "text-muted hover:text-ink"}`}>{bn ? b : e}</button>)}
        </div>
      </div>
      <p role="status" className={q ? "mt-4 text-sm text-muted" : "sr-only"}>{q ? (shown.length ? (bn ? `${shown.length}${t.many}` : `${shown.length} ${shown.length === 1 ? t.one : t.many}`) : t.none) : ""}</p>
      {shown.length === 0 && <p className="mt-2 flex flex-wrap gap-x-6"><button type="button" onClick={() => setText("")} className={`min-h-11 font-semibold text-accent ${ring}`}>{t.clear}</button><a href="#contact" className="inline-flex min-h-11 items-center font-semibold text-accent">{t.ask}</a></p>}
      <div className="mt-5 grid items-start gap-x-10 lg:grid-cols-[minmax(0,25rem)_minmax(0,1fr)]">
        <ul className="border-t border-hairline">
          {shown.map((a, k) => {
            const isOpen = open?.id === a.id, isBeside = beside?.id === a.id;
            return (
              <li key={a.id} id={a.id} className="scroll-mt-4 border-b border-hairline">
                {(k === 0 || shown[k - 1].sec !== a.sec) && (q || (who === "owner")) && <h2 className="pb-1 pt-4 text-sm font-semibold text-muted">{a.part}</h2>}
                <button type="button" aria-expanded={isOpen || undefined} aria-controls="help-answer" onClick={() => { setPick(isOpen && !matchMedia("(min-width: 1024px)").matches ? null : a.id); keep(a.id); }}
                  className={`flex min-h-[3.25rem] w-full items-center justify-between gap-4 rounded-md py-2.5 text-left font-semibold transition-colors hover:text-accent lg:px-3 ${ring} ${isOpen ? "text-accent" : ""} ${isBeside ? "lg:bg-[#edf8f2] lg:text-accent" : ""}`}>
                  <span className="min-w-0">{mark(a.q, q)}</span><span aria-hidden="true" className={`shrink-0 text-xl leading-none text-accent transition-transform ${isOpen ? "rotate-90 lg:rotate-0" : ""}`}>›</span>
                </button>
                {isOpen && <div className="pb-6 pt-2 lg:hidden">{answer(a)}</div>}
              </li>
            );
          })}
        </ul>
        {beside && <section id="help-answer" aria-live="polite" className="sticky top-6 hidden min-h-[24rem] rounded-xl border border-hairline bg-surface p-8 shadow-card lg:block"><h2 className="mb-6 text-[1.45rem] font-bold leading-snug tracking-[-0.02em]">{beside.q}</h2>{answer(beside)}</section>}
      </div>
    </div>
  );
}
