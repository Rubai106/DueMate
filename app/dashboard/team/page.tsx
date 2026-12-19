import { listUsers, toPublicUser, listStaffInvites } from "@/lib/db";
import { toPublicInvite } from "@/lib/invites";
import AdminPanel from "../../admin/AdminPanel";
import InvitePanel from "../../admin/InvitePanel";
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
  return (
    <>
      <TopBar section="team" />
      <div className="mx-auto max-w-[920px] px-5 pb-24 pt-5 min-[901px]:px-7">
        {!owner ? (
          <p className="rounded-md border border-hairline bg-vault-panel px-4 py-3 text-sm">Only the owner manages the team.</p>
        ) : (
          <div className="grid grid-cols-[minmax(0,1fr)] gap-6">
            <dl className="grid gap-x-6 gap-y-1 rounded-md border border-hairline bg-vault-panel p-4 text-sm sm:grid-cols-[8rem_1fr]">
              <dt className="font-semibold">Owner</dt><dd className="text-vault-muted">Everything: verifies cash, approves credit notes, decides disputes, manages the team and settings.</dd>
              <dt className="font-semibold">Accountant</dt><dd className="text-vault-muted">Adds and imports records, prepares credit notes, decides disputes assigned to them, exports. Cannot verify cash.</dd>
              <dt className="font-semibold">Staff</dt><dd className="text-vault-muted">Follows up with retailers, records outcomes and cash received (the owner verifies it).</dd>
              <dt className="font-semibold">SR</dt><dd className="text-vault-muted">Field app only: their route&apos;s shops, visits, cash reported, bill links.</dd>
            </dl>
            <AdminPanel initialUsers={(await listUsers(session.distributorId)).map(toPublicUser)} />
            <InvitePanel initialInvites={(await listStaffInvites(session.distributorId)).map(toPublicInvite)} />
          </div>
        )}
      </div>
    </>
  );
}
