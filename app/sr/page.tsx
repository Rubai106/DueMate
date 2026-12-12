import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { getMePayload } from "@/lib/auth";
import StaffBar from "../StaffBar";
import SrWorkspace from "../SrWorkspace";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

// v0.22.0 — the SR field workspace. Only SR accounts; everything shown
// comes from /api/sr/*, which is scoped to the shops on the SR's routes.
export default async function SrPage() {
  const me = await getMePayload(new Request("http://localhost/", { headers: { cookie: (await cookies()).toString() } }));
  if (!me.loggedIn || me.mustChangePassword) redirect("/login");
  if (me.role !== "sr") redirect("/dashboard");
  return (
    <div className="min-h-screen bg-vault-navy font-vaultbody text-vault-ink antialiased">
      <header className="flex flex-wrap items-center justify-between gap-3 border-b border-[rgba(169,178,204,0.18)] px-4 py-3">
        <p className="font-vault text-[1.25rem] font-bold">Due<span className="text-vault-gold">Mate</span> <span className="text-sm font-normal text-vault-muted">· field</span></p>
        <StaffBar initialMe={me} />
      </header>
      <main className="mx-auto max-w-3xl px-4 pb-24 pt-5">
        <h1 className="font-vault text-[1.3rem] font-semibold">Your shops today</h1>
        <p className="mt-1 text-sm text-vault-muted">Only the shops on your routes. What you record is checked by the owner — cash you report does not reduce the bill until the owner confirms it.</p>
        <SrWorkspace />
      </main>
    </div>
  );
}
