import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { getMePayload } from "@/lib/auth";
import { listShops, listInvoices, listPromises } from "@/lib/db";
import { isoWeekKey } from "@/lib/rules";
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
// any staff account — no global view). The sidebar Promise Lock foot
// aggregates ONLY this distributor's shops and promises: for a retailer
// shared across distributors, the other distributor's locked amounts
// never appear here — the shared cap itself is still enforced
// server-side by lockPromiseAtomic (lockedTotalForShop), which returns
// only the permitted decision, never the other distributor's amounts.
export default async function DashboardLayout({ children }: { children: React.ReactNode }) {
  const me = getMePayload(
    new Request("http://localhost/", {
      headers: { cookie: (await cookies()).toString() },
    })
  );
  if (!me.loggedIn || me.mustChangePassword) redirect("/login");
  const distributorId = me.distributorId ?? 1;
  const shops = listShops(distributorId);
  const invoices = listInvoices(distributorId);
  const todayISO = new Date().toISOString().slice(0, 10);

  // Sidebar Promise Lock foot: this distributor's LOCKED promises in
  // the current ISO week against its own shops' weekly caps. The lock
  // is per retailer phone, so both sides aggregate per phone: promised
  // is counted once per phone, and the cap per phone is the largest
  // weekly_cap among its shops (the lock check reads the invoice's own
  // shop cap, so the max is the honest per-phone ceiling). Shops with
  // no phone are their own group. With distinct phones this is exactly
  // Σ locked vs Σ caps — all within this distributor.
  const lockByPhone = new Map<string, { promised: number; cap: number }>();
  for (const shop of shops) {
    const key = shop.phone || `shop-${shop.id}`;
    const entry = lockByPhone.get(key) ?? { promised: 0, cap: 0 };
    entry.cap = Math.max(entry.cap, shop.weekly_cap ?? 0);
    lockByPhone.set(key, entry);
  }
  const weekKey = isoWeekKey(todayISO);
  const shopById = new Map(shops.map((s) => [s.id, s]));
  for (const promise of listPromises(distributorId)) {
    if (promise.status !== "LOCKED" || isoWeekKey(promise.promised_date) !== weekKey) continue;
    const invoice = invoices.find((i) => i.id === promise.invoice_id);
    if (!invoice) continue;
    const shop = shopById.get(invoice.shop_id);
    if (!shop) continue;
    const key = shop.phone || `shop-${shop.id}`;
    const entry = lockByPhone.get(key);
    if (entry) entry.promised += promise.amount;
  }
  const lockPromised = [...lockByPhone.values()].reduce((s, e) => s + e.promised, 0);
  const lockCap = [...lockByPhone.values()].reduce((s, e) => s + e.cap, 0);
  const dueCount = invoices.filter((i) => i.status === "OPEN").length;
  const disputeCount = invoices.filter((i) => i.status === "DISPUTED").length;

  return (
    <div className="min-h-screen bg-vault-navy font-vaultbody text-vault-ink antialiased min-[901px]:grid min-[901px]:grid-cols-[216px_1fr]">
      <DashboardSidebar
        counts={{ shops: shops.length, due: dueCount, disputes: disputeCount }}
        lock={{ promised: lockPromised, cap: lockCap }}
      />
      <main className="min-w-0">{children}</main>
    </div>
  );
}
