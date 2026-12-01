import {
  listShops, listInvoices, listPromises, getPermissions,
  paymentHistoryForShop, listCallsForInvoice, openDisputeReason,
} from "@/lib/db";
import PriorityQueue from "../../PriorityQueue";
import CallPanel from "../../CallPanel";
import LiveCall from "../../LiveCall";
import AutoCallLive from "../../AutoCallLive";
import { prioritise } from "@/lib/rules";
import { cardCls, Kicker, SectionHeading, TopBar } from "../ui";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

// Call Queue (v0.11.11): this page shows only the call queue and the
// Bangla call demo that belongs with it — nothing else.
export default async function QueuePage() {
  const shops = listShops();
  const invoices = listInvoices();
  const promises = listPromises();

  // Default-deny (v0.11.0, Phase 2 item 2d): a shop with no permission
  // record is NOT callable, so the fallback here is false, not true.
  const permissions = getPermissions();
  const todayISO = new Date().toISOString().slice(0, 10);
  const shopPromiseStats = (shopId: number) => {
    const ps = promises.filter((p) => p.shop_id === shopId);
    return { kept: ps.filter((p) => p.status === "KEPT").length, total: ps.length };
  };
  const queueInput = invoices
    .filter((i) => i.status !== "SETTLED")
    .map((i) => {
      const st = shopPromiseStats(i.shop_id);
      const hist = paymentHistoryForShop(i.shop_id);
      return {
        amount: i.amount, dueDateISO: i.due_date,
        keptPromises: st.kept, totalPromises: st.total, disputeOpen: i.status === "DISPUTED",
        paidOnTime: hist.paidOnTime, totalPaid: hist.totalPaid,
        inv: i,
      };
    });
  const queueRows = prioritise(queueInput, todayISO).map((r) => {
    const q = queueInput[r.index];
    const latest = listCallsForInvoice(q.inv.id)[0];
    return {
      shopName: shops.find((s) => s.id === q.inv.shop_id)?.name ?? "",
      number: q.inv.number, amount: q.inv.amount, dueDate: q.inv.due_date,
      score: r.score, reason: r.reason, disputed: q.disputeOpen,
      invoiceId: q.inv.id,
      permission: permissions.get(q.inv.shop_id) ?? false,
      latestCall: latest
        ? { status: latest.status, outcome: latest.outcome, createdAt: latest.created_at }
        : null,
    };
  });

  const byShop = new Map<number, typeof invoices>();
  for (const inv of invoices) {
    const arr = byShop.get(inv.shop_id) ?? [];
    arr.push(inv);
    byShop.set(inv.shop_id, arr);
  }
  const callShops = shops
    .map((shop) => {
      const invs = byShop.get(shop.id) ?? [];
      const primary = invs.find((i) => i.status === "DISPUTED") ?? invs.find((i) => i.status === "OPEN");
      if (!primary) return null;
      return {
        shopId: shop.id, shopName: shop.name, invoiceId: primary.id,
        number: primary.number, amount: primary.amount,
        disputed: primary.status === "DISPUTED",
        disputeReason: primary.status === "DISPUTED" ? openDisputeReason(primary.id) : null,
        permission: permissions.get(shop.id) ?? false,
        phone: shop.phone,
      };
    })
    .filter((x) => x !== null)
    // Default the demo to a shop that can actually be called
    // (v0.11.11, review item 12): the list was in shop order, so
    // Rahela Store INV-219 — the one invoice with a dispute open —
    // came first and the demo opened blocked. Callable shops first.
    .sort((a, b) => Number(!b.disputed && b.permission) - Number(!a.disputed && a.permission));

  return (
    <>
      <TopBar section="call queue" />

      <div className="px-5 pb-24 pt-6 min-[901px]:px-7 min-[901px]:pt-[26px]">
        <section aria-label="Call queue" className={cardCls}>
          <Kicker>Call Queue · Call first</Kicker>
          <h2 className="mt-2 font-vault text-[1.05rem] font-semibold">In this order</h2>
          <div className="mt-4">
            <PriorityQueue rows={queueRows} />
          </div>
        </section>

        {/* CALLING SERVER — LIVE (v0.11.14) */}
        <section id="calling-server" className="mt-12 scroll-mt-4">
          <Kicker>Calling server — live</Kicker>
          <SectionHeading>
            The worker,{" "}<span className="italic text-vault-gold">as it dials.</span>
          </SectionHeading>
          <div className="mt-6">
            <AutoCallLive />
          </div>
          <p className="mx-auto mt-6 max-w-md text-xs leading-relaxed text-vault-muted/70">
            The calling server dials overdue invoices on its own, inside the hours the admin
            sets, and only where calls are allowed. Every attempt is logged with its real
            outcome — a call that never reached a phone is shown as failed, with the reason.
          </p>
        </section>

        {/* BANGLA AI CALL — DEMO */}
        <section id="call" className="mt-12 scroll-mt-4">
          <Kicker>Bangla AI call — demo</Kicker>
          <SectionHeading>
            Try the Bangla call{" "}<span className="italic text-vault-gold">in your browser.</span>
          </SectionHeading>
          <div className="mt-6 grid gap-4 lg:grid-cols-2">
            <LiveCall shops={callShops} />
            <CallPanel shops={callShops} />
          </div>
          <p className="mx-auto mt-6 max-w-md text-xs leading-relaxed text-vault-muted/70">
            Demo — browser only, not a phone call. You play the retailer and
            the real AI answers in Bangla. No live phone calls yet — no
            provider has verified a number, so the call queue&apos;s
            &ldquo;Call by phone&rdquo; button is not a working call either.
          </p>
        </section>
      </div>
    </>
  );
}
