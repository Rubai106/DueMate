import Link from "next/link";
import { cookies } from "next/headers";
import { listShops, listInvoices, listConfirmationsForInvoice, openDisputeReason, getResolutionNote, paidTotalForInvoice } from "@/lib/db";
import { getRetailerShopId } from "@/lib/retailer-links";
import { bkashSandbox } from "@/lib/bkash";
import { formatDateBD } from "@/lib/dates";
import { ConfirmForm, DisputeForm, PayWithBkash, WeeklyCapForm, DeleteCallHistoryForm } from "./RetailerActions";
import PasteLinkForm from "./PasteLinkForm";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const fmt = (n: number) => "৳" + n.toLocaleString("en-IN");

// Retailer side: a shop opens its bills through the signed one-time
// link its distributor sends (see /retailer/link). The link opens a
// session bound to that shop — no phone number, no lookup, no data
// without a valid session. The retailer sees only its own invoices,
// confirms a balance, or reports a problem with a structured reason.
// Without a link this page shows nothing but how to get one.
export default async function RetailerPage({
  searchParams,
}: {
  searchParams: Promise<{ number?: string }>;
}) {
  const params = await searchParams;
  const number = (params.number ?? "").trim().toUpperCase();
  const cookieHeader = (await cookies()).toString();
  const shopId = getRetailerShopId(
    new Request("http://localhost/retailer", { headers: { cookie: cookieHeader } })
  );
  const shop = shopId !== null ? listShops().find((s) => s.id === shopId) : undefined;
  const invoices = shop
    ? listInvoices().filter((i) => i.shop_id === shop.id && (!number || i.number === number))
    : [];

  if (!shop) {
    return (
      <main className="relative z-10 mx-auto max-w-2xl px-5 pb-24 pt-16 text-center">
        <p className="font-mono text-[11px] uppercase tracking-[0.3em] text-gold">DueMate · Retailer</p>
        <h1 className="mt-5 font-display text-5xl font-black leading-[1.02]">
          Your bills,{" "}checked by you.
        </h1>
        <div className="mx-auto mt-8 max-w-md rounded-3xl border border-white/12 bg-navy-900/70 p-6 text-left shadow-[0_30px_60px_-30px_rgba(0,0,0,0.8)] backdrop-blur-md">
          <p className="text-sm leading-relaxed text-white/70">
            To see your invoices, open the secure link your distributor sent
            you. Each link works once and lasts 24 hours — if yours has
            expired or you never got one, ask your distributor for a new
            link.
          </p>
          <p className="mt-3 text-sm leading-relaxed text-white/70">
            Your phone number alone does not open your bills, and it is never
            typed in here: only the link proves the bills are yours.
          </p>
          <p className="mt-3 text-xs leading-relaxed text-white/50">
            If we call you, you will hear an automated assistant, not a
            person. Your voice and words go to Groq (US) so DueMate can hear
            and answer you, and the reply text goes to Google to make the
            spoken voice. Service logs may be kept for up to 30 days. Call
            recordings are kept for 90 days and then deleted; once your
            bills are open you can delete them sooner from this page.
          </p>
        </div>
        {/* Paste-a-link (v0.11.11, review item 23): a retailer who has
            the link in another app can paste it here instead of
            tapping it — it opens the same confirmation page. */}
        <PasteLinkForm />
        <p className="mx-auto mt-6 max-w-md text-left text-xs leading-relaxed text-white/50">
          Once your bills are open you can confirm what you owe, report a
          missing payment, a return, or a wrong charge, pay with bKash, and
          set your own weekly promise cap.
        </p>
        <p className="mt-10">
          <Link
            href="/dashboard"
            className="inline-block rounded-lg border border-white/20 px-5 py-2.5 text-sm font-semibold text-white/80 transition-colors hover:border-gold hover:text-white"
          >
            ← Back to the distributor view
          </Link>
        </p>
      </main>
    );
  }

  return (
    <main className="relative z-10 mx-auto max-w-2xl px-5 pb-24 pt-16 text-center">
      <p className="font-mono text-[11px] uppercase tracking-[0.3em] text-gold">DueMate · Retailer</p>
      <h1 className="mt-5 font-display text-5xl font-black leading-[1.02]">
        Your bills,{" "}checked by you.
      </h1>
      <p className="mx-auto mt-4 max-w-md text-sm leading-relaxed text-white/60">
        Showing invoices for <b className="text-white">{shop.name}</b>. Confirm
        what you owe, or report a missing payment, a return, or a wrong
        charge. Nothing here is shared with other shops.
      </p>
      {/* v0.12.1, post-§16 owner-approved batch (audit J-P1-06,
          disclosure copy only): where the retailer's voice and words
          go when DueMate calls. Disclosure only — no retention or
          deletion behaviour changes here. */}
      <p className="mx-auto mt-3 max-w-md text-xs leading-relaxed text-white/50">
        If we call you, you will hear an automated assistant, not a
        person. Your voice and words go to Groq (US) so DueMate can hear
        and answer you, and the reply text goes to Google to make the
        spoken voice. Service logs may be kept for up to 30 days. Call
        recordings are kept for 90 days and then deleted; you can delete
        them sooner below.
      </p>

      <div className="mx-auto mt-8 max-w-md rounded-3xl border border-white/12 bg-navy-900/70 p-6 text-left shadow-[0_30px_60px_-30px_rgba(0,0,0,0.8)] backdrop-blur-md">
        <WeeklyCapForm currentCap={shop.weekly_cap} />
      </div>

      <div className="mx-auto mt-8 max-w-md rounded-3xl border border-white/12 bg-navy-900/70 p-6 text-left shadow-[0_30px_60px_-30px_rgba(0,0,0,0.8)] backdrop-blur-md">
        <DeleteCallHistoryForm />
      </div>

      <form
        method="get"
        className="mx-auto mt-8 max-w-md rounded-3xl border border-white/12 bg-navy-900/70 p-6 text-left shadow-[0_30px_60px_-30px_rgba(0,0,0,0.8)] backdrop-blur-md"
      >
        <label className="block text-xs uppercase tracking-wider text-white/50">Invoice number (optional)</label>
        <input
          name="number"
          defaultValue={number}
          placeholder="INV-221"
          className="mt-2 w-full rounded-lg border border-white/15 bg-white/5 px-3 py-2 text-sm text-white placeholder:text-white/35 focus:border-gold focus:outline-none"
        />
        <button className="mt-4 w-full rounded-lg bg-gold px-5 py-2.5 text-sm font-bold text-[#231600] transition-colors hover:bg-gold-soft">
          Find invoice
        </button>
      </form>

      {invoices.length === 0 && (
        <p className="mx-auto mt-6 max-w-md rounded-2xl border border-white/12 bg-navy-900/70 px-4 py-3 text-sm text-white/70">
          {number
            ? `No invoice ${number} for ${shop.name}.`
            : `${shop.name} has no invoices on record.`}
        </p>
      )}

      {invoices.length > 0 && (
        <div className="mx-auto mt-8 max-w-md space-y-4 text-left">
          {invoices.map((inv) => {
            const confirmations = listConfirmationsForInvoice(inv.id);
            const dispute = inv.status === "DISPUTED" ? openDisputeReason(inv.id) : null;
            // What was agreed when a dispute was resolved (smooth dispute
            // flow): shown on the invoice card once it is open again.
            const resolutionNote = inv.status !== "DISPUTED" ? getResolutionNote(inv.id) : null;
            return (
              <div
                key={inv.id}
                className="rounded-3xl border border-white/12 bg-navy-900/70 p-6 shadow-[0_30px_60px_-30px_rgba(0,0,0,0.8)] backdrop-blur-md"
              >
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <b className="font-display text-xl font-black">{inv.number}</b>
                    <p className="mt-0.5 text-sm text-white/60">Due {formatDateBD(inv.due_date)}</p>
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
                    {confirmations[0].note ? ` — “${confirmations[0].note}”` : ""} ({formatDateBD(confirmations[0].created_at.slice(0, 10))})
                  </p>
                )}
                {dispute && (
                  <p className="mt-3 rounded-xl border border-red-400/40 bg-red-400/10 px-4 py-3 text-sm text-red-200">
                    Dispute open — “{dispute}”. No payment asks until a person resolves it.
                  </p>
                )}
                {resolutionNote && (
                  <p className="mt-3 text-sm text-white/70">
                    Agreed: “{resolutionNote}”
                  </p>
                )}

                {inv.status === "OPEN" && (
                  <>
                    <PayWithBkash
                      invoiceId={inv.id}
                      amount={inv.amount}
                      remaining={Math.max(0, inv.amount - paidTotalForInvoice(inv.id))}
                      sandbox={bkashSandbox()}
                    />
                    <ConfirmForm invoiceId={inv.id} amount={inv.amount} />
                    <DisputeForm invoiceId={inv.id} />
                  </>
                )}
              </div>
            );
          })}
        </div>
      )}

      <div className="mt-10">
        <Link
          href="/dashboard"
          className="inline-block rounded-lg border border-white/20 px-5 py-2.5 text-sm font-semibold text-white/80 transition-colors hover:border-gold hover:text-white"
        >
          ← Back to the distributor view
        </Link>
      </div>
    </main>
  );
}
