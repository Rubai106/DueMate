import { peekStaffInvite } from "@/lib/invites";
import { goldBtn } from "@/lib/ui";
import InviteForm from "./InviteForm";
import { ROLE_LABEL, isRole } from "@/lib/roles";
import AuthShell, { MoneyStates } from "../login/AuthShell";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

// Staff invite landing (v0.21.0). Opening this page only PEEKS at
// the invite — previews and scanners fetch every URL they see, so
// the invite is consumed by the accept form's POST, never by this
// GET. An unusable link gets one plain message, whatever the reason.
export default async function InvitePage({
  searchParams,
}: {
  searchParams: Promise<{ token?: string }>;
}) {
  const { token = "" } = await searchParams;
  const peek = token ? await peekStaffInvite(token) : null;

  if (!peek) return (
    <AuthShell title="Invite not usable" sub="Invalid, expired, or already used. Ask the owner for a new invite." aside={<MoneyStates />}>
      <a href="/login" className={`${goldBtn} min-h-12`}>Sign in</a>
      <p className="mt-3 text-sm text-muted">Already joined? Sign in with your mobile number.</p>
    </AuthShell>
  );

  const role = isRole(peek.invite.role) ? ROLE_LABEL[peek.invite.role] : peek.invite.role;
  return (
    <AuthShell title={<>Join {peek.businessName}</>} sub="Set your name and a password to start." aside={<MoneyStates />}>
      <dl className="mb-6 grid grid-cols-2 gap-4 border-y border-hairline py-3.5 text-sm">
        <div><dt className="text-muted">Your role</dt><dd className="mt-0.5 font-semibold">{role}</dd></div>
        <div><dt className="text-muted">You will sign in with</dt><dd className="mt-0.5 font-semibold tabular-nums">{peek.invite.mobile}</dd></div>
      </dl>
      <InviteForm token={token} />
    </AuthShell>
  );
}
