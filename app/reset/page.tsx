import type { Metadata } from "next";
import { peekPasswordReset } from "@/lib/password-reset";
import { displayUsername, goldBtn } from "@/lib/ui";
import AuthShell, { MoneyStates } from "../login/AuthShell";
import ResetForm from "./ResetForm";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const metadata: Metadata = { title: "Choose a new password — DueMate", robots: { index: false } };

// Opening the link only looks at it: message apps fetch every link they see.
export default async function ResetPage({ searchParams }: { searchParams: Promise<{ token?: string }> }) {
  const { token } = await searchParams;
  const who = typeof token === "string" ? await peekPasswordReset(token) : null;
  if (!who) return (
    <AuthShell title="This link no longer works" sub="It was used, replaced by a newer one, or is more than 24 hours old. Ask for a new link." aside={<MoneyStates />}>
      <a href="/login" className={`${goldBtn} min-h-12`}>Sign in</a>
    </AuthShell>
  );
  return (
    <AuthShell title="Choose a new password" sub={<>For{" "}<b>{displayUsername(who.username)}</b>. You will be signed out on every other device.</>} aside={<MoneyStates />}>
      <ResetForm token={token!} />
    </AuthShell>
  );
}
