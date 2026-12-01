"use client";
import { useState } from "react";

// Design 1 "Vault Sidebar" (v0.11.8 dashboard rebuild) — the left menu
// from the picked gold design. 216px on desktop, a wrapping top row on
// narrow screens (Promise Lock foot hidden there). Nav items are
// anchors to the dashboard's own sections, not dead links: Overview,
// Ledger, Call Queue, Add Records, Settlement, Promises, Disputes.
// Counts are live (shops, due invoices, open disputes). The foot shows
// this week's Promise Lock live: LOCKED promises this ISO week against
// the shops' weekly caps — never the mockup's ৳50,000.
export interface SidebarCounts {
  shops: number;
  due: number;
  disputes: number;
}

export interface SidebarLock {
  promised: number;
  cap: number;
}

const fmt = (n: number) => "৳" + n.toLocaleString("en-IN");

const NAV: { href: string; label: string; countKey?: keyof SidebarCounts }[] = [
  { href: "#overview", label: "Overview" },
  { href: "#ledger", label: "Ledger", countKey: "shops" },
  { href: "#queue", label: "Call Queue", countKey: "due" },
  { href: "#add-records", label: "Add Records" },
  { href: "#settlement", label: "Settlement" },
  { href: "#promises", label: "Promises" },
  { href: "#disputes", label: "Disputes", countKey: "disputes" },
];

export default function DashboardSidebar({
  counts,
  lock,
}: {
  counts: SidebarCounts;
  lock: SidebarLock;
}) {
  const [active, setActive] = useState("#overview");
  const pct = lock.cap > 0 ? Math.min(100, Math.round((lock.promised / lock.cap) * 100)) : 0;

  return (
    <aside className="flex flex-col gap-1 border-b border-[rgba(169,178,204,0.18)] bg-vault-side px-4 py-4 min-[901px]:sticky min-[901px]:top-0 min-[901px]:h-screen min-[901px]:border-b-0 min-[901px]:border-r min-[901px]:px-4 min-[901px]:py-[22px]">
      <a href="#overview" onClick={() => setActive("#overview")} className="px-2.5 pb-4 pt-0.5 font-vault text-[1.45rem] font-bold leading-none tracking-[0.01em] text-vault-ink">
        Due<span className="text-vault-gold">Mate</span>
      </a>
      <nav className="flex flex-wrap gap-1 min-[901px]:flex-col min-[901px]:flex-nowrap" aria-label="Dashboard sections">
        {NAV.map((item) => {
          const isActive = active === item.href;
          const count = item.countKey !== undefined ? counts[item.countKey] : null;
          return (
            <a
              key={item.href}
              href={item.href}
              onClick={() => setActive(item.href)}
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
      <div className="mt-auto hidden rounded-xl border border-[rgba(169,178,204,0.18)] p-3.5 min-[901px]:block">
        <p className="font-mono text-[0.62rem] uppercase tracking-[0.18em] text-vault-gold">Promise Lock</p>
        <p className="mt-1.5 font-vault text-[1.3rem] font-semibold leading-none text-vault-goldsoft">
          {lock.cap > 0 ? `${pct}% of cap` : "No cap set"}
        </p>
        <div className="mt-3 h-2 overflow-hidden rounded-full bg-[rgba(169,178,204,0.15)]">
          <div className="h-full rounded-full bg-vault-gold" style={{ width: `${pct}%` }} />
        </div>
        <p className="mt-2 text-[0.8rem] text-vault-muted">
          {fmt(lock.promised)} promised this week · {fmt(Math.max(0, lock.cap - lock.promised))} left
        </p>
      </div>
    </aside>
  );
}
