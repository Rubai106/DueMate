import {
  listShops, listInvoices, listPromises,
  invoicePaidTotals, resolutionNotesForDistributor, originalDueDates,
} from "@/lib/db";
import LedgerCards, { type LedgerCard } from "../../LedgerCards";
import { shiftDueDate } from "@/lib/rules";
import { formatDateBD, dhakaTodayISO, isPromiseExpired } from "@/lib/dates";
import { isUsableBDPhone } from "@/lib/phones";
import { cardCls, Kicker, TopBar } from "../ui";
import { inputCls, ghostBtn } from "@/lib/ui";
import { dashboardDistributorId } from "../tenant";
import { formatTaka } from "@/lib/format";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const pillCls: Record<string, string> = {
  OPEN: "bg-accent-soft text-accent",
  DISPUTED: "bg-red-50 text-[#b3261e]",
  SETTLED: "bg-accent-soft text-accent",
};

// Ledger (v0.11.11): this page shows only the ledger — the same rows the
// old stacked dashboard showed, on their own route.
const PAGE_SIZE = 50;

export default async function LedgerPage({
  searchParams,
}: {
  searchParams?: Promise<{ q?: string; page?: string }>;
}) {
  // v0.11.16, tenant isolation (review P0): this distributor's rows only.
  const distributorId = await dashboardDistributorId();
  const params = (await searchParams) ?? {};
  const query = String(params.q ?? "").trim().slice(0, 80);
  const allShops = await listShops(distributorId);
  const invoices = await listInvoices(distributorId);
  // One search (design apply): shop name, phone, or invoice number —
  // the invoice-number match the old client-side filter provided is
  // preserved here, across every page, 50 shops a page.
  const needle = query.toLowerCase();
  const invoiceShopIds = needle
    ? new Set(invoices.filter((i) => String(i.number).toLowerCase().includes(needle)).map((i) => i.shop_id))
    : null;
  const shops = needle
    ? allShops.filter((s) => s.name.toLowerCase().includes(needle) || String(s.phone ?? "").includes(needle) || invoiceShopIds!.has(s.id))
    : allShops;
  const resolutionNotes = await resolutionNotesForDistributor(distributorId);
  const allocations=await invoicePaidTotals(distributorId);
  const promises = await listPromises(distributorId);
  const origDue = await originalDueDates(distributorId);
  const dueLabel = (inv: { id: number; due_date: string }) => {
    const orig = origDue.get(inv.id);
    const due = String(inv.due_date).slice(0, 10);
    return orig && orig !== due
      ? `due ${formatDateBD(due)} (moved from ${formatDateBD(orig)} because the delivery was late)`
      : `due ${formatDateBD(due)}`;
  };
  // v0.17.0, F-01: the Dhaka date, so an expired promise does not
  // read as "Promise locked" here.
  const todayISO = dhakaTodayISO();

  const byShop = new Map<number, typeof invoices>();
  for (const inv of invoices) {
    const arr = byShop.get(inv.shop_id) ?? [];
    arr.push(inv);
    byShop.set(inv.shop_id, arr);
  }
  // One map instead of a scan per shop (final audit B14).
  const promiseByInvoice = new Map<number, (typeof promises)[number]>();
  for (const p of promises) if (!promiseByInvoice.has(p.invoice_id)) promiseByInvoice.set(p.invoice_id, p);
  const promiseFor = (invoiceId: number) => promiseByInvoice.get(invoiceId);

  // A shop whose primary invoice is SETTLED owes nothing, so it is
  // not listed under "who owes what" (v0.11.11, review item 8) — a
  // settled invoice belongs on the Settlement page, not here. A shop
  // with no invoices at all still gets a card, so the list never
  // silently drops a shop.
  const owing = shops
    .filter((shop) => {
      const invs = byShop.get(shop.id) ?? [];
      const primary =
        invs.find((i) => i.status === "DISPUTED") ??
        invs.find((i) => i.status === "OPEN") ??
        invs.find(i=>i.status!=="SETTLED") ?? invs[0];
      // A search that matches a settled invoice must show it (with a
      // settled state), not hide the shop or call it paused.
      if (needle && invs.some((i) => String(i.number).toLowerCase().includes(needle))) return true;
      return primary?.status !== "SETTLED";
    });
  const pageCount = Math.max(1, Math.ceil(owing.length / PAGE_SIZE));
  const page = Math.min(pageCount, Math.max(1, Number.parseInt(String(params.page ?? "1"), 10) || 1));
  const pageShops = owing.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);
  const pageHref = (n: number) => `/dashboard/ledger?${new URLSearchParams({ ...(query ? { q: query } : {}), page: String(n) })}`;
  const cards: LedgerCard[] = await Promise.all(pageShops
    .map(async (shop) => {
    const invs = byShop.get(shop.id) ?? [];
    // Search by invoice number shows THAT invoice (v0.23.8 live test:
    // searching invoice A displayed invoice C, the shop's primary).
    const matched = needle ? invs.find((i) => String(i.number).toLowerCase().includes(needle)) : undefined;
    const primary = matched ??
      invs.find((i) => i.status === "DISPUTED") ??
      invs.find((i) => i.status === "OPEN") ??
      invs.find(i=>i.status!=="SETTLED") ?? invs[0];
    const outstanding=invs.filter(i=>i.status!=="SETTLED").reduce((sum,i)=>sum+Math.max(0,Number(i.accounting_remainder??i.collectible??0)),0);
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
    const primaryRemaining = Math.max(0, Number(primary.accounting_remainder ?? primary.collectible ?? primary.amount - primaryPaid));
    const meta =
      primary.status === "OPEN" && primaryPaid > 0
        ? `Invoice ${primary.number} · ${formatTaka(primary.amount)} · ${formatTaka(primaryPaid)} paid, ${formatTaka(primaryRemaining)} left · ${dueLabel(primary)}`
        : `Invoice ${primary.number} · ${formatTaka(primary.amount)} · ${dueLabel(primary)}`;
    // What was agreed when a dispute was resolved (smooth dispute flow):
    // shown under the invoice on the staff dashboard. A still-open
    // dispute shows no note — only a resolved one does.
    const resolutionNote = primary.status !== "DISPUTED" ? resolutionNotes.get(primary.id) ?? null : null;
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
    if (primary.status==="SETTLED") return {
      shopName:shop.name,amount,pill:"Settled",pillCls:pillCls.SETTLED,meta:metaWithNote,
      detail:"This invoice is settled — nothing is owed on it.",
      href:"/dashboard/settlement",hrefLabel:"View settlement records →",phoneWarning};
    if (primary.status!=="OPEN" && primary.status!=="DISPUTED") return {
      shopName:shop.name,amount,pill:"Collection paused",pillCls:pillCls.DISPUTED,meta:metaWithNote,
      detail:primary.status==="HISTORICAL_REVIEW"?(primary.historical_stage==="reconciliation"?"Historical review complete — the owner must reconcile the unverified remainder.":"Historical payment evidence requires owner review."):"Review the invoice hold before follow-up.",
      href:"/dashboard/settlement",hrefLabel:"Review records →",phoneWarning};
    if (prom && prom.status === "LOCKED" && !isPromiseExpired(prom.status, prom.promised_date, todayISO)) {
      const eff = prom.promised_date;
      return {
        shopName: shop.name, amount, pill: "Promise locked", pillCls: pillCls.OPEN, meta: metaWithNote,
        detail: `Retailer promised payment for ${formatDateBD(eff)}. A promise is not a payment — it counts only when cash or bKash is verified.`,
        href: "/dashboard/promises", hrefLabel: "Open the promise →", phoneWarning,
      };
    }
    return {
      shopName: shop.name, amount, pill: "To follow up", pillCls: pillCls.OPEN, meta: metaWithNote,
      detail: "No promise yet. Send the retailer their bills link, or open the follow-up queue.",
      href: "/dashboard/queue", hrefLabel: "Open the follow-up queue →", phoneWarning,
    };
  }));
  cards.forEach((card, idx) => {
    const shop = pageShops[idx];
    card.shopId = shop.id;
    card.invoices = (byShop.get(shop.id) ?? []).map((i) => ({
      number: i.number, amount: i.amount,
      remaining: Math.max(0, Number(i.accounting_remainder ?? i.collectible ?? i.amount - (allocations.get(i.id) ?? 0))),
      status: i.status, dueDate: dueLabel(i).replace(/^due /, ""),
    }));
    // Duplicate shop names stay distinguishable by phone.
    const sameName = allShops.filter((x) => x.name === shop.name).length > 1;
    if (sameName && shop.phone) card.shopName = `${shop.name} (${shop.phone})`;
  });

  return (
    <>
      <TopBar section="ledger" />

      <div className="px-5 pb-24 pt-6 min-[901px]:px-7 min-[901px]:pt-[26px]">
        <section aria-label="Ledger" className={cardCls}>
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <Kicker>Ledger</Kicker>
              <h2 className="mt-2 font-vault text-[1.18rem] font-semibold">Collectible by shop</h2>
              <p className="mt-1 text-sm text-vault-muted">Every shop and what it owes, in one place.</p>
            </div>
            {owing.length > 0 && (
              <div className="flex flex-wrap gap-2">
                <a href="/dashboard/add-records" className="inline-flex min-h-[42px] items-center rounded-[10px] bg-accent px-4 py-2.5 text-[0.85rem] font-bold text-white transition-colors hover:bg-accent-deep">+ Add shop</a>
                <a href="/dashboard/add-records" className={ghostBtn + " inline-flex min-h-[42px] items-center"}>Import khata</a>
              </div>
            )}
          </div>
          <form method="get" action="/dashboard/ledger" role="search" className="mt-4 flex flex-wrap items-end gap-2">
            <label className="grid min-w-[14rem] flex-1 gap-1 text-xs text-vault-muted">
              Search by shop, phone, or invoice number
              <input name="q" defaultValue={query} className={inputCls} placeholder="e.g. Karim, 0171, or INV-1048" />
            </label>
            <button type="submit" className={ghostBtn}>Search</button>
            {query && <a href="/dashboard/ledger" className={ghostBtn}>Clear</a>}
          </form>
          <p className="mt-3 text-xs text-vault-muted" aria-live="polite">
            {owing.length === 0
              ? query
                ? `No shop matching “${query}” owes anything.`
                : "No shop owes anything right now. Add a shop and an invoice, or import a khata, from Add Records."
              : `Showing ${(page - 1) * PAGE_SIZE + 1}–${Math.min(page * PAGE_SIZE, owing.length)} of ${owing.length} shop${owing.length === 1 ? "" : "s"} with money owed.`}
          </p>
          {owing.length === 0 && !query ? (
            <div className="mt-4 rounded-xl border border-hairline bg-paper px-5 py-8 text-center">
              <h3 className="font-vault text-[1.05rem] font-semibold">No shops owing yet</h3>
              <p className="mx-auto mt-1 max-w-md text-sm leading-relaxed text-vault-muted">
                Add a shop and its first invoice, or import a khata photo — its entries
                wait for your confirm before they count.
              </p>
              <div className="mt-4 flex flex-wrap justify-center gap-2">
                <a href="/dashboard/add-records" className="inline-flex min-h-[42px] items-center rounded-[10px] bg-accent px-4 py-2.5 text-[0.85rem] font-bold text-white transition-colors hover:bg-accent-deep">+ Add shop</a>
                <a href="/dashboard/add-records" className={ghostBtn + " inline-flex min-h-[42px] items-center bg-surface"}>Import khata</a>
              </div>
            </div>
          ) : (
            <div className="mt-4">
              <LedgerCards cards={cards} />
            </div>
          )}
          {pageCount > 1 && (
            <nav aria-label="Ledger pages" className="mt-4 flex items-center justify-between gap-2 text-sm">
              {page > 1 ? <a className={ghostBtn} href={pageHref(page - 1)}>← Previous</a> : <span />}
              <span className="text-vault-muted">Page {page} of {pageCount}</span>
              {page < pageCount ? <a className={ghostBtn} href={pageHref(page + 1)}>Next →</a> : <span />}
            </nav>
          )}
          <div className="my-4 border-t border-hairline" />
          <p className="text-[0.85rem] leading-relaxed text-vault-muted">
            Add records: a khata photo&apos;s entries wait for your confirm before they count.
          </p>
        </section>
      </div>
    </>
  );
}
