"use client";
import { usePathname } from "next/navigation";
import { activeFor, pagesFor } from "@/lib/nav";

// v0.25.0 — the pages of the current destination, as tabs. A destination
// with one visible page shows no tabs; the heading says where you are.
export default function SectionTabs({ role }: { role: string }) {
  const pathname = usePathname() ?? "";
  const active = activeFor(pathname);
  if (!active) return null;
  const pages = pagesFor(active.group, role);
  // One page in this destination: the page's own heading says where you are.
  if (pages.length < 2) return null;
  return (
    <div className="border-b border-hairline px-5 min-[901px]:px-7">
      <p className="pt-4 text-xs font-semibold uppercase tracking-[0.08em] text-vault-muted">{active.group.label}</p>
      {(
        <nav aria-label={`${active.group.label} pages`} className="-mb-px mt-1 flex gap-1 overflow-x-auto">
          {pages.map((p) => {
            const on = p.href === active.page.href;
            return (
              <a
                key={p.href}
                href={p.href}
                aria-current={on ? "page" : undefined}
                className={`inline-flex min-h-11 shrink-0 items-center whitespace-nowrap border-b-2 px-3 text-sm ${
                  on ? "border-vault-gold font-semibold text-vault-ink" : "border-transparent text-vault-muted hover:text-vault-ink"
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
