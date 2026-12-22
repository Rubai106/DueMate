import { getSessionUser } from "@/lib/auth";
import CapacityLink from "./CapacityLink";
import { getDistributorNameForShop,recentEvidence } from "@/lib/db";
import { AgreementActions } from "./AgreementActions";
import { capacityScope } from "@/lib/capacity";
import Link from "next/link";
import { cookies } from "next/headers";
import { retailerShop, retailerInvoices, permissionForShop } from "@/lib/db";
import { hasCallConsent, consentKind } from "@/lib/consent";
import { getRetailerShopId } from "@/lib/retailer-links";
import { bkashSandbox,bkashConfigured } from "@/lib/bkash";
import { formatDateBD } from "@/lib/dates";
import { retailerLangFromCookie, retailerStrings, fill } from "@/lib/retailer-i18n";
import { ConfirmForm, DisputeForm, PayWithBkash, WeeklyCapForm, DeleteCallHistoryForm, ConsentGrantForm } from "./RetailerActions";
import PasteLinkForm from "./PasteLinkForm";
import RetailerExplainer from "./RetailerExplainer";
import RetailerAgreements from "./RetailerAgreements";
import { proposalsForRetailer, distributorCommitmentsForRetailer } from "@/lib/commitments";
import { disputeDetails } from "@/lib/disputes";
import { shopWorkspace } from "@/lib/db";
import RetailerLanguageToggle from "./RetailerLanguageToggle";
import BillChoices from "./BillChoices";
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
  const shop = shopId !== null ? await retailerShop(shopId) : undefined;
  // v0.21.1: the "back to the distributor view" link is for staff who
  // previewed a retailer page from their own browser. A retailer has no
  // distributor view, so the link (which led them to a staff sign-in) is
  // shown only when a staff session is present.
  const staffViewing = Boolean(
    await getSessionUser(new Request("http://localhost/retailer", { headers: { cookie: cookieHeader } })).catch(() => null)
  );
  const invoices = shop
    ? await retailerInvoices(shop.id,number)
    : [];
  // v0.24.0 — the retailer's proposals, the distributor's commitments and
  // the retailer's disputes (their own shop only; staff names are not shown).
  const [retailerProposals, retailerCommitments, retailerDisputes] = shop
    ? await Promise.all([
        proposalsForRetailer(shop.id),
        distributorCommitmentsForRetailer(shop.id),
        // Only the fields the retailer may see — no staff names, assignment or internal events.
        shopWorkspace(shop.id).then(async (ws) => ws ? (await disputeDetails(ws.distributor_id, { shopId: shop.id, limit: 20 })).map((d) => ({
          id: d.id, reference: d.reference, invoice_number: d.invoice_number, status: d.status, category_label: d.category_label,
          disputed_amount: d.disputed_amount, reason: d.reason, created_at: String(d.created_at), reopens_reference: d.reopens_reference,
          decision: d.decision ? { outcome: d.decision.outcome, decision: d.decision.decision, decided_at: String(d.decision.decided_at) } : null,
        })) : []),
      ])
    : [[], [], []];

  if (!shop) {
    return (
      <main lang={lang === "bn" ? "bn" : "en"} className="relative z-10 mx-auto flex min-h-screen w-full max-w-md flex-col justify-center px-4 py-12 text-left">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="inline-flex items-center gap-2 text-sm font-semibold text-vault-gold"><span aria-hidden="true" className="grid h-7 w-7 place-items-center rounded-lg bg-accent text-[0.85rem] font-extrabold text-white">D</span>{t.eyebrow}</p>
          <RetailerLanguageToggle lang={lang} label={t.toggleLabel} />
        </div>
        <h1 className="mt-5 font-display text-2xl font-bold">
          {t.hero}
        </h1>
        <div className={`mt-8 w-full ${cardCls} text-left`}>
          <p className="text-sm leading-relaxed text-[#454b42]">
            {t.noShopIntro}
          </p>
          <p className="mt-3 text-sm leading-relaxed text-[#454b42]">
            {t.noShopPhone}
          </p>
          <p className="mt-3 text-xs leading-relaxed text-muted">
            {t.disclosureNoShop}
          </p>
        </div>
        {/* Paste-a-link (v0.11.11, review item 23): a retailer who has
            the link in another app can paste it here instead of
            tapping it — it opens the same confirmation page. */}
        <PasteLinkForm t={t} />
        <p className="mt-6 w-full text-left text-xs leading-relaxed text-muted">
          {t.afterOpen}
        </p>
        {staffViewing && <p className="mt-10">
          <Link
            href="/dashboard"
            className="inline-block rounded-lg border border-hairline px-5 py-2.5 text-sm font-semibold text-vault-muted transition-colors hover:border-vault-gold hover:text-vault-ink"
          >
            {t.backLink}
          </Link>
        </p>}
      </main>
    );
  }

  // Invoice cards need per-invoice reads (confirmations, dispute
  // reason, resolution note, paid total), so they are built here —
  // before the return — instead of inside the JSX map below.
  const distributor=await getDistributorNameForShop(shop.id);
  const proofs=await recentEvidence(shop.distributor_id,shop.id);
  const scope = await capacityScope(shop.id);
  // v0.25.0: one total at the top — what is still owed after verified
  // payments and approved credit notes, on bills that are not settled.
  const owedTotal = invoices.filter((i) => i.status !== "SETTLED").reduce((a, i) => a + Math.max(0, Number(i.accounting_remainder ?? i.amount)), 0);
  const openCount = invoices.filter((i) => i.status !== "SETTLED" && Number(i.accounting_remainder ?? i.amount) > 0).length;
  const invoiceCards = await Promise.all(
    invoices.map(async (inv) => {
      const confirmations = inv.confirmation ? [inv.confirmation] : [];
      const dispute = inv.status === "DISPUTED" ? inv.dispute_reason : null;
      // What was agreed when a dispute was resolved (smooth dispute
      // flow): shown on the invoice card once it is open again.
      const resolutionNote = inv.status !== "DISPUTED" ? inv.resolution_note : null;
      const remaining = Number(inv.accounting_remainder ?? inv.amount);
      return (
        <div key={inv.id} className={cardCls}>
          {inv.historical_hold && <p role="status">{lang==="bn"?"পুরোনো পরিশোধ যাচাই হচ্ছে। এখন টাকা চাওয়া হবে না।":"Historical payment under review. Collection paused."} · {formatTaka(Number(inv.historical_amount)||0)}</p>}
          <div className="flex items-start justify-between gap-3">
            <div>
              <b className="font-display text-xl font-black">{inv.number}</b>
              <p className="mt-0.5 text-sm text-vault-muted">{fill(t.due, { date: formatDateBD(inv.due_date, lang) })}</p>
            </div>
            <div className="text-right">
              <b className="block font-display text-2xl font-black">{formatTaka(remaining)}</b><small>{lang === "bn" ? "মূল চালান" : "Original invoice"} {formatTaka(inv.amount)}</small><small className="block">{lang==="bn"?"যাচাইকৃত পরিশোধ":"Verified payments"} {formatTaka(Number(inv.allocated_total ?? 0))}</small>
              {Number(inv.credited_total ?? 0) > 0 && <small className="block">{lang==="bn"?"অনুমোদিত ক্রেডিট নোট (ফেরত/ছাড়)":"Approved credit notes (returns/discounts)"} {formatTaka(Number(inv.credited_total))}</small>}
              <span
                className={`mt-1.5 inline-flex rounded-full px-2.5 py-0.5 text-xs font-semibold ring-1 ring-inset ${
                  inv.status === "SETTLED"
                    ? "bg-[#e3f1e6] text-[#1d5b2c] ring-[#bcdcc4]"
                    : inv.status === "DISPUTED"
                      ? "bg-[#fbe5e2] text-[#8e2318] ring-[#f0c1ba]"
                      : "bg-[#fbf1d3] text-[#6b4a00] ring-[#ecd894]"
                }`}
              >
                {inv.status === "SETTLED" ? t.statusSettled : inv.status === "DISPUTED" ? t.statusDisputed : inv.status === "OPEN" ? t.statusOpen : lang==="bn"?"আদায় স্থগিত":"Collection paused"}
              </span>
            </div>
          </div>

          {proofs.filter(p=>p.invoice_number===inv.number).map(p=><p className="mt-2 flex flex-wrap items-center gap-2 text-sm" key={p.code}>{p.reversed?(lang==="bn"?"পরিশোধের বরাদ্দ প্রত্যাহার করা হয়েছে":"Payment allocation reversed"):p.kind==="payment"?(lang==="bn"?"বরাদ্দকৃত পরিশোধ":"Payment allocation"):(lang==="bn"?"প্রতিশ্রুতির প্রমাণ":"Agreement")} · {formatTaka(p.amount)}{p.kind==="commitment"&&(p.current_date||p.effective_date)?(lang==="bn"?` · ${formatDateBD(p.current_date||p.effective_date, lang)} তারিখের মধ্যে${p.current_date&&p.effective_date&&p.current_date!==p.effective_date?` (আগে ${formatDateBD(p.effective_date, lang)} ছিল, দেরি ডেলিভারির কারণে বদলেছে)`:""}`:` by ${formatDateBD(p.current_date||p.effective_date, lang)}${p.current_date&&p.effective_date&&p.current_date!==p.effective_date?` (moved from ${formatDateBD(p.effective_date, lang)} because delivery was late)`:""}`):""} <a className="inline-flex min-h-11 items-center rounded-lg bg-vault-gold px-3 text-sm font-semibold text-white" href={`/receipts/verify?code=${encodeURIComponent(p.code)}`}>{p.code}</a></p>)}
          {confirmations.length > 0 && (
            <p className="mt-3 text-sm text-accent">
              ✓ {confirmations[0].balance_version!==null && inv.balance_version!==undefined && confirmations[0].balance_version!==inv.balance_version ? (lang==="bn"?"আগে নিশ্চিত করেছিলেন (হিসাব পরে বদলেছে)":"Earlier confirmation (balance has since changed)") : t.confirmed} {formatTaka(confirmations[0].amount)}
              {confirmations[0].note ? ` — “${confirmations[0].note}”` : ""} ({formatDateBD(confirmations[0].created_at.slice(0, 10), lang)})
            </p>
          )}
          {dispute && (
            <p className="mt-3 rounded-xl border border-red-400/40 bg-red-400/10 px-4 py-3 text-sm text-[#b3261e]">
              {fill(t.disputeOpen, { reason: dispute })}
            </p>
          )}
          {resolutionNote && (
            <p className="mt-3 text-sm text-vault-muted">
              {fill(t.agreed, { note: resolutionNote })}
            </p>
          )}

          {Number(inv.pending_adjustments ?? 0) > 0 && (
            <p className="mt-3 text-sm text-vault-muted" role="note">
              {lang==="bn"
                ? `${formatTaka(Number(inv.pending_adjustments))} টাকার একটি ক্রেডিট নোট (ফেরত/নষ্ট/ছাড়) যাচাই হচ্ছে। অনুমোদনের আগে বাকি থেকে বাদ যাবে না।`
                : `A credit note of ${formatTaka(Number(inv.pending_adjustments))} (return, damage or discount) is being checked. It is not deducted until it is approved.`}
            </p>
          )}
          <BillChoices key={`${inv.id}-${inv.status}-${inv.balance_version}`} bn={lang==="bn"} options={[
            ...(inv.status === "OPEN" ? [{ key: "confirm", label: lang==="bn" ? "হিসাব ঠিক আছে — নিশ্চিত করি" : "The amount is right — confirm it",
              node: <ConfirmForm key={inv.balance_version} balanceVersion={inv.balance_version!} invoiceId={inv.id} amount={remaining} t={t} alreadyConfirmed={Boolean(inv.confirmation && inv.confirmation.balance_version !== null && inv.confirmation.balance_version === inv.balance_version)} /> }] : []),
            ...(inv.status === "OPEN" ? [{ key: "problem", label: lang==="bn" ? "বিলে সমস্যা আছে — জানাই" : "Something is wrong — report it",
              node: <DisputeForm invoiceId={inv.id} invoiceNumber={inv.number} remaining={remaining} t={t} /> }] : []),
            ...(["OPEN","RETAILER_HOLD","DELIVERY_REVIEW"].includes(inv.status) ? [{ key: "plan", label: lang==="bn" ? "কবে দিতে পারব জানাই / সাহায্য চাই" : "Say when I can pay, or ask for help",
              node: <AgreementActions bill={inv.number} remaining={remaining} invoiceId={inv.id} version={inv.balance_version!} bn={lang==="bn"} held={inv.status!=="OPEN"}/> }] : []),
            ...(inv.status === "OPEN" && bkashConfigured() ? [{ key: "bkash", label: lang==="bn" ? "bKash-এ পরিশোধ করি" : "Pay with bKash",
              node: <PayWithBkash invoiceId={inv.id} amount={inv.amount} remaining={remaining} sandbox={bkashSandbox()} t={t} /> }] : []),
          ]} />
        </div>
      );
    })
  );

  return (
    <main lang={lang === "bn" ? "bn" : "en"} className="relative z-10 mx-auto max-w-xl px-4 pb-20 pt-4 text-left">
      {/* v0.27.0: one column, one width; identity + language first, then
          the total, then each bill as a card. */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="inline-flex items-center gap-2 text-sm font-semibold text-vault-gold"><span aria-hidden="true" className="grid h-7 w-7 place-items-center rounded-lg bg-accent text-[0.85rem] font-extrabold text-white">D</span>{t.eyebrow}</p>
        <RetailerLanguageToggle lang={lang} label={t.toggleLabel} />
      </div>
      <h1 className="mt-4 font-display text-2xl font-bold leading-snug">
        {t.hero}
      </h1>
      <p className="mt-1.5 text-sm leading-relaxed text-vault-muted">
        {fill(t.shopIntro, { shop: shop.name })} · {distributor}
      </p>
      {!number && invoices.length > 0 && (
        <section aria-label={lang==="bn" ? "মোট বাকি" : "Total owed"} className="mt-4 flex items-center gap-4 rounded-xl border border-hairline bg-vault-panel px-4 py-4 shadow-card">
          <span aria-hidden="true" className="grid h-11 w-11 shrink-0 place-items-center rounded-xl bg-accent-soft text-accent"><svg viewBox="0 0 24 24" className="h-6 w-6" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M4 7.5V18a2 2 0 0 0 2 2h14V9.5H6A2 2 0 0 1 4 7.5Zm0 0A2 2 0 0 1 6 5.5h11v4" /><circle cx="16.5" cy="14.8" r="1" /></svg></span>
          <span className="min-w-0">
            <span className="block text-sm text-vault-muted">{lang==="bn" ? "মোট বাকি" : "Total still owed"}</span>
            <span className="block font-display text-3xl font-black tabular-nums">{formatTaka(owedTotal)}</span>
            <span className="block text-sm text-vault-muted">{lang==="bn" ? `${openCount}টি বিল · শুধু যাচাই করা পরিশোধ বাদ দেওয়া হয়েছে` : `${openCount} unpaid bill${openCount === 1 ? "" : "s"} · only verified payments are deducted`}</span>
          </span>
        </section>
      )}
      <RetailerAgreements bn={lang==="bn"} proposals={retailerProposals} commitments={retailerCommitments} disputes={retailerDisputes} />
      {invoices.length > 0 && (
        <div className="mt-4 space-y-4 text-left">
          {invoiceCards}
        </div>
      )}

      <RetailerExplainer bn={lang==="bn"} distributor={distributor ?? ""} />

      <details className={`mt-4 w-full ${cardCls} text-left`}>
        <summary className="cursor-pointer font-semibold">{lang==="bn" ? "আমার সাপ্তাহিক সীমা" : "My weekly limit"}</summary>
        <p className="mb-2 mt-3 text-sm">{(scope?.members??1)>1 ? (lang==="bn"?"অনুমোদিত যৌথ সীমা":"Verified shared limit") : (lang==="bn"?"শুধু এই দোকানের সীমা। যৌথ সীমা যাচাই হয়নি।":"This shop only. Shared capacity unverified.")}</p>
        <WeeklyCapForm key={shop.weekly_cap} currentCap={shop.weekly_cap} t={t} />
        <CapacityLink bn={lang==="bn"} members={scope?.members??1}/>
      </details>

      {/* v0.12.1, post-§16 owner-approved batch (audit J-P1-06,
          disclosure copy only): where the retailer's voice and words
          go when DueMate calls. Disclosure only — no retention or
          deletion behaviour changes here. */}
      <p className="mt-3 text-xs leading-relaxed text-vault-muted">
        {t.disclosureShop}
      </p>

      {/* v0.19.0, item A1 — strict consent: the retailer grants, on
          their own link page, that DueMate may call them about their
          bills. The grant (version + timestamp) is what the call
          gate requires; a staff toggle alone no longer authorises
          a call. */}
      <div className={`mt-6 w-full ${cardCls} text-left`}>
        {await (async () => {
          const rec = await permissionForShop(shop.id);
          const kind = consentKind(rec);
          const source = kind === "retailer" ? "link" as const
            : kind === "attested" ? (rec?.channel === "retailer-in-person" ? "in-person" as const : "phone" as const)
            : null;
          return <ConsentGrantForm t={t} alreadyGranted={hasCallConsent(rec)} source={source} />;
        })()}
      </div>

      <details className={`mt-4 w-full ${cardCls} text-left`}>
        <summary className="cursor-pointer font-semibold">{lang==="bn" ? "আমার রেকর্ড মুছুন" : "Delete my conversation records"}</summary>
        <div className="mt-3"><DeleteCallHistoryForm t={t} /></div>
      </details>

      <form
        method="get"
        className={`mt-6 ${cardCls} text-left`}
      >
        <label className="block text-xs text-vault-muted">{t.invoiceLabel}</label>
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
        <p className="mt-6 rounded-xl border border-hairline bg-vault-panel px-4 py-3 text-sm text-vault-muted">
          {number
            ? fill(t.noInvoiceNumber, { number, shop: shop.name })
            : fill(t.noInvoices, { shop: shop.name })}
        </p>
      )}

      {staffViewing && <div className="mt-10">
        <Link
          href="/dashboard"
          className="inline-block rounded-lg border border-hairline px-5 py-2.5 text-sm font-semibold text-vault-muted transition-colors hover:border-vault-gold hover:text-vault-ink"
        >
          {t.backLink}
        </Link>
      </div>}
    </main>
  );
}
