"use client";
import { useEffect, useState } from "react";
import { Icon } from "./icons";

type Toast = { id: number; text: string; tone: "ok" | "stop"; href?: string; link?: string };
/** Say what was just done, in the corner, wherever the list has moved to.
 *  Forms keep their own answer beside the button; this is for actions whose
 *  row disappears when it is done. */
export const toast = (text: string, opts: { tone?: "ok" | "stop"; href?: string; link?: string } = {}) =>
  window.dispatchEvent(new CustomEvent("duemate:toast", { detail: { text, tone: "ok", ...opts } }));

export default function Toasts() {
  const [list, setList] = useState<Toast[]>([]);
  useEffect(() => {
    let n = 0;
    const add = (e: Event) => {
      const t = { ...(e as CustomEvent).detail, id: ++n } as Toast;
      setList((l) => [...l.slice(-2), t]);
      setTimeout(() => setList((l) => l.filter((x) => x.id !== t.id)), 6000);
    };
    window.addEventListener("duemate:toast", add);
    return () => window.removeEventListener("duemate:toast", add);
  }, []);
  return (
    <div aria-live="polite" className="pointer-events-none fixed inset-x-4 bottom-24 z-50 grid justify-items-end gap-2 min-[901px]:bottom-6 min-[901px]:right-6">
      {list.map((t) => (
        <div key={t.id} className={`toast pointer-events-auto flex max-w-md items-center gap-3 rounded-xl px-4 py-3 text-[0.95rem] text-white shadow-pop ${t.tone === "ok" ? "bg-accent-deep" : "bg-[#8e2318]"}`}>
          <Icon name={t.tone === "ok" ? "check" : "alert"} className={`h-5 w-5 ${t.tone === "ok" ? "text-accent-sun" : ""}`} />
          <span className="min-w-0">{t.text}</span>
          {t.href && <a href={t.href} className="whitespace-nowrap font-semibold text-accent-sun hover:text-white">{t.link ?? "Open"}</a>}
          <button type="button" aria-label="Dismiss" onClick={() => setList((l) => l.filter((x) => x.id !== t.id))} className="-mr-2 px-2 text-white/70 hover:text-white">✕</button>
        </div>
      ))}
    </div>
  );
}
