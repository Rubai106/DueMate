import Link from "next/link";
import { cookies } from "next/headers";
import { listShops, listInvoices, listConfirmationsForInvoice, openDisputeReason, getResolutionNote, paidTotalForInvoice, getPermissionRecords } from "@/lib/db";
import { hasCallConsent } from "@/lib/consent";
import { getRetailerShopId } from "@/lib/retailer-links";
import { bkashSandbox } from "@/lib/bkash";
import { formatDateBD } from "@/lib/dates";
import { retailerLangFromCookie, retailerStrings, fill } from "@/lib/retailer-i18n";
import { ConfirmForm, DisputeForm, PayWithBkash, WeeklyCapForm, DeleteCallHistoryForm, ConsentGrantForm } from "./RetailerActions";
import PasteLinkForm from "./PasteLinkForm";
import RetailerLanguageToggle from "./RetailerLanguageToggle";
// v0.16.0, P2 batch, audit J-P2-02: shared Vault atoms — this page
// used to carry the old navy/gold card + button classes inline.
import { inputCls, goldBtn, cardCls } from "@/lib/ui";
import { formatTaka } from "@/lib/format";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";


// Retailer side: a shop opens its bills through the signed one-time
// link its distributor sends (see /retailer/link). The link opens a
// session bound to that shop — no phone number, no lookup, no data
// without a valid session. The retailer sees only its own invoices,
// confirms a balance, or reports a problem with a structured reason.
// Without a link this page shows nothing but how to get one.
//
// v0.15.1, Batch 4, audit J-P1-13: the page defaults to Bangla and
// toggles to English (cookie duemate-retailer-lang, scoped to
// /retailer). Amounts and dates are rendered by the page itself and
// only slotted into the strings — the dictionary holds no amount or
// date formatting. The Bangla copy is UNVERIFIED by a native speaker
// (see lib/retailer-i18n.ts) — the toggle exists so a Bangla reader
// can say what is wrong, not as a claim the copy is right.
export default async function RetailerPage({
  searchParams,
}: {
  searchParams: Promise<{ number?: string }>;
}) {
  const params = await searchParams;
  const number = (params.number ?? "").trim().toUpperCase();
  const cookieStore = await cookies();
  const cookieHeader = cookieStore.toString();
  const lang = retailerLangFromCookie(cookieHeader);
  const t = retailerStrings(lang);
  const shopId = await getRetailerShopId(
    new Request("http://localhost/retailer", { headers: { cookie: cookieHeader } })
  );
  const shop = shopId !== null ? (await listShops()).find((s) => s.id === shopId) : undefined;
  const invoices = shop
    ? (await listInvoices()).filter((i) => i.shop_id === shop.id && (!number || i.number === number))
    : [];

  if (!shop) {
    return (
      <main className="relative z-10 mx-auto max-w-2xl px-5 pb-24 pt-16 text-center">
        <p className="font-mono text-[11px] uppercase tracking-[0.3em] text-vault-gold">{t.eyebrow}</p>
        <h1 className="mt-5 font-display text-5xl font-black leading-[1.02]">
          {t.hero}
        </h1>
        <div className="mt-6">
          <RetailerLanguageToggle lang={lang} label={t.toggleLabel} />
        </div>
        <div className={`mx-auto mt-8 max-w-md ${cardCls} text-left`}>
          <p className="text-sm leading-relaxed text-white/70">
            {t.noShopIntro}
          </p>
          <p className="mt-3 text-sm leading-relaxed text-white/70">
            {t.noShopPhone}
          </p>
          <p className="mt-3 text-xs leading-relaxed text-white/50">
            {t.disclosureNoShop}
          </p>
        </div>
        {/* Paste-a-link (v0.11.11, review item 23): a retailer who has
            the link in another app can paste it here instead of
            tapping it — it opens the same confirmation page. */}
        <PasteLinkForm t={t} />
        <p className="mx-auto mt-6 max-w-md text-left text-xs leading-relaxed text-white/50">
          {t.afterOpen}
        </p>
        <p className="mt-10">
          <Link
            href="/dashboard"
            className="inline-block rounded-lg border border-white/20 px-5 py-2.5 text-sm font-semibold text-white/80 transition-colors hover:border-vault-gold hover:text-white"
          >
            {t.backLink}
          </Link>
        </p>
      </main>
    );
  }

  // Invoice cards need per-invoice reads (confirmations, dispute
  // reason, resolution note, paid total), so they are built here —
  // before the return — instead of inside the JSX map below.
  const invoiceCards = await Promise.all(
    invoices.map(async (inv) => {
      const confirmations = await listConfirmationsForInvoice(inv.id);
      const dispute = inv.status === "DISPUTED" ? await openDisputeReason(inv.id) : null;
      // What was agreed when a dispute was resolved (smooth dispute
      // flow): shown on the invoice card once it is open again.
      const resolutionNote = inv.status !== "DISPUTED" ? await getResolutionNote(inv.id) : null;
      const remaining = Math.max(0, inv.amount - (await paidTotalForInvoice(inv.id)));
      return (
        <div key={inv.id} className={cardCls}>
          <div className="flex items-start justify-between gap-3">
            <div>
              <b className="font-display text-xl font-black">{inv.number}</b>
              <p className="mt-0.5 text-sm text-white/60">{fill(t.due, { date: formatDateBD(inv.due_date) })}</p>
            </div>
            <div className="text-right">
              <b className="block font-display text-2xl font-black">{formatTaka(inv.amount)}</b>
              <span
                className={`text-[10px] font-semibold uppercase tracking-wider ${
                  inv.status === "SETTLED"
                    ? "text-emerald-300"
                    : inv.status === "DISPUTED"
                      ? "text-red-300"
                      : "text-vault-goldsoft"
                }`}
              >
                {inv.status === "SETTLED" ? t.statusSettled : inv.status === "DISPUTED" ? t.statusDisputed : t.statusOpen}
              </span>
            </div>
          </div>

          {confirmations.length > 0 && (
            <p className="mt-3 text-sm text-emerald-300">
              ✓ {t.confirmed} {formatTaka(confirmations[0].amount)}
              {confirmations[0].note ? ` — “${confirmations[0].note}”` : ""} ({formatDateBD(confirmations[0].created_at.slice(0, 10))})
            </p>
          )}
          {dispute && (
            <p className="mt-3 rounded-xl border border-red-400/40 bg-red-400/10 px-4 py-3 text-sm text-red-200">
              {fill(t.disputeOpen, { reason: dispute })}
            </p>
          )}
          {resolutionNote && (
            <p className="mt-3 text-sm text-white/70">
              {fill(t.agreed, { note: resolutionNote })}
            </p>
          )}

          {inv.status === "OPEN" && (
            <>
              <PayWithBkash
                invoiceId={inv.id}
                amount={inv.amount}
                remaining={remaining}
                sandbox={bkashSandbox()}
                t={t}
              />
              <ConfirmForm invoiceId={inv.id} amount={inv.amount} t={t} />
              <DisputeForm invoiceId={inv.id} t={t} />
            </>
          )}
        </div>
      );
    })
  );

  return (
    <main className="relative z-10 mx-auto max-w-2xl px-5 pb-24 pt-16 text-center">
      <p className="font-mono text-[11px] uppercase tracking-[0.3em] text-vault-gold">{t.eyebrow}</p>
      <h1 className="mt-5 font-display text-5xl font-black leading-[1.02]">
        {t.hero}
      </h1>
      <div className="mt-6">
        <RetailerLanguageToggle lang={lang} label={t.toggleLabel} />
      </div>
      <p className="mx-auto mt-4 max-w-md text-sm leading-relaxed text-white/60">
        {fill(t.shopIntro, { shop: shop.name })}
      </p>
      {/* v0.12.1, post-§16 owner-approved batch (audit J-P1-06,
          disclosure copy only): where the retailer's voice and words
          go when DueMate calls. Disclosure only — no retention or
          deletion behaviour changes here. */}
      <p className="mx-auto mt-3 max-w-md text-xs leading-relaxed text-white/50">
        {t.disclosureShop}
      </p>

      <div className={`mx-auto mt-8 max-w-md ${cardCls} text-left`}>
        <WeeklyCapForm currentCap={shop.weekly_cap} t={t} />
      </div>

      {/* v0.19.0, item A1 — strict consent: the retailer grants, on
          their own link page, that DueMate may call them about their
          bills. The grant (version + timestamp) is what the call
          gate requires; a staff toggle alone no longer authorises
          a call. */}
      <div className={`mx-auto mt-8 max-w-md ${cardCls} text-left`}>
        <ConsentGrantForm
          t={t}
          alreadyGranted={hasCallConsent((await getPermissionRecords()).get(shop.id))}
        />
      </div>

      <div className={`mx-auto mt-8 max-w-md ${cardCls} text-left`}>
        <DeleteCallHistoryForm t={t} />
      </div>

      <form
        method="get"
        className={`mx-auto mt-8 max-w-md ${cardCls} text-left`}
      >
        <label className="block text-xs uppercase tracking-wider text-white/50">{t.invoiceLabel}</label>
        <input
          name="number"
          defaultValue={number}
          placeholder={t.invoicePlaceholder}
          className={inputCls + " mt-2"}
        />
        <button className={`${goldBtn} mt-4 w-full`}>
          {t.findInvoice}
        </button>
      </form>

      {invoices.length === 0 && (
        <p className="mx-auto mt-6 max-w-md rounded-2xl border border-[rgba(169,178,204,0.18)] bg-vault-panel px-4 py-3 text-sm text-white/70">
          {number
            ? fill(t.noInvoiceNumber, { number, shop: shop.name })
            : fill(t.noInvoices, { shop: shop.name })}
        </p>
      )}

      {invoices.length > 0 && (
        <div className="mx-auto mt-8 max-w-md space-y-4 text-left">
          {invoiceCards}
        </div>
      )}

      <div className="mt-10">
        <Link
          href="/dashboard"
          className="inline-block rounded-lg border border-white/20 px-5 py-2.5 text-sm font-semibold text-white/80 transition-colors hover:border-vault-gold hover:text-white"
        >
          {t.backLink}
        </Link>
      </div>
    </main>
  );
}
