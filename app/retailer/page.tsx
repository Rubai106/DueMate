import Link from "next/link";
import { listShops, listInvoices, listConfirmationsForInvoice, openDisputeReason } from "@/lib/db";
import { ConfirmForm, DisputeForm } from "./RetailerActions";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const fmt = (n: number) => "৳" + n.toLocaleString("en-IN");
const norm = (p: string) => p.replace(/\D/g, "").slice(-10);

// Retailer side: the shop looks itself up by phone number (+880, 880 and
// 0 spellings all match) and an optional invoice number, then sees its own
// invoices — nothing else. It can confirm a balance or report a problem
// with a structured reason. No login for the demo; the phone number is the
// key, and only this shop's invoices are ever shown.
export default async function RetailerPage({
  searchParams,
}: {
  searchParams: Promise<{ phone?: string; number?: string }>;
}) {
  const params = await searchParams;
  const phone = (params.phone ?? "").trim();
  const number = (params.number ?? "").trim().toUpperCase();

  const shop = phone ? listShops().find((s) => norm(s.phone) === norm(phone) && norm(phone) !== "") : undefined;
  const invoices = shop
    ? listInvoices().filter((i) => i.shop_id === shop.id && (!number || i.number === number))
    : [];

  return (
    <main className="relative z-10 mx-auto max-w-2xl px-5 pb-24 pt-16 text-center">
      <p className="font-mono text-[11px] uppercase tracking-[0.3em] text-gold">DueMate · Retailer</p>
      <h1 className="mt-5 font-display text-5xl font-black leading-[1.02]">
        Your bills, <span className="italic text-gold">checked by you.</span>
      </h1>
      <p className="mx-auto mt-4 max-w-md text-sm leading-relaxed text-white/60">
        Look up your shop by phone number to see your invoices, confirm what
        you owe, or report a missing payment, a return, or a wrong charge.
        Nothing here is shared with other shops.
      </p>

      <form
        method="get"
        className="mx-auto mt-8 max-w-md rounded-3xl border border-white/12 bg-navy-900/70 p-6 text-left shadow-[0_30px_60px_-30px_rgba(0,0,0,0.8)] backdrop-blur-md"
      >
        <label className="block text-xs uppercase tracking-wider text-white/50">Your phone number</label>
        <input
          name="phone"
          defaultValue={phone}
          placeholder="0171 000 0001"
          className="mt-2 w-full rounded-lg border border-white/15 bg-white/5 px-3 py-2 text-sm text-white placeholder:text-white/35 focus:border-gold focus:outline-none"
        />
        <label className="mt-4 block text-xs uppercase tracking-wider text-white/50">Invoice number (optional)</label>
        <input
          name="number"
          defaultValue={number}
          placeholder="INV-221"
          className="mt-2 w-full rounded-lg border border-white/15 bg-white/5 px-3 py-2 text-sm text-white placeholder:text-white/35 focus:border-gold focus:outline-none"
        />
        <button className="mt-4 w-full rounded-lg bg-gold px-5 py-2.5 text-sm font-bold text-[#231600] transition-colors hover:bg-gold-soft">
          Show my invoices
        </button>
        <p className="mt-3 text-xs text-white/40">
          Demo shops: Rahela Store 01710000001, Karim Traders 01710000002, Alam Store 01710000003, New Market Store 01710000004.
        </p>
      </form>

      {phone && !shop && (
        <p className="mx-auto mt-6 max-w-md rounded-2xl border border-red-400/40 bg-red-400/10 px-4 py-3 text-sm text-red-200">
          No shop found for that phone number. Check the number and try again.
        </p>
      )}

      {shop && invoices.length === 0 && (
        <p className="mx-auto mt-6 max-w-md rounded-2xl border border-white/12 bg-navy-900/70 px-4 py-3 text-sm text-white/70">
          {number
            ? `No invoice ${number} for ${shop.name}.`
            : `${shop.name} has no invoices on record.`}
        </p>
      )}

      {shop && invoices.length > 0 && (
        <div className="mx-auto mt-8 max-w-md space-y-4 text-left">
          <p className="text-center text-sm text-white/60">
            Showing invoices for <b className="text-white">{shop.name}</b>
          </p>
          {invoices.map((inv) => {
            const confirmations = listConfirmationsForInvoice(inv.id);
            const dispute = inv.status === "DISPUTED" ? openDisputeReason(inv.id) : null;
            return (
              <div
                key={inv.id}
                className="rounded-3xl border border-white/12 bg-navy-900/70 p-6 shadow-[0_30px_60px_-30px_rgba(0,0,0,0.8)] backdrop-blur-md"
              >
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <b className="font-display text-xl font-black">{inv.number}</b>
                    <p className="mt-0.5 text-sm text-white/60">Due {inv.due_date}</p>
                  </div>
                  <div className="text-right">
                    <b className="block font-display text-2xl font-black">{fmt(inv.amount)}</b>
                    <span
                      className={`text-[10px] font-semibold uppercase tracking-wider ${
                        inv.status === "SETTLED"
                          ? "text-emerald-300"
                          : inv.status === "DISPUTED"
                            ? "text-red-300"
                            : "text-gold-soft"
                      }`}
                    >
                      {inv.status === "SETTLED" ? "Settled" : inv.status === "DISPUTED" ? "Dispute open" : "Open"}
                    </span>
                  </div>
                </div>

                {confirmations.length > 0 && (
                  <p className="mt-3 text-sm text-emerald-300">
                    ✓ You confirmed {fmt(confirmations[0].amount)}
                    {confirmations[0].note ? ` — “${confirmations[0].note}”` : ""} ({confirmations[0].created_at.slice(0, 10)})
                  </p>
                )}
                {dispute && (
                  <p className="mt-3 rounded-xl border border-red-400/40 bg-red-400/10 px-4 py-3 text-sm text-red-200">
                    Dispute open — “{dispute}”. No payment asks until a person resolves it.
                  </p>
                )}

                {inv.status === "OPEN" && (
                  <>
                    <ConfirmForm invoiceId={inv.id} phone={phone} amount={inv.amount} />
                    <DisputeForm invoiceId={inv.id} phone={phone} />
                  </>
                )}
              </div>
            );
          })}
        </div>
      )}

      <p className="mt-10 font-mono text-[10px] uppercase tracking-[0.22em] text-white/40">
        <Link href="/" className="underline hover:text-white">← Back to the distributor view</Link>
      </p>
    </main>
  );
}
