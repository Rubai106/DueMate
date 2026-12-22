import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { getMePayload } from "@/lib/auth";
import StaffBar from "../StaffBar";
import SrWorkspace from "../SrWorkspace";
import { Page, PageHeader } from "../dashboard/kit";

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
      <header className="flex flex-wrap items-center justify-between gap-3 border-b border-hairline bg-surface px-4 py-2 sm:px-5 min-[901px]:px-7">
        <p className="inline-flex items-center gap-2 font-vault text-[1.2rem] font-bold"><span aria-hidden="true" className="grid h-7 w-7 place-items-center rounded-lg bg-accent text-[0.9rem] font-extrabold text-white">D</span><span>Due<span className="text-vault-gold">Mate</span></span> <span className="text-sm font-normal text-vault-muted">· field</span></p>
        <StaffBar initialMe={me} />
      </header>
      {/* v0.28.0: the same page frame as the dashboard, so a wide screen is used. */}
      <main>
        <Page>
          <PageHeader title="Your shops today" sub="Only the shops on your routes. What you record is checked by the owner." />
          <p className="mt-1 text-sm font-medium text-[#6b4a00]">Cash you report does not reduce the bill until the owner confirms it.</p>
          <SrWorkspace />
        </Page>
      </main>
    </div>
  );
}
