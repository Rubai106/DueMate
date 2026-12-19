import { cookies } from "next/headers";
import { getSessionUser, getMePayload } from "@/lib/auth";
import { listUsers, toPublicUser, listStaffInvites, listWorkspacesForPlatform } from "@/lib/db";
import { redirect } from "next/navigation";
import { toPublicInvite } from "@/lib/invites";
import { trialDaysLeft, workspaceStatus } from "@/lib/workspace";
import { aiCostReport, effectivePlanSummaries, listPlans, listRateCards, planPriceLabel } from "@/lib/plans";
import AdminPanel from "./AdminPanel";
import InvitePanel from "./InvitePanel";
import WorkspaceConsole from "./WorkspaceConsole";
import DocsSettingsPanel from "./DocsSettingsPanel";
// v0.16.0, P2 batch, audit J-P2-02: shared Vault atoms — the cards
// and buttons used to be the old navy/gold versions inline here.
import { goldBtn, cardCls } from "@/lib/ui";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

// Admin-only page. The server checks the session cookie directly; anyone
// else sees the sign-in message instead of the account list.
export default async function AdminPage() {
  const cookieHeader = (await cookies()).toString();
  const req = new Request("http://localhost/admin", {
    headers: { cookie: cookieHeader },
  });
  const session = await getSessionUser(req);
  const me = await getMePayload(req);
  // v0.25.0: a workspace owner manages their team in Settings · Team.
  // /admin remains the platform operator's console (workspaces, plans).
  if (session && session.role === "admin" && !session.isPlatformAdmin && !me.mustChangePassword) redirect("/dashboard/team");

  return (
    <main className="relative z-10 mx-auto max-w-2xl px-5 pb-24 pt-16 text-center">
      <p className="font-mono text-[11px] uppercase tracking-[0.3em] text-vault-gold">DueMate · Staff admin</p>
      <h1 className="mt-4 font-display text-4xl font-black sm:text-5xl">
        Staff{" "}accounts.
      </h1>

      <div className="mt-8">
        {!session || session.role !== "admin" ? (
          <div className={`${cardCls} text-left`}>
            <p className="text-sm leading-relaxed text-vault-muted">
              This page is for admins only. Sign in as admin first.
            </p>
            <a
              href="/login"
              className={`${goldBtn} mt-4 inline-block`}
            >
              Sign in as admin →
            </a>
          </div>
        ) : me.mustChangePassword ? (
          <div className={`${cardCls} text-left`}>
            <p className="rounded-xl border border-amber-400/40 bg-amber-400/10 px-4 py-2.5 text-sm text-[#7a5500]">
              Change your password to continue — staff features stay locked until then.
            </p>
            <a
              href="/login"
              className={`${goldBtn} mt-4 inline-block`}
            >
              Change password →
            </a>
          </div>
        ) : (
          // v0.11.16, tenant isolation (review P0): an admin manages
          // only their own distributor's accounts. v0.21.0: the
          // invite panel is the same scope; the workspace console
          // renders ONLY for the platform admin — a self-registered
          // owner never sees another workspace.
          <div className="space-y-6">
            <AdminPanel
              initialUsers={(await listUsers(session.distributorId)).map(toPublicUser)}
            />
            <InvitePanel
              initialInvites={(await listStaffInvites(session.distributorId)).map(toPublicInvite)}
            />
            {session.isPlatformAdmin && <DocsSettingsPanel />}
            {session.isPlatformAdmin && (
              <WorkspaceConsole
                ownDistributorId={session.distributorId}
                initialPlans={(await listPlans()).map((p) => ({ ...p, priceLabel: planPriceLabel(p) }))}
                initialRateCards={await listRateCards()}
                initialAiCost={await aiCostReport()}
                initialWorkspaces={await (async () => {
                  const rows = await listWorkspacesForPlatform();
                  const plans = await effectivePlanSummaries(rows.map((w) => w.id));
                  return rows.map((w) => ({
                  plan: plans.get(w.id) ?? null,
                  id: w.id,
                  name: w.name,
                  status: workspaceStatus(w),
                  ownerName: w.owner_name ?? "",
                  ownerMobile: w.owner_mobile ?? "",
                  ownerContactVerified: Boolean(w.owner_mobile_verified_at),
                  createdAt: w.created_at,
                  trialEndsAt: w.trial_ends_at,
                  trialDaysLeft: trialDaysLeft(w),
                  approvedAt: w.approved_at,
                  suspendedAt: w.suspended_at,
                  shops: Number(w.shop_count),
                  invoices: Number(w.invoice_count),
                  users: Number(w.user_count),
                  }));
                })()}
              />
            )}
          </div>
        )}
      </div>

      <div className="mt-6">
        <a
          href="/dashboard"
          className="inline-block rounded-lg border border-hairline px-5 py-2.5 text-sm font-semibold text-vault-muted transition-colors hover:border-vault-gold hover:text-vault-ink"
        >
          ← Back to the dashboard
        </a>
      </div>
    </main>
  );
}
