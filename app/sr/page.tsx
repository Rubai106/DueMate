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
      <header className="flex flex-wrap items-center justify-between gap-3 border-b border-hairline bg-surface px-4 py-2.5">
        <p className="inline-flex items-center gap-2 font-vault text-[1.2rem] font-bold"><span aria-hidden="true" className="grid h-7 w-7 place-items-center rounded-lg bg-accent text-[0.9rem] font-extrabold text-white">D</span><span>Due<span className="text-vault-gold">Mate</span></span> <span className="text-sm font-normal text-vault-muted">· field</span></p>
        <StaffBar initialMe={me} />
      </header>
      <main className="mx-auto max-w-3xl px-4 pb-24 pt-5">
        <h1 className="font-vault text-[1.3rem] font-semibold">Your shops today</h1>
        <p className="mt-1 text-sm text-vault-muted">Only the shops on your routes. What you record is checked by the owner.</p>
        <p className="mt-2 inline-flex items-center gap-1.5 rounded-full bg-[#fbf1d3] px-3 py-1 text-xs font-semibold text-[#6b4a00] ring-1 ring-inset ring-[#ecd894]"><span aria-hidden="true" className="h-1.5 w-1.5 rotate-45 bg-current" />Cash you report does not reduce the bill until the owner confirms it.</p>
        <SrWorkspace />
      </main>
    </div>
  );
}
