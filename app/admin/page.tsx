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
import { goldBtn } from "@/lib/ui";
import Wordmark from "../Wordmark";
import { Notice, Page, PageHeader, WithRail } from "../dashboard/kit";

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

  const frame = (body: React.ReactNode) => (
    <div className="min-h-screen bg-vault-navy font-vaultbody text-vault-ink antialiased">
      <header className="border-b border-hairline bg-surface">
        <div className="flex h-16 items-center justify-between gap-4 px-4 sm:px-5 min-[901px]:px-7">
          <Wordmark size="md" href="/dashboard" />
          <a href="/dashboard" className="inline-flex min-h-11 items-center text-sm font-semibold text-vault-muted hover:text-vault-ink">← Back to the dashboard</a>
        </div>
      </header>
      <main><Page>{body}</Page></main>
    </div>
  );

  if (!session || session.role !== "admin") return frame(<>
    <PageHeader title="Staff accounts" />
    <div className="mt-5 max-w-xl"><Notice tone="info">This page is for admins only. Sign in as admin first.</Notice><a href="/login" className={`${goldBtn} mt-4 min-h-11`}>Sign in as admin</a></div>
  </>);
  if (me.mustChangePassword) return frame(<>
    <PageHeader title="Staff accounts" />
    <div className="mt-5 max-w-xl"><Notice>Change your password to continue — staff features stay locked until then.</Notice><a href="/login" className={`${goldBtn} mt-4 min-h-11`}>Change password</a></div>
  </>);

  // v0.11.16, tenant isolation (review P0): an admin manages only their own
  // distributor's accounts. v0.21.0: the workspace console renders ONLY for
  // the platform admin — a self-registered owner never sees another workspace.
  const users = (await listUsers(session.distributorId)).map(toPublicUser);
  const invites = (await listStaffInvites(session.distributorId)).map(toPublicInvite);
  const team = <AdminPanel me={session.username} title="Staff accounts" initialUsers={users} />;
  if (!session.isPlatformAdmin) return frame(<>
    <PageHeader title="Staff accounts" />
    <WithRail className="mt-5" rail={<InvitePanel initialInvites={invites} />}>{team}</WithRail>
  </>);

  const [rows, plans, rateCards, aiCost] = await Promise.all([listWorkspacesForPlatform(), listPlans(), listRateCards(), aiCostReport()]);
  const planOf = await effectivePlanSummaries(rows.map((w) => w.id));
  const workspaces = rows.map((w) => ({
    plan: planOf.get(w.id) ?? null,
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
  const count = (s: string) => workspaces.filter((w) => w.status === s).length;
  const trials = count("trial"), suspended = count("suspended");

  // v0.28.0: the console used to be one 4,000px centred column with the
  // operator's own staff on top. Workspaces come first, as one row each; the
  // forms used once a month are folded; the operator's own team sits last.
  return frame(<>
    <PageHeader title="Platform console" sub="Every workspace, the plans they can be given, and what AI use costs." />
    <dl className="mt-5 grid grid-cols-2 gap-px overflow-hidden rounded-xl border border-hairline bg-hairline shadow-card lg:grid-cols-4">
      {([["Workspaces", workspaces.length, ""], ["On trial", trials, trials ? "waiting for approval" : ""], ["Suspended", suspended, ""],
        ["AI requests without a price", aiCost.unpricedEvents, `of ${aiCost.totalEvents} measured`]] as const).map(([k, v, note]) => (
        <div key={k} className="bg-surface px-4 py-3">
          <dt className="text-xs font-medium text-vault-muted">{k}</dt>
          <dd className="mt-0.5 text-[1.3rem] font-semibold leading-tight tabular-nums">{v}{note && <span className="ml-1.5 text-xs font-normal text-vault-muted">{note}</span>}</dd>
        </div>
      ))}
    </dl>
    <div className="mt-5 grid gap-5">
      <WorkspaceConsole
        ownDistributorId={session.distributorId}
        initialPlans={plans.map((p) => ({ ...p, priceLabel: planPriceLabel(p) }))}
        initialRateCards={rateCards}
        initialAiCost={aiCost}
        initialWorkspaces={workspaces}
      />
      <div className="grid items-start gap-5 lg:grid-cols-2 xl:grid-cols-3">
        {team}
        <InvitePanel initialInvites={invites} />
        <DocsSettingsPanel />
      </div>
    </div>
  </>);
}
