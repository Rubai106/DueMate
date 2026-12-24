import { getAdjustmentPolicy, listUsers, toPublicUser, listStaffInvites } from "@/lib/db";
import { canDecideDisputes } from "@/lib/disputes";
import { toPublicInvite } from "@/lib/invites";
import { canApproveAdjustment, canExport, canImport, canPrepareAdjustment, canReviewFieldVisits, isOwner, ROLES, ROLE_LABEL } from "@/lib/roles";
import AdminPanel from "../../admin/AdminPanel";
import InvitePanel from "../../admin/InvitePanel";
import { Disclosure, Notice, Page, PageHeader, Section, primaryBtn } from "../kit";
import { OpenSheet } from "../SideSheet";
import { TopBar } from "../ui";
import { dashboardSession } from "../tenant";
import RoleGrid, { type RoleTask } from "./RoleGrid";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

// Settings · Team: the people first, then who may do what. The owner adds
// staff, gives each the role their job needs, and resets or disables accounts.
export default async function TeamPage() {
  // Tenant and role through tenant.ts, like every dashboard page (no tenant
  // for SR, must-change-password or signed-out sessions).
  const session = await dashboardSession();
  const owner = session.role === "admin";
  if (!owner) return (
    <><TopBar section="team" hideTitle /><Page><PageHeader title="Team" /><div className="mt-5 max-w-2xl"><Notice tone="info">Only the owner manages the team. Ask them to add or change an account.</Notice></div></Page></>
  );
  const [users, invites, policy] = await Promise.all([listUsers(session.distributorId), listStaffInvites(session.distributorId), getAdjustmentPolicy(session.distributorId)]);
  // The answers come from the functions the server checks (lib/roles.ts,
  // lib/disputes.ts). An SR works in the field app, on their own route's shops.
  const row = (task: string, may: (role: string) => boolean, sr: boolean | string = false): RoleTask => ({ task, can: ROLES.map((r) => (r === "sr" ? sr : may(r))) });
  const tasks = [
    row("Follow up shops and note what they said", () => true, "Own route"),
    row("Write down cash received", () => true, "Own route"),
    row("Confirm cash, so it counts as paid", isOwner),
    row("Add and import shops and bills", canImport),
    row("Prepare credit notes", canPrepareAdjustment),
    row("Approve credit notes", (r) => canApproveAdjustment(r, policy.adjustment_approval)),
    row("Decide problems with bills", canDecideDisputes),
    row("Check field visits", canReviewFieldVisits),
    row("See late bills and totals, and export", canExport),
    row("Manage the team, plan and settings", isOwner),
  ];
  return (
    <>
      <TopBar section="team" hideTitle />
      <Page>
        <PageHeader title="Team" sub="Who can sign in to this workspace, and what they can do."
          actions={<OpenSheet event="duemate:invite" className={primaryBtn}>Invite someone</OpenSheet>} />
        <div className="mt-6 grid gap-6">
          <InvitePanel initialInvites={invites.map(toPublicInvite)} button={false} />
          <AdminPanel me={session.username} initialUsers={users.map(toPublicUser)} />
        </div>
        <Section id="roles" title="What each role can do" className="mt-10">
          <div className="mt-3"><RoleGrid roles={ROLES.map((r) => ROLE_LABEL[r].replace(/ \(field\)$/, ""))} tasks={tasks} /></div>
          <Disclosure summary="Changing someone's role" className="mt-3"><p>An account keeps the role it was created with. For another role, add an account with a different username and disable the old one. A problem assigned to one person is decided by them or the owner.</p></Disclosure>
        </Section>
      </Page>
    </>
  );
}
