"use client";
import {inputCls} from "@/lib/ui";
import { useRouter,usePathname } from "next/navigation";

// Design 1 "Vault Sidebar" (v0.11.8 dashboard rebuild) — the left menu
// from the picked gold design. 216px on desktop, a wrapping top row on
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
  { href: "/dashboard/onboarding", label: "Getting Started" },
];

export default function DashboardSidebar({
  counts,
}: {
  counts: SidebarCounts;
}) {
  const pathname = usePathname();
  const router=useRouter();

  return (
    <aside className="flex flex-col gap-1 border-b border-[rgba(169,178,204,0.18)] bg-vault-side px-4 py-4 min-[901px]:sticky min-[901px]:top-0 min-[901px]:h-screen min-[901px]:border-b-0 min-[901px]:border-r min-[901px]:px-4 min-[901px]:py-[22px]">
      <a href="/dashboard" className="px-2.5 pb-4 pt-0.5 font-vault text-[1.45rem] font-bold leading-none tracking-[0.01em] text-vault-ink">
        Due<span className="text-vault-gold">Mate</span>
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
                  ? "border border-[rgba(233,185,73,0.28)] bg-[rgba(233,185,73,0.1)] text-vault-ink"
                  : "border border-transparent text-vault-muted hover:text-vault-ink"
              }`}
            >
              <span>{item.label}</span>
              {count !== null && (
                <span className="rounded-full bg-[rgba(169,178,204,0.15)] px-2 py-0.5 font-mono text-[0.65rem] text-vault-muted">
                  {item.countKey === "shops" ? `${count} shops` : item.countKey === "due" ? `${count} due` : `${count} open`}
                </span>
              )}
            </a>
          );
        })}
      </nav>
    </aside>
  );
}
