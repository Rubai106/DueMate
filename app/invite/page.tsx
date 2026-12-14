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
    <main className="relative z-10 mx-auto flex min-h-screen w-full max-w-md flex-col items-center justify-center px-5 py-12 text-center">
      <a href="/" className="text-[1.7rem] font-extrabold tracking-[-0.02em] text-ink">
        Due<span className="text-accent">Mate</span>
      </a>
      {peek ? (
        <>
          <h1 className="mt-6 font-display text-4xl font-black">
            Join {peek.businessName}.
          </h1>
          <p className="mx-auto mt-4 max-w-sm text-sm leading-relaxed text-muted">
            Role: {isRole(peek.invite.role) ? ROLE_LABEL[peek.invite.role] : peek.invite.role}.
            Sign in with {peek.invite.mobile}.
          </p>
          <InviteForm token={token} />
        </>
      ) : (
        <>
          <h1 className="mt-6 font-display text-4xl font-black">
            Invite not usable
          </h1>
          <div className={`${cardCls} mt-8 w-full text-left`}>
            <p className="text-sm leading-relaxed text-[#454b42]">
              Invalid, expired, or already used. Ask the owner for a new invite.
            </p>
            <a href="/login" className={`${goldBtn} mt-4 inline-block`}>
              Sign in
            </a>
          </div>
        </>
      )}
    </main>
  );
}
