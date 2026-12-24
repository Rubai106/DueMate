"use client";
import { useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { navFor } from "@/lib/nav";
import type { Found } from "@/lib/find";
import { Icon, type IconName } from "./icons";

type Item = { key: string; group: string; icon: IconName; title: string; sub?: string; href: string };
const DO: (Omit<Item, "key" | "group"> & { words: string })[] = [
  { icon: "phone", title: "Ask for dues", sub: "Who to contact", href: "/dashboard/queue", words: "call follow up বাকি" },
  { icon: "money", title: "Write down cash", href: "/dashboard/settlement#record", words: "record payment money received টাকা" },
  { icon: "shop", title: "Add a shop or bill", href: "/dashboard/add-records", words: "import new retailer invoice excel khata দোকান" },
];

/** Find anything: a shop, a bill or a page, from anywhere (Ctrl K or /). */
export default function Finder({ role }: { role: string }) {
  const box = useRef<HTMLDialogElement>(null), input = useRef<HTMLInputElement>(null), router = useRouter();
  const hurry = useRef(false); // Enter was pressed before the answer came
  const [text, setText] = useState(""), [found, setFound] = useState<Found>({ shops: [], bills: [] }), [at, setAt] = useState(0), [busy, setBusy] = useState(false);
  const open = () => { if (!box.current?.open) { box.current?.showModal(); input.current?.select(); } };
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      const typing = (e.target as HTMLElement).closest?.("input,textarea,select,[contenteditable]");
      if ((e.key.toLowerCase() === "k" && (e.ctrlKey || e.metaKey)) || (e.key === "/" && !typing && !document.querySelector("dialog[open]"))) { e.preventDefault(); open(); }
    };
    window.addEventListener("keydown", key); window.addEventListener("duemate:find", open);
    return () => { window.removeEventListener("keydown", key); window.removeEventListener("duemate:find", open); };
  }, []);
  useEffect(() => {
    setAt(0); hurry.current = false;
    const q = text.trim();
    if (!q) { setFound({ shops: [], bills: [] }); setBusy(false); return; }
    const stop = new AbortController(); setBusy(true);
    const t = setTimeout(async () => {
      try { const r = await fetch(`/api/find?q=${encodeURIComponent(q)}`, { signal: stop.signal }); if (r.ok) setFound(await r.json()); } catch { /* a newer search replaced it */ }
      if (!stop.signal.aborted) setBusy(false);
    }, 160);
    return () => { clearTimeout(t); stop.abort(); };
  }, [text]);
  const items = useMemo<Item[]>(() => {
    const q = text.trim().toLowerCase(), has = (...w: string[]) => w.some((x) => x.toLowerCase().includes(q));
    const acts = DO.filter((d) => !q || has(d.title, d.words, d.sub ?? "")).map((d) => ({ ...d, key: d.href, group: "Do" }));
    const pages = navFor(role).flatMap((g) => g.visible.map((p) => ({ key: "p" + p.href, group: "Go to", icon: "arrow" as IconName, title: p.label, sub: g.label === p.label ? undefined : g.label, href: p.href, bn: g.bn })))
      .filter((p) => !q || has(p.title, p.sub ?? "", p.bn));
    return [
      ...found.shops.map((s) => ({ key: "s" + s.id, group: "Shops", icon: "retailers" as IconName, title: s.name, sub: s.phone || "No phone number", href: `/dashboard/shops/${s.id}` })),
      ...found.bills.map((b) => ({ key: "b" + b.id, group: "Bills", icon: "receipt" as IconName, title: b.number, sub: b.shop + (b.settled ? " · paid" : ""), href: b.settled ? `/dashboard/shops/${b.shopId}` : `/dashboard/follow-up/${b.id}` })),
      ...acts, ...pages,
    ];
  }, [found, text, role]);
  const go = (i: Item | undefined) => { if (!i) return; box.current?.close(); if (i.href.includes("#")) location.assign(i.href); else router.push(i.href); };
  const pick = Math.min(at, Math.max(0, items.length - 1));
  useEffect(() => { if (!busy && hurry.current) { hurry.current = false; go(items[0]); } });
  useEffect(() => { document.getElementById("find-" + pick)?.scrollIntoView({ block: "nearest" }); }, [pick]);
  return (
    <>
      <button type="button" onClick={open} aria-keyshortcuts="Control+K" className="inline-flex min-h-11 items-center gap-2 rounded-lg border border-hairline bg-surface px-3 text-[0.92rem] text-vault-muted transition-colors hover:border-vault-gold hover:text-vault-ink max-[900px]:border-white/25 max-[900px]:bg-white/10 max-[900px]:text-white min-[1400px]:w-56">
        <Icon name="search" className="h-[18px] w-[18px]" /><span className="max-[1179px]:sr-only">Find a shop or bill</span><kbd className="ml-auto rounded border border-hairline px-1.5 font-vault text-[0.72rem] max-[1399px]:hidden">Ctrl K</kbd>
      </button>
      <dialog ref={box} aria-label="Find a shop, a bill or a page" onClick={(e) => { if (e.target === box.current) box.current?.close(); }}
        className="sheet-pop m-auto mt-[8vh] w-[min(38rem,calc(100vw-1.5rem))] overflow-hidden rounded-2xl border-0 bg-surface p-0 text-left text-vault-ink shadow-pop backdrop:bg-[#0a2e22]/45 max-sm:mt-3">
        <div className="flex items-center gap-3 border-b border-hairline px-4">
          <Icon name="search" className="h-5 w-5 text-vault-muted" />
          <input ref={input} type="search" value={text} onChange={(e) => setText(e.target.value)} role="combobox" aria-expanded="true" aria-controls="find-list" aria-activedescendant={items.length ? "find-" + pick : undefined} aria-label="Find a shop, a bill or a page" placeholder="Shop name, phone, bill number or page" autoComplete="off"
            onKeyDown={(e) => { if (e.key === "ArrowDown" || e.key === "ArrowUp") { e.preventDefault(); setAt((pick + (e.key === "ArrowDown" ? 1 : -1) + items.length) % Math.max(1, items.length)); } else if (e.key === "Enter") { e.preventDefault(); if (busy) hurry.current = true; else go(items[pick]); } }}
            className="min-h-14 min-w-0 flex-1 bg-transparent text-[1.05rem] outline-none focus-visible:outline-none" />
          <button type="button" onClick={() => box.current?.close()} className="min-h-11 px-1 text-sm font-semibold text-vault-muted hover:text-vault-ink">Close</button>
        </div>
        <ul id="find-list" role="listbox" aria-label="Results" className="max-h-[60vh] overflow-y-auto p-2">
          {items.map((i, k) => (
            <li key={i.key} role="presentation">
              {(k === 0 || items[k - 1].group !== i.group) && <p className="px-3 pb-1 pt-2.5 text-xs font-semibold text-vault-muted">{i.group}</p>}
              <div id={"find-" + k} role="option" aria-selected={k === pick} onMouseMove={() => at !== k && setAt(k)} onClick={() => go(i)}
                className={`flex min-h-12 cursor-pointer items-center gap-3 rounded-lg px-3 ${k === pick ? "bg-accent-soft" : ""}`}>
                <Icon name={i.icon} className={`h-[18px] w-[18px] ${k === pick ? "text-vault-gold" : "text-vault-muted"}`} />
                <span className="min-w-0 flex-1 truncate font-semibold">{i.title}{i.sub && <span className="ml-2 font-normal text-vault-muted">{i.sub}</span>}</span>
                {k === pick && <span aria-hidden="true" className="text-xs text-vault-muted">Enter</span>}
              </div>
            </li>
          ))}
          {!items.length && <li className="px-3 py-6 text-center text-vault-muted" role="presentation">{busy ? "Searching…" : "Nothing matches. Try part of the name or the bill number."}</li>}
        </ul>
      </dialog>
    </>
  );
}
