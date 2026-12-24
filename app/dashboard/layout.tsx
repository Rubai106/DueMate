import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { getMePayload } from "@/lib/auth";
import { getWorkspace } from "@/lib/db";
import { sidebarCounts } from "./counts";
import { onboardingProgress } from "@/lib/intelligence-db";
import { trialDaysLeft, workspaceStatus } from "@/lib/workspace";
import type { SidebarFoot } from "../DashboardSidebar";
import DashboardSidebar from "../DashboardSidebar";
import SoftNav from "./SoftNav";
import Toasts from "./Toasts";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

// The dashboard gate lives here (v0.11.11): one layout guards every
// /dashboard/* route — Overview, Ledger, Call Queue, Add Records,
// Settlement, Promises, Disputes. Anyone without a staff session — or
// whose password still must be changed — goes to /login before a single
// row is read. /retailer and /receipts/verify stay public by design;
// /admin already gates itself the same way.
//
// v0.11.16, tenant isolation (review P0): every row loaded here is
// scoped to the signed-in user's distributor (the admin is scoped like
// any staff account — no global view). The shared Promise Lock cap is
// still enforced server-side by lockPromiseAtomic (lockedTotalForShop),
// which returns only the permitted decision, never the other
// distributor's amounts. v0.12.0, §16 item 12: the sidebar no longer
// shows a Promise Lock percentage — the aggregate was wrong — so this
// layout no longer computes one.
export default async function DashboardLayout({ children }: { children: React.ReactNode }) {
  const me = await getMePayload(
    new Request("http://localhost/", {
      headers: { cookie: (await cookies()).toString() },
    })
  );
  if (!me.loggedIn || me.mustChangePassword) redirect("/login");
  // v0.22.0: an SR works only in the field workspace (their routes' shops).
  if (me.role === "sr") redirect("/sr");
  const distributorId = me.distributorId ?? 1;
  // v0.22.0: counted in SQL — loading every invoice for two numbers was
  // the slowest part of every dashboard page at 50,000 invoices.
  const counts = await sidebarCounts(distributorId);
  // Sidebar foot (design apply): workspace/trial status + Getting
  // Started progress from the existing workspace row and the same
  // onboardingProgress steps the Getting Started page shows. A failed
  // read omits the foot — it must never block the dashboard.
  let foot: SidebarFoot | null = null;
  try {
    const [workspace, onboarding] = await Promise.all([
      getWorkspace(distributorId),
      onboardingProgress(distributorId),
    ]);
    const status = workspaceStatus(workspace);
    const days = trialDaysLeft(workspace);
    const next = onboarding.steps.find((step) => !step.done);
    foot = {
      workspaceName: workspace?.name ?? "Workspace",
      statusLine:
        status === "trial"
          ? days > 0
            ? `Trial · ${days} day${days === 1 ? "" : "s"} left`
            : "Trial ended — bookkeeping stays open"
          : status === "suspended"
            ? "Suspended"
            : "Approved workspace",
      doneCount: onboarding.doneCount,
      totalSteps: onboarding.steps.length,
      nextStep: next ? { label: next.label, href: next.href } : null,
    };
  } catch {
    foot = null;
  }

  return (
    <div className="min-h-screen bg-surface font-vaultbody text-vault-ink antialiased min-[901px]:grid min-[901px]:grid-cols-[240px_minmax(0,1fr)]">
      <div className="bg-accent-deep"><DashboardSidebar counts={counts} foot={foot} role={String(me.role ?? "staff")} /></div>
      <main className="min-w-0 max-[900px]:pb-24">{children}</main>
      <SoftNav /><Toasts />
    </div>
  );
}
