import { cookies } from "next/headers";
import { getMePayload } from "@/lib/auth";
import {
  listShops, listInvoices, listPayments, paidTotalForInvoice,
  listPendingCashPayments, listBkashTrxNotes,
} from "@/lib/db";
import SettlementBlocks from "../../SettlementBlocks";
import { fmt, sourceLabel, cardCls, Kicker, SectionHeading, TopBar } from "../ui";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

// Settlement (v0.11.11): this page shows only settlement — the latest
// matched payment, the full settlement panel, and the payments on
// record — nothing else.
export default async function SettlementPage() {
  const me = getMePayload(
    new Request("http://localhost/", {
      headers: { cookie: (await cookies()).toString() },
    })
  );
  const shops = listShops();
  const invoices = listInvoices();
  const payments = listPayments();
  const shopName = new Map(shops.map((s) => [s.id, s.name]));

  const openInvoices = invoices
    .filter((i) => i.status === "OPEN")
    .map((i) => ({
      id: i.id,
      number: i.number,
      amount: i.amount,
      // Outstanding balance (v0.11.1): a partially-paid invoice stays
      // OPEN, so the bKash amount field defaults to what is left, not
      // the full invoice amount.
      remaining: Math.max(0, i.amount - paidTotalForInvoice(i.id)),
      shopName: shopName.get(i.shop_id) ?? "",
    }));

  const pendingCash = listPendingCashPayments();
  const latestMatched = payments
    .filter((p) => p.matched === 1)
    .sort((a, b) => b.id - a.id)[0];
  const latestMatchedInvoice = latestMatched
    ? invoices.find((i) => i.id === latestMatched.invoice_id)
    : undefined;

  return (
    <>
      <TopBar section="settlement" />

      <div className="px-5 pb-24 pt-6 min-[901px]:px-7 min-[901px]:pt-[26px]">
        <section aria-label="Settlement" className={cardCls}>
          <Kicker>Settlement</Kicker>
          <h2 className="mt-2 font-vault text-[1.05rem] font-semibold">Latest matched</h2>
          {/* The matched line is one template string (v0.11.11, review
              item 17): the arrows and spaces live inside the string,
              so no extractor can drop the spaces between the pieces. */}
          {latestMatched ? (
            <p className="mt-2 text-[0.9rem] leading-relaxed text-vault-muted">
              {/* One template string (v0.11.11, review item 17): the
                  arrows and spaces live inside the string. An
                  unreferenced cash payment has no invoice (v0.11.13),
                  so its shop comes from the payment row itself and it
                  reads as "Unreferenced cash" instead of a number. */}
              {`${sourceLabel(latestMatched.source)} ${fmt(latestMatched.amount)} → ${shopName.get(latestMatched.shop_id ?? latestMatchedInvoice?.shop_id ?? -1) ?? ""} → ${latestMatchedInvoice ? latestMatchedInvoice.number : "Unreferenced cash"} → `}
              <b className="font-semibold text-emerald-300">Verified.</b>
              {pendingCash.length > 0 && (
                <>
                  {" "}Cash {fmt(pendingCash[0].amount)} from {pendingCash[0].shopName} still needs the
                  owner to confirm it{pendingCash.length > 1 ? ` (${pendingCash.length} waiting)` : ""}.
                </>
              )}
            </p>
          ) : (
            <p className="mt-2 text-[0.9rem] leading-relaxed text-vault-muted">
              No matched payments yet — the first verified payment shows here.
              {pendingCash.length > 0 && (
                <>
                  {" "}Cash {fmt(pendingCash[0].amount)} from {pendingCash[0].shopName} still needs the
                  owner to confirm it{pendingCash.length > 1 ? ` (${pendingCash.length} waiting)` : ""}.
                </>
              )}
            </p>
          )}
          <p className="mt-3 text-sm">
            <a href="#settlement-full" className="font-semibold text-vault-gold underline">
              Open settlement →
            </a>
          </p>
        </section>

        {/* SETTLEMENT, MATCHED (full working panel) */}
        <section id="settlement-full" className="mt-12 scroll-mt-4">
          <Kicker>Settlement, matched</Kicker>
          <SectionHeading>Payments matched to invoices.</SectionHeading>
          <div className="mt-6">
            <SettlementBlocks
              openInvoices={openInvoices}
              isAdmin={me.role === "admin"}
              currentUsername={me.username ?? ""}
              pendingCash={listPendingCashPayments()}
              trxNotes={listBkashTrxNotes()}
              shops={shops.map((s) => ({ id: s.id, name: s.name }))}
            />
          </div>
          {payments.length > 0 && (
            <div className="mt-8 text-left">
              <h3 className="font-mono text-[0.62rem] uppercase tracking-[0.18em] text-vault-gold">Payments on record</h3>
              {payments.map((p) => (
                <div key={p.id} className="mt-2 flex flex-wrap items-center gap-x-3 border-t border-dashed border-white/10 pt-2 text-sm">
                  <span className="font-mono text-xs text-vault-muted">{p.reference || "—"}</span>
                  <b>{fmt(p.amount)}</b>
                  <span className={`shrink-0 rounded-full border border-[rgba(169,178,204,0.28)] px-2.5 py-1 font-mono text-[0.6rem] uppercase tracking-[0.1em] ${p.matched ? "bg-emerald-400/15 text-emerald-300" : "bg-red-400/15 text-red-300"}`}>
                    {p.matched ? "matched" : "unmatched"}
                  </span>
                </div>
              ))}
            </div>
          )}
        </section>
      </div>
    </>
  );
}
