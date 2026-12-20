"use client";
import { usePathname } from "next/navigation";
import { navFor, activeFor } from "@/lib/nav";

// v0.25.0 — six destinations (lib/nav.ts), filtered by role. Related pages
// live as tabs inside their destination (SectionTabs), so the sidebar stays
// short enough to read at a glance. On narrow screens the same six links
// become one scrollable row, not a select menu.
export interface SidebarCounts {
  shops: number;
  due: number;
  disputes: number;
}

export interface SidebarFoot {
  workspaceName: string;
  statusLine: string;
  doneCount: number;
  totalSteps: number;
  nextStep: { label: string; href: string } | null;
}

// Badge words say exactly what is counted: `due` is the Follow-up
// list itself — every non-settled bill with money still owed,
// including bills not due yet and held/disputed bills (listed last
// there, never chased) — so opening a dispute does not drop the
// count; `disputes` is invoices needing a person, so it reads
// "human review", not a bare "open" that looks like open commitments.
const countText = (key: keyof SidebarCounts, n: number) =>
  key === "shops" ? `${n} owing` : key === "due" ? `${n} bills` : `${n} human review`;
const countTitle = (key: keyof SidebarCounts) =>
  key === "shops" ? "retailers with money still owed"
  : key === "due" ? "bills in Follow-up — every bill with money still owed, including bills not due yet and held or disputed bills (listed last, never chased), not only bills due today"
  : "invoices needing a person — open dispute or human review, counted once per invoice (not open commitments)";

export default function DashboardSidebar({
  counts,
  foot,
  role = "admin",
}: {
  counts: SidebarCounts;
  foot?: SidebarFoot | null;
  role?: string;
}) {
  const pathname = usePathname() ?? "";
  const groups = navFor(role);
  const active = activeFor(pathname)?.group.key;

  return (
    <aside className="border-b border-[rgba(220,235,224,0.18)] bg-vault-side text-[#f7f4ec] min-[901px]:sticky min-[901px]:top-0 min-[901px]:flex min-[901px]:h-screen min-[901px]:flex-col min-[901px]:overflow-y-auto min-[901px]:border-b-0 min-[901px]:border-r">
      <div className="flex items-center justify-between px-4 pt-3 min-[901px]:block min-[901px]:px-5 min-[901px]:pt-6">
        <a href="/dashboard" className="font-vault text-[1.3rem] font-bold leading-none tracking-[0.01em] text-[#f7f4ec]">
          Due<span className="text-[#a9d3b8]">Mate</span>
        </a>
        {foot && <span className="truncate pl-3 text-xs text-[rgba(247,244,236,0.75)] min-[901px]:hidden">{foot.workspaceName}</span>}
      </div>
      <nav aria-label="Main" className="mt-2 overflow-x-auto px-2 pb-2 min-[901px]:mt-6 min-[901px]:overflow-visible min-[901px]:px-3">
        <ul className="flex gap-1 min-[901px]:flex-col">
          {groups.map((g) => {
            const isActive = active === g.key;
            const count = g.countKey ? counts[g.countKey] : null;
            return (
              <li key={g.key} className="shrink-0">
                <a
                  href={g.href}
                  aria-current={isActive ? "page" : undefined}
                  className={`flex min-h-11 items-center justify-between gap-3 whitespace-nowrap rounded-md px-3 text-[0.92rem] font-medium transition-colors ${
                    isActive ? "bg-[rgba(255,255,255,0.12)] text-white" : "text-[rgba(247,244,236,0.8)] hover:bg-[rgba(255,255,255,0.06)] hover:text-white"
                  }`}
                >
                  <span>{g.label}</span>
                  {count !== null && count > 0 && (
                    <span title={countTitle(g.countKey!)} className="font-mono text-[0.7rem] text-[#a9d3b8]">
                      {countText(g.countKey!, count)}
                    </span>
                  )}
                </a>
              </li>
            );
          })}
        </ul>
      </nav>
      {foot && (
        <div className="mt-auto hidden border-t border-[rgba(220,235,224,0.18)] px-5 py-4 min-[901px]:block">
          <p className="break-words text-sm font-semibold leading-snug text-white">{foot.workspaceName}</p>
          <p className="mt-0.5 text-xs text-[rgba(247,244,236,0.7)]">{foot.statusLine}</p>
          {role === "admin" && foot.nextStep && (
            <a href={foot.nextStep.href} className="mt-3 block text-xs font-semibold text-[#a9d3b8] hover:text-white">
              Setup {foot.doneCount} of {foot.totalSteps} · Next: {foot.nextStep.label} →
            </a>
          )}
        </div>
      )}
    </aside>
  );
}
