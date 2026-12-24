"use client";
import { useEffect, useRef } from "react";
import { usePathname } from "next/navigation";
import { activeFor, pagesFor } from "@/lib/nav";

// v0.25.0 — the pages of the current destination, as tabs. A destination
// with one visible page shows no tabs; the heading says where you are.
export default function SectionTabs({ role }: { role: string }) {
  const pathname = usePathname() ?? "";
  const active = activeFor(pathname);
  // v0.28.0: on a phone the current tab can start off the edge — bring it in.
  const bar = useRef<HTMLElement>(null);
  useEffect(() => {
    const on = bar.current?.querySelector<HTMLElement>("[aria-current=page]");
    if (bar.current && on) bar.current.scrollLeft = on.offsetLeft - bar.current.offsetLeft - 48;
  }, [pathname]);
  if (!active) return null;
  const pages = pagesFor(active.group, role);
  // One page in this destination: the page's own heading says where you are.
  if (pages.length < 2) return <SectionName />;
  return (
    <div data-part={active.group.key} className="max-[900px]:border-b max-[900px]:bg-surface max-[900px]:border-hairline max-[900px]:px-4">
      {(
        <nav ref={bar} aria-label={`${active.group.label} pages`} className="-mb-px flex gap-1 overflow-x-auto min-[901px]:-ml-2.5 min-[901px]:[scrollbar-width:none]">
          {pages.map((p) => {
            const on = p.href === active.page.href;
            return (
              <a
                key={p.href}
                href={p.href}
                aria-current={on ? "page" : undefined}
                className={`inline-flex min-h-11 shrink-0 items-center whitespace-nowrap border-b-2 px-2.5 text-[0.92rem] min-[901px]:min-h-14 min-[901px]:max-[1399px]:px-2 ${
                  on ? "border-[var(--hue)] font-semibold text-[var(--hue)]" : "border-transparent font-medium text-vault-muted hover:text-vault-ink"
                }`}
              >
                {p.label}
              </a>
            );
          })}
        </nav>
      )}
    </div>
  );
}

/** The current destination's name, for the header bar. */
export function SectionName() {
  const active = activeFor(usePathname() ?? "");
  return <span className="hidden min-w-0 flex-1 truncate text-[0.92rem] font-semibold min-[901px]:block min-[901px]:text-vault-ink">{active?.group.label ?? ""}</span>;
}
