"use client";
import {inputCls} from "@/lib/ui";
import { useRouter,usePathname } from "next/navigation";

// Deep-green sidebar on the paper working surface (design apply,
// Dec 2026; formerly Design 1 "Vault Sidebar"). The sidebar is the
// one dark surface, so its text colours are explicit light values —
// the vault-ink/vault-muted tokens now mean dark-on-light everywhere
// else and must not be used here. 216px on desktop, a top row on
// narrow screens. Nav items are real
// routes (v0.11.11), not anchors to one long page. The order follows
// the seven acts (v0.11.16, review item 8): Overview, then Import
// (Add Records), Call Queue (prioritisation + calling), Ledger,
// Settlement, Promises (PromiseProof), Disputes (Responsible AI).
// The active item follows the current path. Counts are live (shops,
// due invoices, open disputes).
export interface SidebarCounts {
  shops: number;
  due: number;
  disputes: number;
}

// Sidebar foot (design apply): workspace name, trial/approval status
// and Getting Started progress, all derived in the dashboard layout
// from the existing workspace row + onboardingProgress steps.
export interface SidebarFoot {
  workspaceName: string;
  statusLine: string;
  doneCount: number;
  totalSteps: number;
  nextStep: { label: string; href: string } | null;
}

// v0.12.0, §16 item 12: the sidebar Lock-percentage foot is DELETED —
// its percentage aggregated unrelated retailer caps and was wrong. The
// sidebar is navigation + live counts only; the Lock itself is still
// enforced server-side at lock time (lib/rules.ts checkPromiseLock),
// it just has no sidebar number any more.

const NAV: { href: string; label: string; countKey?: keyof SidebarCounts }[] = [
  { href: "/dashboard", label: "Overview" },
  { href: "/dashboard/add-records", label: "Add Records" },
  { href: "/dashboard/queue", label: "Call Queue", countKey: "due" },
  { href: "/dashboard/ledger", label: "Ledger", countKey: "shops" },
  { href: "/dashboard/ageing", label: "Overdue Ageing" },
  { href: "/dashboard/settlement", label: "Settlement" },
  { href: "/dashboard/adjustments", label: "Credit Notes" },
  { href: "/dashboard/routes", label: "Routes & SRs" },
  { href: "/dashboard/promises", label: "Promises" },
  { href: "/dashboard/disputes", label: "Disputes", countKey: "disputes" },
  { href: "/dashboard/close-out", label: "Close-out" },
  { href: "/dashboard/evidence", label: "Evidence Timeline" },
  { href: "/dashboard/impact", label: "Impact" },
  { href: "/dashboard/business", label: "Business" },
  { href: "/dashboard/partner", label: "Partner API" },
  { href: "/dashboard/onboarding", label: "Getting Started" },
];

export default function DashboardSidebar({
  counts,
  foot,
}: {
  counts: SidebarCounts;
  foot?: SidebarFoot | null;
}) {
  const pathname = usePathname();
  const router=useRouter();

  return (
    <aside className="flex flex-col gap-1 border-b border-[rgba(220,235,224,0.18)] bg-vault-side text-[#f7f4ec] px-4 py-4 min-[901px]:sticky min-[901px]:top-0 min-[901px]:h-screen min-[901px]:border-b-0 min-[901px]:border-r min-[901px]:px-4 min-[901px]:py-[22px]">
      <a href="/dashboard" className="px-2.5 pb-4 pt-0.5 font-vault text-[1.45rem] font-bold leading-none tracking-[0.01em] text-[#f7f4ec]">
        Due<span className="text-[#a9d3b8]">Mate</span>
      </a>
      <label className="min-[901px]:hidden text-sm">Dashboard section
        <select className={inputCls+" mt-1 min-h-11"} value={pathname} onChange={e=>router.push(e.target.value)}>
          {NAV.map(item=><option value={item.href} key={item.href}>{item.label}</option>)}
        </select>
      </label>
      <nav className="hidden min-[901px]:flex flex-wrap gap-1 min-[901px]:flex-col min-[901px]:flex-nowrap" aria-label="Dashboard sections">
        {NAV.map((item) => {
          const isActive = pathname === item.href;
          const count = item.countKey !== undefined ? counts[item.countKey] : null;
          return (
            <a
              key={item.href}
              href={item.href}
              aria-current={isActive?"page":undefined}
              className={`flex min-h-[44px] items-center justify-between gap-2 rounded-[10px] px-3 py-2.5 text-[0.9rem] font-medium transition-colors ${
                isActive
                  ? "border border-[rgba(220,235,224,0.25)] bg-accent-panel text-white"
                  : "border border-transparent text-[rgba(247,244,236,0.78)] hover:bg-[rgba(255,255,255,0.06)] hover:text-white"
              }`}
            >
              <span>{item.label}</span>
              {count !== null && (
                <span className="rounded-full bg-[rgba(255,255,255,0.12)] px-2 py-0.5 font-mono text-[0.65rem] text-accent-soft">
                  {item.countKey === "shops" ? `${count} shop${count === 1 ? "" : "s"}` : item.countKey === "due" ? `${count} due` : `${count} open`}
                </span>
              )}
            </a>
          );
        })}
      </nav>
      {foot && (
        <div className="mt-auto hidden border-t border-[rgba(220,235,224,0.18)] px-2.5 pb-1 pt-4 min-[901px]:block">
          <p className="break-words text-sm font-bold leading-snug text-white">{foot.workspaceName}</p>
          <p className="mt-0.5 text-xs text-[rgba(247,244,236,0.7)]">{foot.statusLine}</p>
          <div
            className="mt-3 h-1.5 overflow-hidden rounded-full bg-[rgba(255,255,255,0.15)]"
            role="progressbar"
            aria-label="Getting Started progress"
            aria-valuemin={0}
            aria-valuemax={foot.totalSteps}
            aria-valuenow={foot.doneCount}
          >
            <div
              className="h-full rounded-full bg-[#a9d3b8]"
              style={{ width: `${foot.totalSteps ? Math.round((foot.doneCount / foot.totalSteps) * 100) : 0}%` }}
            />
          </div>
          <a href="/dashboard/onboarding" className="mt-2 block text-xs text-[rgba(247,244,236,0.85)] hover:text-white">
            Getting Started · {foot.doneCount} of {foot.totalSteps} done
          </a>
          {foot.nextStep && (
            <a href={foot.nextStep.href} className="mt-1 block text-xs font-semibold text-[#a9d3b8] hover:text-white">
              Next: {foot.nextStep.label} →
            </a>
          )}
        </div>
      )}
    </aside>
  );
}
