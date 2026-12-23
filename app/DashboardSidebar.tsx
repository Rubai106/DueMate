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
    <aside className="border-b border-hairline bg-[#fbfcfb] text-vault-ink min-[901px]:sticky min-[901px]:top-0 min-[901px]:flex min-[901px]:h-screen min-[901px]:flex-col min-[901px]:overflow-y-auto min-[901px]:border-b-0 min-[901px]:border-r">
      <div className="flex items-center justify-between px-4 pt-3 min-[901px]:block min-[901px]:px-5 min-[901px]:pt-5">
        <a href="/dashboard" className="inline-flex items-center gap-2 font-vault text-[1.25rem] font-bold leading-none text-vault-ink">
          <span aria-hidden="true" className="grid h-7 w-7 place-items-center rounded-lg bg-vault-gold text-[0.95rem] font-extrabold text-white">D</span>
          <span>Due<span className="text-vault-gold">Mate</span></span>
        </a>
        {foot && <span className="truncate pl-3 text-xs text-vault-muted min-[901px]:hidden">{foot.workspaceName}</span>}
      </div>
      <nav aria-label="Main" className="mt-2 px-1 pb-1.5 min-[901px]:mt-6 min-[901px]:px-3">
        <ul className="grid auto-cols-auto grid-flow-col min-[901px]:flex min-[901px]:flex-col min-[901px]:gap-1">
          {groups.map((g) => {
            const isActive = active === g.key;
            const count = g.countKey ? counts[g.countKey] : null;
            return (
              <li key={g.key} className="min-w-0">
                <a
                  href={g.href}
                  aria-current={isActive ? "page" : undefined}
                  className={`flex min-h-12 flex-col items-center justify-center gap-0.5 whitespace-nowrap py-1 text-center min-[901px]:py-0 min-[901px]:text-left rounded-lg text-[0.68rem] font-medium tracking-tight transition-colors sm:text-xs min-[901px]:min-h-11 min-[901px]:flex-row min-[901px]:justify-start min-[901px]:gap-2.5 min-[901px]:px-3 min-[901px]:text-[0.92rem] min-[901px]:tracking-normal ${
                    isActive ? "bg-accent-soft font-semibold text-accent-deep" : "text-vault-ink/80 hover:bg-[#eef3f0] hover:text-vault-ink"
                  }`}
                >
                  <Icon name={GROUP_ICON[g.key] ?? "file"} className={`h-[18px] w-[18px] ${isActive ? "text-vault-gold" : "text-vault-muted"}`} />
                  <span className="flex min-w-0 flex-col leading-tight min-[901px]:flex-1 min-[901px]:py-1.5">
                    <span>{g.label} <span lang="bn" className="block text-[0.72rem] font-normal text-vault-muted min-[901px]:ml-1 min-[901px]:inline min-[901px]:text-[0.8rem]">{g.bn}</span></span>
                    {count !== null && count > 0 && (
                      <span title={countTitle(g.countKey!)} className="mt-0.5 hidden text-[0.7rem] font-medium tabular-nums text-vault-muted min-[901px]:block">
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
          <div className="rounded-xl border border-hairline bg-surface px-3.5 py-3 shadow-card">
            <p className="break-words text-sm font-semibold leading-snug text-vault-ink">{foot.workspaceName}</p>
            <p className="mt-0.5 text-xs text-vault-muted">{foot.statusLine}</p>
            {role === "admin" && foot.nextStep && pathname !== "/dashboard" && (
              <a href={foot.nextStep.href} className="mt-2.5 block text-xs font-semibold text-vault-gold hover:text-vault-goldsoft">
                <span className="mb-1.5 block h-1 overflow-hidden rounded-full bg-accent-soft" aria-hidden="true"><span className="block h-full rounded-full bg-vault-gold" style={{ width: `${Math.round((foot.doneCount / Math.max(1, foot.totalSteps)) * 100)}%` }} /></span>
                Setup {foot.doneCount} of {foot.totalSteps} · Next: {foot.nextStep.label} →
              </a>
            )}
          </div>
        </div>
      )}
    </aside>
  );
}
