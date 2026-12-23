"use client";
import { usePathname } from "next/navigation";
import { navFor, activeFor } from "@/lib/nav";
import { Icon, type IconName } from "./dashboard/icons";

// v0.27.0: one icon per destination, always next to its label.
const GROUP_ICON: Record<string, IconName> = {
  today: "today", retailers: "retailers", "follow-up": "followup", agreements: "agreements", money: "money", settings: "settings",
};

// v0.25.0 — six destinations (lib/nav.ts), filtered by role. Related pages
// live as tabs inside their destination (SectionTabs), so the sidebar stays
// short enough to read at a glance. On narrow screens the same six links
// become one row of six, all visible (v0.28.0: Money and Settings used
// to be off the edge of a phone).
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
// "to sort out", not a bare "open" that looks like open commitments.
const countText = (key: keyof SidebarCounts, n: number) =>
  key === "shops" ? `${n} owing` : key === "due" ? `${n} bills` : `${n} to sort out`;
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
    <aside className="bg-accent-deep text-white min-[901px]:sticky min-[901px]:top-0 min-[901px]:flex min-[901px]:h-screen min-[901px]:flex-col min-[901px]:overflow-y-auto">
      <div className="hidden min-[901px]:block min-[901px]:px-5 min-[901px]:pb-0 min-[901px]:pt-6">
        <a href="/dashboard" className="inline-flex items-center gap-2 font-vault text-[1.25rem] font-bold leading-none text-white focus-visible:outline-accent-sun">
          <span aria-hidden="true" className="grid h-8 w-8 place-items-center rounded-lg bg-accent-sun text-base font-extrabold text-accent-deep">D</span>
          <span>Due<span className="text-accent-sun">Mate</span></span>
        </a>
      </div>
      <nav aria-label="Main" data-bottom-nav className="fixed inset-x-0 bottom-0 z-40 border-t border-hairline bg-surface px-1 pb-[max(0.25rem,env(safe-area-inset-bottom))] pt-1 shadow-[0_-8px_24px_-16px_rgba(10,46,34,0.35)] min-[901px]:static min-[901px]:mt-8 min-[901px]:border-0 min-[901px]:bg-transparent min-[901px]:px-3 min-[901px]:shadow-none">
        <ul className="grid auto-cols-auto grid-flow-col min-[901px]:flex min-[901px]:flex-col min-[901px]:gap-1">
          {groups.map((g) => {
            const isActive = active === g.key;
            const count = g.countKey ? counts[g.countKey] : null;
            return (
              <li key={g.key} className="min-w-0">
                <a
                  href={g.href}
                  aria-current={isActive ? "page" : undefined}
                  className={`flex min-h-12 flex-col items-center justify-center gap-0.5 whitespace-nowrap py-1 text-center min-[901px]:py-0 min-[901px]:text-left rounded-lg text-[0.68rem] font-medium tracking-tight transition-colors sm:text-xs min-[901px]:min-h-11 min-[901px]:flex-row min-[901px]:justify-start min-[901px]:gap-2.5 min-[901px]:px-3 min-[901px]:text-[0.95rem] min-[901px]:tracking-normal min-[901px]:focus-visible:outline-accent-sun ${
                    isActive ? "bg-accent-soft font-semibold text-accent-deep min-[901px]:bg-white/[0.12] min-[901px]:text-white" : "text-vault-ink/80 hover:text-vault-ink min-[901px]:text-white/80 min-[901px]:hover:bg-white/[0.07] min-[901px]:hover:text-white"
                  }`}
                >
                  <Icon name={GROUP_ICON[g.key] ?? "file"} className={`h-5 w-5 ${isActive ? "text-vault-gold min-[901px]:text-accent-sun" : "text-vault-muted min-[901px]:text-white/65"}`} />
                  <span className="flex min-w-0 flex-col leading-tight min-[901px]:flex-1 min-[901px]:py-1.5">
                    <span>{g.label} <span lang="bn" className="block text-[0.72rem] font-normal text-vault-muted min-[901px]:ml-1 min-[901px]:inline min-[901px]:text-[0.82rem] min-[901px]:text-white/65">{g.bn}</span></span>
                    {count !== null && count > 0 && (
                      <span title={countTitle(g.countKey!)} className="mt-0.5 hidden text-[0.74rem] font-medium tabular-nums text-white/65 min-[901px]:block">
                        {countText(g.countKey!, count)}
                      </span>
                    )}
                  </span>
                </a>
              </li>
            );
          })}
        </ul>
      </nav>
      {foot && (
        <div className="mt-auto hidden px-3 pb-4 min-[901px]:block">
          <div className="rounded-xl border border-white/10 bg-white/[0.06] px-3.5 py-3">
            <p className="break-words text-sm font-semibold leading-snug text-white">{foot.workspaceName}</p>
            <p className="mt-0.5 text-xs text-white/70">{foot.statusLine}</p>
            {role === "admin" && foot.nextStep && pathname !== "/dashboard" && (
              <a href={foot.nextStep.href} className="mt-2.5 block text-xs font-semibold text-accent-sun hover:text-white">
                <span className="mb-1.5 block h-1 overflow-hidden rounded-full bg-white/15" aria-hidden="true"><span className="block h-full rounded-full bg-accent-sun" style={{ width: `${Math.round((foot.doneCount / Math.max(1, foot.totalSteps)) * 100)}%` }} /></span>
                Setup {foot.doneCount} of {foot.totalSteps} · Next: {foot.nextStep.label} →
              </a>
            )}
          </div>
        </div>
      )}
    </aside>
  );
}
