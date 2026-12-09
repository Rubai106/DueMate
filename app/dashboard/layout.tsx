import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { getMePayload } from "@/lib/auth";
import { listShops, listInvoices } from "@/lib/db";
import DashboardSidebar from "../DashboardSidebar";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

// The dashboard gate lives here (v0.11.11): one layout guards every
// /dashboard/* route — Overview, Ledger, Call Queue, Add Records,
// Settlement, Promises, Disputes. Anyone without a staff session — or
// whose password still must be changed — goes to /login before a single
// row is read. /retailer and /receipts/verify stay public by design;
// /admin already gates itself the same way.
//
// v0.11.16, tenant isolation (review P0): every row loaded here is
// scoped to the signed-in user's distributor (the admin is scoped like
// any staff account — no global view). The shared Promise Lock cap is
// still enforced server-side by lockPromiseAtomic (lockedTotalForShop),
// which returns only the permitted decision, never the other
// distributor's amounts. v0.12.0, §16 item 12: the sidebar no longer
// shows a Promise Lock percentage — the aggregate was wrong — so this
// layout no longer computes one.
export default async function DashboardLayout({ children }: { children: React.ReactNode }) {
  const me = await getMePayload(
    new Request("http://localhost/", {
      headers: { cookie: (await cookies()).toString() },
    })
  );
  if (!me.loggedIn || me.mustChangePassword) redirect("/login");
  const distributorId = me.distributorId ?? 1;
  const shops = await listShops(distributorId);
  const invoices = await listInvoices(distributorId);
  const dueCount = invoices.filter((i) => i.status === "OPEN").length;
  const disputeCount = invoices.filter((i) => i.status === "DISPUTED").length;

  return (
    <div className="min-h-screen bg-vault-navy font-vaultbody text-vault-ink antialiased min-[901px]:grid min-[901px]:grid-cols-[216px_1fr]">
      <DashboardSidebar
        counts={{ shops: shops.length, due: dueCount, disputes: disputeCount }}
      />
      <main className="min-w-0">{children}</main>
    </div>
  );
}
