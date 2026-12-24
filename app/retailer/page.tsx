import { decisionTextWithoutOutcome } from "@/lib/dispute-labels";
import { getSessionUser } from "@/lib/auth";
import CapacityLink from "./CapacityLink";
import { getDistributorNameForShop,isDemoScopeForInvoice,recentEvidence } from "@/lib/db";
import { AgreementActions } from "./AgreementActions";
import { capacityScope } from "@/lib/capacity";
import Link from "next/link";
import { cookies } from "next/headers";
import { retailerShop, retailerInvoices, permissionForShop } from "@/lib/db";
import { hasCallConsent, consentKind } from "@/lib/consent";
import { getRetailerShopId } from "@/lib/retailer-links";
import { bkashSandbox,bkashConfigured } from "@/lib/bkash";
import { formatDateBD, dhakaDateOf } from "@/lib/dates";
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
import BillPicture from "./BillPicture";
// v0.16.0, P2 batch, audit J-P2-02: shared Vault atoms — this page
// used to carry the old navy/gold card + button classes inline.
import { inputCls, ghostBtn, cardCls } from "@/lib/ui";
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
          id: d.id, reference: d.reference, invoice_number: d.invoice_number, status: d.status, category_label: lang === "bn" ? (d.category === "WRONG_AMOUNT" ? "বিলের অঙ্ক ভুল" : t.disputeLabels[d.category] ?? t.disputeLabels.OTHER!) : d.category_label,
          disputed_amount: d.disputed_amount, reason: d.reason, created_at: String(d.created_at), reopens_reference: d.reopens_reference,
          decision: d.decision ? { outcome: d.decision.outcome, decision: d.decision.decision, decided_at: String(d.decision.decided_at) } : null,
        })) : []),
      ])
    : [[], [], []];

  const head = (
    <div className="flex items-center justify-between gap-3">
      <p className="inline-flex min-w-0 items-center gap-2 text-sm font-semibold text-vault-gold"><span aria-hidden="true" className="grid h-7 w-7 shrink-0 place-items-center rounded-lg bg-accent text-[0.85rem] font-extrabold text-white">D</span>{t.eyebrow}</p>
      <RetailerLanguageToggle lang={lang} label={t.toggleLabel} />
    </div>
  );
  if (!shop) {
    return (
      <main lang={lang === "bn" ? "bn" : "en"} className="relative z-10 mx-auto w-full max-w-lg px-4 pb-16 pt-4 text-left sm:pt-16">
        {head}
        <h1 className="mt-6 font-display text-2xl font-bold leading-snug sm:mt-10">
          {t.hero}
        </h1>
        <p className="mt-3 text-base leading-relaxed">
          {t.noShopIntro}
        </p>
        {/* Paste-a-link (v0.11.11, review item 23): a retailer who has
            the link in another app can paste it here instead of
            tapping it — it opens the same confirmation page. */}
        <PasteLinkForm t={t} />
        <div className="mt-6 space-y-3 text-sm leading-relaxed text-vault-muted">
          <p>{t.noShopPhone}</p>
          <p>{t.disclosureNoShop}</p>
          <p>{t.afterOpen}</p>
        </div>
        {staffViewing && <p className="mt-8"><Link href="/dashboard" className={`${ghostBtn} inline-flex min-h-11 items-center`}>{t.backLink}</Link></p>}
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
  // Test-mode bKash works only on sample data and real bKash only outside it
  // (lib/bkash-create.ts), so the button appears only where a payment can start.
  const canPayBkash = bkashConfigured() && invoices.length > 0 && (await isDemoScopeForInvoice(invoices[0].id)) === bkashSandbox();
  const owedTotal = invoices.filter((i) => i.status !== "SETTLED").reduce((a, i) => a + Math.max(0, Number(i.accounting_remainder ?? i.amount)), 0);
  const openCount = invoices.filter((i) => i.status !== "SETTLED" && Number(i.accounting_remainder ?? i.amount) > 0).length;
  const picture = invoices.map((i) => {
    const owed = i.status === "SETTLED" ? 0 : Math.max(0, Number(i.accounting_remainder ?? i.amount));
    return { id: i.id, number: i.number, owed, waiting: Math.min(owed, Number(i.pending_declarations ?? 0)), paid: Number(i.allocated_total ?? 0), credit: Number(i.credited_total ?? 0) };
  });
  // Bills that still need something come first; paid ones after them.
  const ordered = [...invoices].sort((a, b) => Number(a.status === "SETTLED") - Number(b.status === "SETTLED"));
  const invoiceCards = await Promise.all(
    ordered.map(async (inv) => {
      const confirmations = inv.confirmation ? [inv.confirmation] : [];
      const dispute = inv.status === "DISPUTED" ? inv.dispute_reason : null;
      // What was agreed when a dispute was resolved (smooth dispute
      // flow): shown on the invoice card once it is open again.
      const resolutionNote = inv.status !== "DISPUTED" ? inv.resolution_note : null;
      const remaining = Number(inv.accounting_remainder ?? inv.amount);
      const reported = Number(inv.pending_declarations ?? 0);
      return (
        <div key={inv.id} id={`bill-${inv.id}`} className="scroll-mt-4 rounded-xl border border-hairline bg-vault-panel p-4 shadow-card sm:p-5">
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <h3 className="text-base font-bold [overflow-wrap:anywhere]">{inv.number}</h3>
              <p className="mt-0.5 text-sm text-vault-muted">{fill(t.due, { date: formatDateBD(inv.due_date, lang) })}</p>
            </div>
            <span
              className={`inline-flex shrink-0 rounded-full px-2.5 py-0.5 text-xs font-semibold ring-1 ring-inset ${
                inv.status === "SETTLED"
                  ? "bg-[#e3f1e6] text-[#1d5b2c] ring-[#bcdcc4]"
                  : inv.status === "DISPUTED"
                    ? "bg-[#fbe5e2] text-[#8e2318] ring-[#f0c1ba]"
                    : inv.status === "OPEN"
                      ? "bg-[#eef1ef] text-[#585d55] ring-[#ddd8cb]"
                      : "bg-[#fbf1d3] text-[#6b4a00] ring-[#ecd894]"
              }`}
            >
              {inv.status === "SETTLED" ? t.statusSettled : inv.status === "DISPUTED" ? t.statusDisputed : inv.status === "OPEN" ? t.statusOpen : lang==="bn"?"টাকা চাওয়া বন্ধ":"Collection paused"}
            </span>
          </div>
          {/* v0.28.0: what is owed first, then how it was worked out
              (original − verified − approved credit). */}
          <p className="mt-2"><span className="font-display text-[1.75rem] font-black leading-tight tabular-nums">{formatTaka(remaining)}</span> <span className="text-sm text-vault-muted">{lang === "bn" ? "বাকি" : "still owed"}</span></p>
          <dl className="mt-2 flex flex-wrap gap-x-6 gap-y-1 text-sm">
            <div className="flex gap-1.5"><dt className="text-vault-muted">{lang === "bn" ? "মূল বিল" : "Original invoice"}</dt><dd className="tabular-nums">{formatTaka(inv.amount)}</dd></div>
            <div className="flex gap-1.5"><dt className="text-vault-muted">{lang==="bn"?"যাচাইকৃত পরিশোধ":"Verified payments"}</dt><dd className="tabular-nums">{formatTaka(Number(inv.allocated_total ?? 0))}</dd></div>
            {Number(inv.credited_total ?? 0) > 0 && <div className="flex gap-1.5"><dt className="text-vault-muted">{lang==="bn"?"অনুমোদিত ক্রেডিট নোট (ফেরত/ছাড়)":"Approved credit notes (returns/discounts)"}</dt><dd className="tabular-nums">{formatTaka(Number(inv.credited_total))}</dd></div>}
          </dl>
          {inv.historical_hold && <p role="status" className="mt-3 rounded-lg border border-[#ecd894] bg-[#fdf6e2] px-3 py-2 text-sm text-[#5c4200]">{lang==="bn"?"পুরোনো পরিশোধ যাচাই হচ্ছে। এখন টাকা চাওয়া হবে না।":"Historical payment under review. Collection paused."} · {formatTaka(Number(inv.historical_amount)||0)}</p>}

          {proofs.filter(p=>p.invoice_number===inv.number).map(p=><p className="mt-2 flex flex-wrap items-center gap-2 text-sm" key={p.code}>{p.reversed?(lang==="bn"?"এই বিলের জমা বাতিল করা হয়েছে":"Payment allocation reversed"):p.kind==="payment"?(lang==="bn"?"এই বিলে জমা":"Payment allocation"):(lang==="bn"?"আপনি কথা দিয়েছেন (টাকা দেওয়া নয়)":"You promised (not a payment)")} · {formatTaka(p.amount)}{p.kind==="commitment"&&(p.current_date||p.effective_date)?(lang==="bn"?` · ${formatDateBD(p.current_date||p.effective_date, lang)} তারিখের মধ্যে${p.current_date&&p.effective_date&&p.current_date!==p.effective_date?` (আগে ${formatDateBD(p.effective_date, lang)} ছিল, দেরি ডেলিভারির কারণে বদলেছে)`:""}`:` by ${formatDateBD(p.current_date||p.effective_date, lang)}${p.current_date&&p.effective_date&&p.current_date!==p.effective_date?` (moved from ${formatDateBD(p.effective_date, lang)} because delivery was late)`:""}`):""} <a className={p.kind==="payment"&&!p.reversed?"inline-flex min-h-11 items-center rounded-lg bg-vault-gold px-3 text-sm font-semibold text-white":"inline-flex min-h-11 items-center rounded-lg border border-[#c9d3cd] bg-surface px-3 text-sm font-semibold text-vault-ink"} href={`/receipts/verify?code=${encodeURIComponent(p.code)}`}>{p.code}</a></p>)}
          {confirmations.length > 0 && (
            <p className="mt-3 text-sm font-medium text-accent">
              ✓ {confirmations[0].balance_version!==null && inv.balance_version!==undefined && confirmations[0].balance_version!==inv.balance_version ? (lang==="bn"?"আগে নিশ্চিত করেছিলেন (হিসাব পরে বদলেছে)":"Earlier confirmation (balance has since changed)") : t.confirmed} {formatTaka(confirmations[0].amount)}
              {confirmations[0].note ? ` — “${confirmations[0].note}”` : ""} ({formatDateBD(dhakaDateOf(confirmations[0].created_at), lang)})
            </p>
          )}
          {dispute && (
            <p className="mt-3 rounded-lg border border-[#f0c1ba] bg-[#fdf1ef] px-3 py-2 text-sm leading-relaxed text-[#7c1f15]">
              {fill(t.disputeOpen, { reason: dispute })}
            </p>
          )}
          {resolutionNote && (
            <p className="mt-3 text-sm text-vault-muted">
              {fill(t.agreed, { note: decisionTextWithoutOutcome(resolutionNote) })}
            </p>
          )}

          {/* Cash someone reported is shown to the person who handed it over, and
              never as paid. It says "reported": DueMate does not know who is right. */}
          {reported > 0 && (
            <div className="mt-3 rounded-lg border border-[#ecd894] bg-[#fdf6e2] px-3 py-2 text-sm leading-relaxed text-[#5c4200]" role="note">
              <p><b className="font-semibold">{lang==="bn" ? `${formatTaka(reported)} নগদ দেওয়া হয়েছে বলে লেখা আছে।` : `${formatTaka(reported)} cash is reported on this bill.`}</b>{" "}
                {inv.status === "SETTLED"
                  ? (lang==="bn" ? "পরিবেশক এখনও এই টাকা মিলিয়ে দেখেননি। এই বিলে আর বাকি নেই, তাই পরিবেশককে জিজ্ঞেস করুন।" : "Your distributor has not confirmed it. This bill owes nothing more, so ask them about this money.")
                  : (lang==="bn" ? "পরিবেশক এখনও মিলিয়ে দেখেননি। টাকা মিলে গেলে তবেই আপনার বাকি কমবে।" : "Your distributor has not confirmed it yet. Your balance goes down only after that.")}</p>
              {inv.status === "OPEN" && <p className="mt-1">{lang==="bn" ? "অঙ্কটি ভুল? নিচে ‘বিলে সমস্যা আছে’ চাপুন।" : "Wrong amount? Press “Something is wrong” below."}</p>}
            </div>
          )}
          {Number(inv.pending_adjustments ?? 0) > 0 && (
            <p className="mt-3 text-sm text-vault-muted" role="note">
              {lang==="bn"
                ? `${formatTaka(Number(inv.pending_adjustments))} টাকার একটি ক্রেডিট নোট (ফেরত/নষ্ট/ছাড়) যাচাই হচ্ছে। অনুমোদনের আগে বাকি থেকে বাদ যাবে না।`
                : `A credit note of ${formatTaka(Number(inv.pending_adjustments))} (return, damage or discount) is being checked. It is not deducted until it is approved.`}
            </p>
          )}
          <BillChoices key={`${inv.id}-${inv.status}-${inv.balance_version}`} bn={lang==="bn"} options={[
            ...(inv.status === "OPEN" ? [{ key: "confirm", label: lang==="bn" ? "হিসাব ঠিক আছে — নিশ্চিত করি" : "The amount is right — confirm it", short: lang==="bn" ? "হিসাব ঠিক আছে" : "The amount is right",
              node: <ConfirmForm key={inv.balance_version} balanceVersion={inv.balance_version!} invoiceId={inv.id} amount={remaining} t={t} alreadyConfirmed={Boolean(inv.confirmation && inv.confirmation.balance_version !== null && inv.confirmation.balance_version === inv.balance_version)} /> }] : []),
            ...(inv.status === "OPEN" ? [{ key: "problem", label: lang==="bn" ? "বিলে সমস্যা আছে — জানাই" : "Something is wrong — report it", short: lang==="bn" ? "বিলে সমস্যা আছে" : "Something is wrong",
              node: <DisputeForm invoiceId={inv.id} invoiceNumber={inv.number} remaining={remaining} t={t} /> }] : []),
            ...(["OPEN","RETAILER_HOLD","DELIVERY_REVIEW"].includes(inv.status) ? [{ key: "plan", label: lang==="bn" ? "কবে দিতে পারব জানাই / সাহায্য চাই" : "Say when I can pay, or ask for help", short: lang==="bn" ? "কবে দিতে পারব" : "Say when I can pay",
              node: <AgreementActions bill={inv.number} remaining={remaining} invoiceId={inv.id} version={inv.balance_version!} bn={lang==="bn"} held={inv.status!=="OPEN"}/> }] : []),
            ...(inv.status === "OPEN" && canPayBkash ? [{ key: "bkash", label: lang==="bn" ? "bKash-এ পরিশোধ করি" : "Pay with bKash", minor: true,
              node: <PayWithBkash invoiceId={inv.id} amount={inv.amount} remaining={remaining} sandbox={bkashSandbox()} t={t} /> }] : []),
          ]} />
        </div>
      );
    })
  );

  // v0.28.0: on a phone the order is total → what waits for an answer → each
  // bill → the retailer's own controls. On a wide screen those controls sit
  // beside the bills instead of 1,500px below them.
  const fold = "group rounded-xl border border-hairline bg-vault-panel px-4 shadow-card";
  const foldHead = "flex min-h-14 cursor-pointer list-none items-center justify-between gap-3 text-base font-semibold [&::-webkit-details-marker]:hidden";
  const arrow = <span aria-hidden="true" className="text-vault-gold transition-transform group-open:rotate-90">›</span>;
  return (
    <main lang={lang === "bn" ? "bn" : "en"} className="relative z-10 mx-auto w-full max-w-xl px-4 pb-16 pt-3 text-left lg:max-w-[1080px] lg:px-6 lg:pt-6">
      {head}
      <div className="mt-4 grid grid-cols-[minmax(0,1fr)] items-start gap-4 lg:mt-8 lg:grid-cols-[minmax(0,1fr)_350px] lg:gap-8">
        <div className="grid min-w-0 gap-4">
          <div>
            <h1 className="font-display text-2xl font-bold leading-snug">
              {t.hero}
            </h1>
            <p className="mt-1 text-sm text-vault-muted"><b className="font-semibold text-vault-ink">{shop.name}</b> · {distributor}</p>
          </div>
          {!number && invoices.length > 0 && (
            <section aria-label={lang==="bn" ? "মোট বাকি" : "Total owed"} className="rounded-xl border border-hairline bg-vault-panel p-4 shadow-card sm:p-5">
              <p className="text-sm text-vault-muted">{lang==="bn" ? "মোট বাকি" : "Total still owed"} · {lang==="bn" ? `${openCount}টি বিল` : `${openCount} unpaid bill${openCount === 1 ? "" : "s"}`}</p>
              <p className="font-display text-[2.75rem] font-black leading-tight tabular-nums">{formatTaka(owedTotal)}</p>
              <BillPicture bills={picture} bn={lang==="bn"} />
            </section>
          )}
          <RetailerAgreements bn={lang==="bn"} proposals={retailerProposals} commitments={retailerCommitments} disputes={retailerDisputes} />
          {invoices.length > 0 && (
            <section aria-labelledby="bills-h" className="grid gap-4">
              <h2 id="bills-h" className="-mb-1 text-lg font-bold">{lang==="bn" ? "আপনার বিল" : "Your bills"}</h2>
              {invoiceCards}
            </section>
          )}
          {invoices.length === 0 && (
            <p className="rounded-xl border border-hairline bg-vault-panel px-4 py-3 text-sm text-vault-muted">
              {number
                ? fill(t.noInvoiceNumber, { number, shop: shop.name })
                : fill(t.noInvoices, { shop: shop.name })}
            </p>
          )}
          {(invoices.length > 1 || number) && (
            <form method="get" className="flex flex-wrap items-end gap-2">
              <label className="min-w-0 flex-1 basis-40 text-sm font-medium">{t.invoiceLabel}
                <input name="number" defaultValue={number} placeholder={t.invoicePlaceholder} className={inputCls + " mt-1"} />
              </label>
              <button className={`${ghostBtn} min-h-11`}>{t.findInvoice}</button>
            </form>
          )}
        </div>

        <aside className="grid min-w-0 gap-4">
          {/* v0.19.0, item A1 — strict consent: the retailer grants, on
              their own link page, that DueMate may call them about their
              bills. The grant (version + timestamp) is what the call
              gate requires; a staff toggle alone no longer authorises
              a call. v0.12.1 (audit J-P1-06): who may call, and where the
              retailer's choice goes, is stated right above that choice. */}
          <section className={cardCls}>
            {await (async () => {
              const rec = await permissionForShop(shop.id);
              const kind = consentKind(rec);
              const source = kind === "retailer" ? "link" as const
                : kind === "attested" ? (rec?.channel === "retailer-in-person" ? "in-person" as const : "phone" as const)
                : null;
              return <ConsentGrantForm t={t} alreadyGranted={hasCallConsent(rec)} source={source} disclosure={t.disclosureShop} />;
            })()}
          </section>

          <RetailerExplainer bn={lang==="bn"} intro={fill(t.shopIntro, { shop: shop.name })} />

          <details className={fold}>
            <summary className={foldHead}>{lang==="bn" ? "আমার সাপ্তাহিক সীমা" : "My weekly limit"}{arrow}</summary>
            <div className="border-t border-hairline py-3">
              <p className="mb-3 text-sm text-vault-muted">{(scope?.members??1)>1 ? (lang==="bn"?"অনুমোদিত যৌথ সীমা":"Verified shared limit") : (lang==="bn"?"শুধু এই দোকানের সীমা। যৌথ সীমা যাচাই হয়নি।":"This shop only. Shared capacity unverified.")}</p>
              <WeeklyCapForm key={shop.weekly_cap} currentCap={shop.weekly_cap} t={t} />
              <CapacityLink bn={lang==="bn"} members={scope?.members??1}/>
            </div>
          </details>

          <details className={fold}>
            <summary className={foldHead}>{lang==="bn" ? "আমার রেকর্ড মুছুন" : "Delete my conversation records"}{arrow}</summary>
            <div className="border-t border-hairline py-3"><DeleteCallHistoryForm t={t} /></div>
          </details>

          <Link href={lang==="bn" ? "/privacy#bn" : "/privacy"} className="inline-flex min-h-11 items-center justify-self-start text-sm font-semibold text-vault-gold">{lang==="bn" ? "আপনার তথ্য কীভাবে রাখা হয়" : "How your information is kept"}</Link>

          {staffViewing && <Link href="/dashboard" className={`${ghostBtn} inline-flex min-h-11 items-center justify-self-start`}>{t.backLink}</Link>}
        </aside>
      </div>
    </main>
  );
}
