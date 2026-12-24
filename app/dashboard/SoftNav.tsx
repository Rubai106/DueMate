"use client";
import { useEffect, useState } from "react";
import { usePathname, useRouter } from "next/navigation";

/** Pages change in place instead of reloading. Plain links stay plain links
 *  (they work without scripts and open in a new tab); this only takes over an
 *  ordinary click to another dashboard page, and starts loading it when the
 *  pointer rests on the link. A link that only changes this page's own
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
  useEffect(() => { setGoing(false); }, [path]);
  useEffect(() => {
    const seen = new Set<string>();
    const warm = (e: Event) => { const to = target(e); if (to && !seen.has(to)) { seen.add(to); router.prefetch(to); } };
    const click = (e: MouseEvent) => {
      if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      const to = target(e);
      if (!to) return;
      e.preventDefault(); setGoing(true); router.push(to);
    };
    document.addEventListener("click", click); document.addEventListener("pointerover", warm); document.addEventListener("focusin", warm);
    return () => { document.removeEventListener("click", click); document.removeEventListener("pointerover", warm); document.removeEventListener("focusin", warm); };
  }, [router]);
  // Never left hanging: if a page cannot be reached, the bar goes away.
  useEffect(() => { if (!going) return; const t = setTimeout(() => setGoing(false), 15000); return () => clearTimeout(t); }, [going]);
  return <div aria-hidden="true" data-going={going || undefined} className="nav-progress" />;
}
