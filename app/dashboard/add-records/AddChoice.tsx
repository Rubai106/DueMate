"use client";
import { useEffect, useState, type ReactNode } from "react";
import { Icon, type IconName } from "../icons";

type Key = "bill" | "shop" | "many";
const CHOICES: { key: Key; icon: IconName; title: string; sub: string }[] = [
  { key: "bill", icon: "receipt", title: "One bill", sub: "For a shop you already have" },
  { key: "shop", icon: "shop", title: "New shop", sub: "Name and mobile number" },
  { key: "many", icon: "upload", title: "Many at once", sub: "A file or a photo of the khata" },
];

/** One question first: what are you adding? The three forms stay on the page,
 *  so a half-typed one is still there when you come back to it. #bill, #shop
 *  and #many (or a heading's own id) open one; so does a file that was just
 *  chosen or dropped (ImportPanel sends "duemate:add-many"). */
export default function AddChoice({ start, many, shop, bill }: { start: Key; many: ReactNode; shop: ReactNode; bill: ReactNode }) {
  const [on, setOn] = useState<Key>(start);
  useEffect(() => {
    const read = () => {
      const h = location.hash.slice(1), k = CHOICES.find((c) => c.key === h || (h && document.getElementById(`add-${c.key}`)?.querySelector(`#${CSS.escape(h)}`)))?.key;
      if (k) setOn(k);
    };
    const file = () => setOn("many");
    read(); window.addEventListener("hashchange", read); window.addEventListener("duemate:add-many", file);
    return () => { window.removeEventListener("hashchange", read); window.removeEventListener("duemate:add-many", file); };
  }, []);
  const panels: [Key, ReactNode][] = [["many", many], ["shop", shop], ["bill", bill]];
  return (
    <>
      <div role="group" aria-label="What are you adding?" className="mt-6 grid grid-cols-3 gap-2 sm:gap-3">
        {CHOICES.map((c) => (
          <button key={c.key} type="button" aria-pressed={on === c.key} aria-controls={`add-${c.key}`} onClick={() => { setOn(c.key); history.replaceState(null, "", `#${c.key}`); }}
            className={`flex min-h-16 items-center gap-3.5 rounded-2xl border-2 px-3 py-3 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-vault-gold focus-visible:ring-offset-2 max-sm:flex-col max-sm:justify-center max-sm:gap-1.5 max-sm:text-center sm:px-5 sm:py-4 ${on === c.key ? "border-vault-gold bg-accent-soft" : "border-hairline hover:border-vault-gold"}`}>
            <Icon name={c.icon} className={`h-6 w-6 ${on === c.key ? "text-vault-gold" : "text-vault-muted"}`} />
            <span className="min-w-0"><span className="block text-[0.95rem] font-bold leading-tight sm:text-[1.05rem]">{c.title}</span><span className="hidden text-sm text-vault-muted sm:block">{c.sub}</span></span>
          </button>
        ))}
      </div>
      {panels.map(([k, content]) => <div key={k} id={`add-${k}`} hidden={on !== k} className="mt-8">{content}</div>)}
    </>
  );
}
