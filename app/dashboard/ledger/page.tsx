import {
  listShops, listInvoices, listPromises,
  invoicePaidTotals, getResolutionNote,
} from "@/lib/db";
import LedgerCards, { type LedgerCard } from "../../LedgerCards";
import { shiftDueDate } from "@/lib/rules";
import { formatDateBD, dhakaTodayISO, isPromiseExpired } from "@/lib/dates";
import { isUsableBDPhone } from "@/lib/phones";
import { cardCls, Kicker, TopBar } from "../ui";
import { dashboardDistributorId } from "../tenant";
import { formatTaka } from "@/lib/format";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const pillCls: Record<string, string> = {
  OPEN: "bg-vault-gold/15 text-vault-goldsoft",
  DISPUTED: "bg-red-400/15 text-red-300",
  SETTLED: "bg-emerald-400/15 text-emerald-300",
};

// Ledger (v0.11.11): this page shows only the ledger — the same rows the
// old stacked dashboard showed, on their own route.
export default async function LedgerPage() {
  // v0.11.16, tenant isolation (review P0): this distributor's rows only.
  const distributorId = await dashboardDistributorId();
  const shops = await listShops(distributorId);
  const allocations=await invoicePaidTotals(distributorId);
  const invoices = await listInvoices(distributorId);
  const promises = await listPromises(distributorId);
  // v0.17.0, F-01: the Dhaka date, so an expired promise does not
  // read as "Promise locked" here.
  const todayISO = dhakaTodayISO();

  const byShop = new Map<number, typeof invoices>();
  for (const inv of invoices) {
    const arr = byShop.get(inv.shop_id) ?? [];
    arr.push(inv);
    byShop.set(inv.shop_id, arr);
  }
  const promiseFor = (invoiceId: number) => promises.find((p) => p.invoice_id === invoiceId);

  // A shop whose primary invoice is SETTLED owes nothing, so it is
  // not listed under "who owes what" (v0.11.11, review item 8) — a
  // settled invoice belongs on the Settlement page, not here. A shop
  // with no invoices at all still gets a card, so the list never
  // silently drops a shop.
  const cards: LedgerCard[] = await Promise.all(shops
    .filter((shop) => {
      const invs = byShop.get(shop.id) ?? [];
      const primary =
        invs.find((i) => i.status === "DISPUTED") ??
        invs.find((i) => i.status === "OPEN") ??
        invs.find(i=>i.status!=="SETTLED") ?? invs[0];
      return primary?.status !== "SETTLED";
    })
    .map(async (shop) => {
    const invs = byShop.get(shop.id) ?? [];
    const primary =
      invs.find((i) => i.status === "DISPUTED") ??
      invs.find((i) => i.status === "OPEN") ??
      invs.find(i=>i.status!=="SETTLED") ?? invs[0];
    const outstanding=invs.filter(i=>i.status!=="SETTLED").reduce((sum,i)=>sum+Math.max(0,i.amount-(allocations.get(i.id)??0)),0);
    // v0.14.0, Batch 3, audit J-P1-14: flag the row when the shop has
    // no usable phone — the failure used to surface only at call time.
    const phoneWarning = !isUsableBDPhone(shop.phone);
    if (!primary) {
      return { shopName: shop.name, amount: 0, pill: "No invoices", pillCls: pillCls.OPEN, meta: "", detail: "No invoices yet for this shop.", phoneWarning };
    }
    const amount = invs.reduce((sum,i)=>sum+Number(i.collectible??0),0);
    const prom = promiseFor(primary.id);
    // A partially-paid invoice shows what is left, not just its total
    // (v0.11.1: bKash installments leave it OPEN until fully covered).
    const primaryPaid = allocations.get(primary.id)??0;
    const primaryRemaining = Math.max(0, primary.amount - primaryPaid);
    const meta =
      primary.status === "OPEN" && primaryPaid > 0
        ? `Invoice ${primary.number} · ${formatTaka(primary.amount)} · ${formatTaka(primaryPaid)} paid, ${formatTaka(primaryRemaining)} left · due ${formatDateBD(primary.due_date)}`
        : `Invoice ${primary.number} · ${formatTaka(primary.amount)} · due ${formatDateBD(primary.due_date)}`;
    // What was agreed when a dispute was resolved (smooth dispute flow):
    // shown under the invoice on the staff dashboard. A still-open
    // dispute shows no note — only a resolved one does.
    const resolutionNote = primary.status !== "DISPUTED" ? await getResolutionNote(primary.id) : null;
    const metaWithNote = [meta,`Accounting remainder ${formatTaka(outstanding)} across this shop`,resolutionNote && `Agreed: “${resolutionNote}”`].filter(Boolean).join(" · ");
    if (primary.status === "DISPUTED") {
      return {
        shopName: shop.name, amount, pill: "Dispute open · no ask", pillCls: pillCls.DISPUTED, meta: metaWithNote,
        detail: "A dispute is open, so the system stays silent about money. A person reviews the reported issue.",
        href: "/dashboard/disputes", hrefLabel: "Open the dispute →", phoneWarning,
      };
    }
    // v0.17.0, F-01: an expired promise is broken, not locked — it
    // reads as "In the call queue" below, not "Promise locked".
    if (primary.status!=="OPEN" && primary.status!=="DISPUTED") return {
      shopName:shop.name,amount,pill:"Collection paused",pillCls:pillCls.DISPUTED,meta:metaWithNote,
      detail:primary.status==="HISTORICAL_REVIEW"?(primary.historical_stage==="reconciliation"?"Historical review complete — the owner must reconcile the unverified remainder.":"Historical payment evidence requires owner review."):"Review the invoice hold before follow-up.",
      href:"/dashboard/settlement",hrefLabel:"Review records →",phoneWarning};
    if (prom && prom.status === "LOCKED" && !isPromiseExpired(prom.status, prom.promised_date, todayISO)) {
      const eff = prom.promised_date;
      return {
        shopName: shop.name, amount, pill: "Promise locked", pillCls: pillCls.OPEN, meta: metaWithNote,
        detail: `Payment promised for ${eff}. One reminder, the day before — then quiet.`,
        href: "/dashboard/promises", hrefLabel: "Open the promise →", phoneWarning,
      };
    }
    return {
      shopName: shop.name, amount, pill: "In the call queue", pillCls: pillCls.OPEN, meta: metaWithNote,
      detail: "No promise yet. This shop gets the next consent-based Bangla call.",
      href: "/dashboard/queue", hrefLabel: "Open the call queue →", phoneWarning,
    };
  }));

  return (
    <>
      <TopBar section="ledger" />

      <div className="px-5 pb-24 pt-6 min-[901px]:px-7 min-[901px]:pt-[26px]">
        <section aria-label="Ledger" className={cardCls}>
          <Kicker>Ledger</Kicker>
          <h2 className="mt-2 font-vault text-[1.18rem] font-semibold">Collectible by shop</h2>
          <div className="mt-4">
            <LedgerCards cards={cards} />
          </div>
          <div className="my-4 border-t border-[rgba(169,178,204,0.18)]" />
          <p className="text-[0.85rem] leading-relaxed text-vault-muted">
            Add records: a khata photo&apos;s entries wait for your confirm before they count.
          </p>
        </section>
      </div>
    </>
  );
}
