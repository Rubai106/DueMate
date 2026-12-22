import { listUsers, toPublicUser, listStaffInvites } from "@/lib/db";
import { toPublicInvite } from "@/lib/invites";
import AdminPanel from "../../admin/AdminPanel";
import InvitePanel from "../../admin/InvitePanel";
import { Card, Notice, Page, PageHeader, WithRail } from "../kit";
import { TopBar } from "../ui";
import { dashboardSession } from "../tenant";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

// v0.25.0 — Settings · Team: the owner adds staff, gives each the role their
// job needs, and resets or deactivates accounts. Moved here from /admin so
// it sits inside the app. Each role sees only what it needs:
//   Owner      everything, including verifying cash and settings
//   Accountant records, credit notes, dispute decisions, exports
//   Staff      follow-up, recording cash (verified later by the owner)
//   SR         their route's shops only, on the phone workspace (/sr)
export default async function TeamPage() {
  // Tenant and role through tenant.ts, like every dashboard page (no tenant
  // for SR, must-change-password or signed-out sessions).
  const session = await dashboardSession();
  const owner = session.role === "admin";
  if (!owner) return (
    <><TopBar section="team" hideTitle /><Page><PageHeader title="Team" /><div className="mt-5 max-w-2xl"><Notice tone="info">Only the owner manages the team. Ask them to add or change an account.</Notice></div></Page></>
  );
  const [users, invites] = await Promise.all([listUsers(session.distributorId), listStaffInvites(session.distributorId)]);
  // v0.28.0: people on the left, the way to add one on the right, and what
  // each role may do underneath as a table instead of a paragraph on top.
  return (
    <>
      <TopBar section="team" hideTitle />
      <Page>
        <PageHeader title="Team" sub="Who can sign in to this workspace, and what they can do." />
        <WithRail className="mt-5" rail={<InvitePanel initialInvites={invites.map(toPublicInvite)} />}>
          <AdminPanel me={session.username} initialUsers={users.map(toPublicUser)} />
          <Card id="roles" title="What each role can do" footer="An account keeps the role it was created with. For another role, add an account with a different username and disable the old one.">
            <dl className="-my-3 divide-y divide-hairline text-sm">
              {ROLES.map(([role, can, cannot]) => (
                <div key={role} className="grid gap-x-6 gap-y-0.5 py-3 sm:grid-cols-[7rem_minmax(0,1fr)]">
                  <dt className="font-semibold">{role}</dt>
                  <dd className="leading-relaxed">{can}{cannot && <span className="block text-vault-muted">{cannot}</span>}</dd>
                </div>
              ))}
            </dl>
          </Card>
        </WithRail>
      </Page>
    </>
  );
}

const ROLES: [string, string, string?][] = [
  ["Owner", "Everything: verifies cash, approves credit notes, decides disputes, manages the team and settings."],
  ["Accountant", "Adds and imports records, prepares credit notes, decides disputes assigned to them, exports.", "Cannot verify cash."],
  ["Staff", "Follows up with retailers, records outcomes and cash received.", "The owner verifies the cash."],
  ["SR (field)", "Their route’s shops only, in the phone app: visits, cash reported, bill links.", "Does not open this dashboard."],
];
