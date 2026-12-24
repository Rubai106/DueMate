"use client";
import { useEffect, useRef, useState } from "react";
import { usePathname, useRouter } from "next/navigation";

/** Pages change in place instead of reloading. Plain links stay plain links
 *  (they work without scripts and open in a new tab); this only takes over an
 *  ordinary click to another dashboard page and shows
 *  that it is on its way. Nothing is loaded ahead: these pages show live money,
 *  and a copy fetched on hover could be minutes old when it is opened. A link that only changes this page's own
 *  filters, a #place, a download or a file still loads the normal way. */
const target = (e: Event): string | null => {
  const a = (e.target as Element | null)?.closest?.("a[href]") as HTMLAnchorElement | null;
  if (!a || a.target || a.hasAttribute("download") || a.origin !== location.origin) return null;
  if (!a.pathname.startsWith("/dashboard") || a.hash || a.pathname === location.pathname) return null;
  return a.pathname + a.search;
};

export default function SoftNav() {
  const router = useRouter(), path = usePathname();
  const [going, setGoing] = useState(false);
  // The menu's counts belong to the frame, which stays put between pages: ask
  // for them again on the way, at most every 20 seconds.
  const counted = useRef(0);
  useEffect(() => {
    setGoing(false);
    const now = Date.now();
    if (!counted.current) counted.current = now;
    else if (now - counted.current > 20_000) { counted.current = now; router.refresh(); }
  }, [path, router]);
  useEffect(() => {
    const click = (e: MouseEvent) => {
      if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      const to = target(e);
      if (!to) return;
      e.preventDefault(); setGoing(true); router.push(to);
    };
    document.addEventListener("click", click);
    return () => document.removeEventListener("click", click);
  }, [router]);
  // Never left hanging: if a page cannot be reached, the bar goes away.
  useEffect(() => { if (!going) return; const t = setTimeout(() => setGoing(false), 15000); return () => clearTimeout(t); }, [going]);
  return <div aria-hidden="true" data-going={going || undefined} className="nav-progress" />;
}
