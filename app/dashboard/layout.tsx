import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { getMePayload } from "@/lib/auth";
import { listShops, listInvoices, lockedTotalForShop } from "@/lib/db";
import DashboardSidebar from "../DashboardSidebar";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

// The dashboard gate lives here (v0.11.11): one layout guards every
// /dashboard/* route — Overview, Ledger, Call Queue, Add Records,
// Settlement, Promises, Disputes. Anyone without a staff session — or
// whose password still must be changed — goes to /login before a single
// row is read. /retailer and /receipts/verify stay public by design;
// /admin already gates itself the same way.
export default async function DashboardLayout({ children }: { children: React.ReactNode }) {
  const me = getMePayload(
    new Request("http://localhost/", {
      headers: { cookie: (await cookies()).toString() },
    })
  );
  if (!me.loggedIn || me.mustChangePassword) redirect("/login");
  const shops = listShops();
  const invoices = listInvoices();
  const todayISO = new Date().toISOString().slice(0, 10);

  // Sidebar Promise Lock foot: LOCKED promises in the current ISO week
  // against the shops' weekly caps. The lock is per retailer phone, so
  // both sides aggregate per phone: promised is counted once per phone,
  // and the cap per phone is the largest weekly_cap among its shops
  // (the lock check reads the invoice's own shop cap, so the max is
  // the honest per-phone ceiling). Shops with no phone are their own
  // group. With distinct phones this is exactly Σ locked vs Σ caps.
  const lockByPhone = new Map<string, { promised: number; cap: number }>();
  for (const shop of shops) {
    const key = shop.phone || `shop-${shop.id}`;
    const entry = lockByPhone.get(key) ?? { promised: 0, cap: 0 };
    entry.cap = Math.max(entry.cap, shop.weekly_cap ?? 0);
    lockByPhone.set(key, entry);
  }
  for (const [key, entry] of lockByPhone) {
    const shop = shops.find((s) => (s.phone || `shop-${s.id}`) === key)!;
    entry.promised = lockedTotalForShop(shop.id, todayISO);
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
