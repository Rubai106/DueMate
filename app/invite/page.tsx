import { peekStaffInvite } from "@/lib/invites";
import { cardCls, goldBtn } from "@/lib/ui";
import InviteForm from "./InviteForm";
import { ROLE_LABEL, isRole } from "@/lib/roles";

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

  return (
    <main className="relative z-10 mx-auto max-w-md px-5 pb-24 pt-16 text-center">
      <p className="font-mono text-[11px] uppercase tracking-[0.3em] text-vault-gold">
        DueMate · Staff invite
      </p>
      {peek ? (
        <>
          <h1 className="mt-4 font-display text-4xl font-black sm:text-5xl">
            Join {peek.businessName}.
          </h1>
          <p className="mx-auto mt-4 max-w-sm text-sm leading-relaxed text-white/60">
            You were invited as {isRole(peek.invite.role) ? ROLE_LABEL[peek.invite.role] : peek.invite.role}.
            Your sign-in username will be your mobile number, {peek.invite.mobile}.
            Set your name and password to finish.
          </p>
          <InviteForm token={token} />
        </>
      ) : (
        <>
          <h1 className="mt-4 font-display text-4xl font-black sm:text-5xl">
            This invite is not usable.
          </h1>
          <div className={`${cardCls} mt-8 text-left`}>
            <p className="text-sm leading-relaxed text-white/70">
              The link is invalid, expired or already used. Ask your workspace
              owner to send a new invite.
            </p>
            <a href="/login" className={`${goldBtn} mt-4 inline-block`}>
              Go to sign in →
            </a>
          </div>
        </>
      )}
    </main>
  );
}
