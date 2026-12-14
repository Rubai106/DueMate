import CashAssignment from "../../CashAssignment";
import AllocationReview from "../../AllocationReview";
import HistoryReview from "../../HistoryReview";
import HistoryReconcile from "../../HistoryReconcile";
import {historicalCases} from "@/lib/historical-review";
import { dashboardSession } from "../tenant";
import { ghostBtn, inputCls } from "@/lib/ui";
import {
  listShops, listInvoices, listPayments,
  listPendingCashPayments, listBkashTrxNotes, listOpenPaymentReconciliations,
} from "@/lib/db";
import { netFace } from "@/lib/db";
import { bkashSandbox } from "@/lib/bkash";
import SettlementBlocks from "../../SettlementBlocks";
import BkashReconciliationPanel from "../../BkashReconciliationPanel";
import { sourceLabel, isSimulatedPayment, cardCls, Kicker, SectionHeading, TopBar } from "../ui";
import { formatDateBD } from "@/lib/dates";
import { formatTaka } from "@/lib/format";
import { paymentState } from "@/lib/payment-state";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

// One payment, one state (v0.11.16): recorded, confirmed, matched or
// settled — never two at once. The plain-language meanings live in
// exactly one place: the legend paragraph in "Payments on record"
// below (v0.16.0, P2 batch, audit J-P2-04 — the per-row meaning text
// repeated the legend, so it is gone; the row keeps its state pill).
//   Recorded — written down, but not yet confirmed or matched: it
//     counts for nothing yet. (Unmatched cash.)
//   Confirmed — cash the owner confirmed but has not linked to any
//     invoice yet: only assigned cash reduces an invoice.
//   Matched — verified and linked to an invoice: it counts against
//     what is still owed, including partially allocated cash
//     (v0.22.3: linked cash is Matched, never Confirmed).
//   Settled — this payment closed the invoice: nothing more is owed
//     on it.
// v0.12.0, §16 item 14: simulated payments are NOT in this story at
// all — they live in their own "Simulated test payments" section at
// the bottom, never as the headline, never in these states.
const HISTORY_LABEL:Record<string,string>={pending:"Awaiting owner decision",substantiated:"Substantiated operational payment",nonoperational:"Confirmed sandbox or simulation",insufficient:"Insufficient evidence",correction:"Referred for correction"};

/** Plain-language source for the latest-matched line. Simulated
 *  payments never reach this line (v0.12.0, §16 item 14) — the
 *  headline is a real payment only. */
function settlementSourceLabel(source: string): string {
  return sourceLabel(source);
}

// Settlement (v0.11.11): this page shows only settlement — the latest
// matched payment, the full settlement panel, and the payments on
// record — nothing else.
// v0.22.0 (performance at 50,000 invoices): the invoice pickers get at
// most PICKER_LIMIT open invoices — most overdue first, or the matches for
// ?q= (invoice number or shop) — and the payments list shows the latest
// PAYMENTS_LIMIT. At 50k invoices this page was 53 MB / 6 s. The ledger
// export has every payment.
const PICKER_LIMIT = 500;
const PAYMENTS_LIMIT = 300;
export default async function SettlementPage({ searchParams }: { searchParams?: Promise<{ q?: string; cash?:string; offset?:string; bill?:string }> }) {
  const pickerQuery = ((await searchParams)?.q ?? "").trim().toLowerCase().slice(0, 80);
  // v0.11.16, tenant isolation (review P0): every row on this page
  // is the signed-in admin/staff user's distributor's only. v0.22.0: read
  // through dashboardSession, so an SR or must-change session loads nothing.
  const { me, distributorId } = await dashboardSession();
  const reviews=await historicalCases(distributorId);
  const shops = await listShops(distributorId);
  const invoices = await listInvoices(distributorId);
  const payments = await listPayments(distributorId);
  const shopName = new Map(shops.map((s) => [s.id, s.name]));

  const params = await searchParams;
  const remainderOf = (p: typeof payments[number]) => p.amount - Number(p.allocated_amount ?? 0);
  const unassigned = payments.filter(p => p.source === "CASH" && p.matched === 1 && !p.reversed &&
    p.invoice_id === null && p.shop_id && remainderOf(p) > 0 && ["operational","demo"].includes(p.environment ?? ""));
  const offset = Math.min(Math.max(0, Math.trunc(Number(params?.offset) || 0)), Math.max(0,unassigned.length-1));
  const selected = unassigned.find(p => p.id === Number(params?.cash));
  const term = String(params?.bill ?? "").trim().toLowerCase().slice(0,80);
  const eligible = selected ? invoices.filter(i => i.shop_id === selected.shop_id && i.status === "OPEN" &&
    !Number(i.pending_adjustments) && !Number(i.pending_declarations) && Number(i.collectible) > 0 &&
    i.number.toLowerCase().includes(term)).sort((a,b)=>Number(b.number.toLowerCase()===term)-Number(a.number.toLowerCase()===term)) : [];

  const openMatching = invoices
    .filter((i) => i.status === "OPEN")
    .filter((i) => !pickerQuery || i.number.toLowerCase().includes(pickerQuery) || (shopName.get(i.shop_id) ?? "").toLowerCase().includes(pickerQuery))
    .sort((a, b) => String(a.due_date).localeCompare(String(b.due_date)) || a.id - b.id);
  const openTotal = openMatching.length;
  const openInvoices = await Promise.all(openMatching.slice(0, PICKER_LIMIT)
    .map(async (i) => ({
      id: i.id,
      number: i.number,
      amount: i.amount,
      // Outstanding balance (v0.11.1): a partially-paid invoice stays
      // OPEN, so the bKash amount field defaults to what is left, not
      // the full invoice amount.
      remaining: Math.max(0, netFace(i) - Number(i.allocated_total??0)),
      shopName: shopName.get(i.shop_id) ?? "",
    })));

  const pendingCash = await listPendingCashPayments(distributorId);
  // v0.12.0, §16 item 14: the headline matched payment is a REAL one
  // only — simulated payments (STRIPE_SIM + the seeded STRIPE
  // fixture) never headline this page. When no real payment has
  // matched yet, the headline says so instead of showing a simulation.
  const latestMatched = payments
    .filter((p) => p.matched === 1 && p.invoice_id!==null && !isSimulatedPayment(p.source))
    .sort((a, b) => b.id - a.id)[0];
  // v0.12.0, §16 item 16: open bKash reconciliations for the owner to
  // work through (scoped to this distributor — see item 7).
  const openReconciliations = await listOpenPaymentReconciliations(distributorId);
  const invoiceById = new Map(invoices.map((i) => [i.id, i]));
  const latestMatchedInvoice = latestMatched
    ? invoices.find((i) => i.id === latestMatched.invoice_id)
    : undefined;
  // bKash sandbox vs live (v0.11.16): sandbox is the default unless
  // BKASH_SANDBOX is exactly "false" — the page must say so plainly.
  const isBkashSandbox = bkashSandbox();
  // Whether each invoice is settled, for the one-state-per-payment
  // mapping below (a payment on a settled invoice reads "Settled").
  const invoiceSettled = new Map(
    await Promise.all(invoices.map(async (i): Promise<[number, boolean]> => [
      i.id,
      i.status === "SETTLED" || Math.max(0, netFace(i) - Number(i.allocated_total??0)) === 0,
    ]))
  );

  // Empty workspace (design apply): no shops, invoices, payments or
  // anything waiting — one guided panel instead of three stacked
  // empty sections. As soon as any of these exists the full sections
  // below return unchanged, including the record-cash forms (which
  // need a shop, so they are unusable in the all-zero state anyway).
  const isEmpty = shops.length === 0 && invoices.length === 0 &&
    payments.length === 0 && pendingCash.length === 0 &&
    unassigned.length === 0 && reviews.length === 0 &&
    openReconciliations.length === 0;

  return (
    <>
      <TopBar section="settlement" />
      {isEmpty ? (
        <div className="px-5 pb-24 pt-6 min-[901px]:px-7 min-[901px]:pt-[26px]">
          <section aria-label="Settlement" className={cardCls + " px-5 py-10 text-center"}>
            <Kicker>Settlement</Kicker>
            <h2 className="mt-2 font-vault text-[1.35rem] font-semibold">Nothing waiting for your confirmation</h2>
            <p className="mx-auto mt-2 max-w-xl text-sm leading-relaxed text-vault-muted">
              When staff record cash, it appears here for you to confirm or reject. Confirmed
              cash reduces the retailer&apos;s balance; rejected cash stays in the audit trail.
              Add a shop and an invoice first — then payments can be recorded against them.
            </p>
            <p className="mt-3">
              <span className={`inline-block rounded-full border px-2.5 py-1 font-mono text-[0.6rem] uppercase tracking-[0.1em] ${isBkashSandbox ? "border-[#9a6a00]/50 bg-[#fdf3d7] text-[#9a6a00]" : "border-accent/40 bg-accent-soft text-accent"}`}>
                {isBkashSandbox ? "bKash: Sandbox — test payments only, no real money moves" : "bKash: Live — real payments"}
              </span>
            </p>
            <div className="mt-5 flex flex-wrap justify-center gap-2">
              <a href="/dashboard/add-records" className="inline-flex min-h-[42px] items-center rounded-[10px] bg-accent px-4 py-2.5 text-[0.85rem] font-bold text-white transition-colors hover:bg-accent-deep">Add Records →</a>
              <a href="/dashboard/ledger" className={ghostBtn + " inline-flex min-h-[42px] items-center"}>See the ledger</a>
            </div>
          </section>
        </div>
      ) : (
      <>
      <div className="px-5 pb-24 pt-6 min-[901px]:px-7 min-[901px]:pt-[26px]">
      <section id="cash-review" aria-label="Cash allocation" className={cardCls+" grid gap-3 text-sm break-words"}>
        <h2 className="text-lg font-semibold">Confirmed cash awaiting allocation ({unassigned.length})</h2>
        {unassigned.length === 0 ? <p>No confirmed cash waiting for an invoice.</p> : <>
          <p>Check the shop and ledger. Unallocated cash reduces no invoice. Split a receipt across invoices or allocate part of it — the remainder stays here.</p>
          <div className="grid gap-2 md:grid-cols-2">
            {unassigned.slice(offset,offset+10).map(p=><a key={p.id} className="rounded-lg border border-hairline p-3 hover:border-accent"
              href={`?cash=${p.id}&offset=${offset}#cash-review`}>
              #{p.id} · {shopName.get(p.shop_id!)} · {formatTaka(remainderOf(p))} unallocated{Number(p.allocated_amount ?? 0) > 0 ? ` of ${formatTaka(p.amount)}` : ""} · {p.paid_at.slice(0,10)} · Review
            </a>)}
          </div>
          {offset>0 && <a className={ghostBtn} href={`?offset=${Math.max(0,offset-10)}#cash-review`}>Previous payments</a>}
          {offset+10<unassigned.length && <a className={ghostBtn} href={`?offset=${offset+10}#cash-review`}>Next payments</a>}
        </>}
        {selected && <>
          <strong>#{selected.id} · {shopName.get(selected.shop_id!)} · {formatTaka(remainderOf(selected))} unallocated of {formatTaka(selected.amount)} · {selected.reference}</strong>
          <form action="/dashboard/settlement#cash-review" className="flex flex-wrap items-end gap-2">
            <input className="hidden" type="hidden" name="cash" value={selected.id}/>
            <input className="hidden" type="hidden" name="offset" value={offset}/>
            <label className="min-w-0">Find invoice by number<input name="bill" maxLength={80} defaultValue={term} className={inputCls}/></label>
            <button className={ghostBtn}>Search invoices</button>
          </form>
          {eligible.length>30 && <p>Showing 30 of {eligible.length}. Search by exact number for another invoice.</p>}
        </>}
        {params?.cash && <CashAssignment key={String(params.cash)} owner={me.role==="admin"} paymentId={Number(params.cash)}
          amount={selected ? remainderOf(selected) : 0} receiptAmount={selected?.amount ?? 0} bills={eligible.slice(0,30).map(i=>({id:i.id,number:i.number,
            version:i.balance_version!,balance:Number(i.collectible),due:String(i.due_date).slice(0,10)}))}/>}
      </section>
      {reviews.length>0 && <section className={cardCls} aria-label="Historical payment review"><h2>Historical payment review</h2>
        {reviews.map(r=><details key={r.id} className="my-3"><summary>{r.number??"Unreferenced"} · {formatTaka(r.snapshot.amount)} · {HISTORY_LABEL[r.decision]??r.decision}</summary>
          <p>{r.snapshot.source} · originally {r.snapshot.matched?"matched":"unmatched"} · {r.reason}</p>
          <p>Accounting remainder {formatTaka(Number(r.accounting_remainder||0))} · eligible to collect {formatTaka(Number(r.collectible||0))}</p>
          {r.reviewer&&<p>Reviewed by {r.reviewer} · {r.support}</p>}
          {r.historical_stage==="reconciliation"&&<p>Every case on this invoice is decided; the invoice needs an owner reconciliation decision.</p>}
          {r.historical_reconciliation&&<p>Reconciled: {r.historical_reconciliation==="reopen"?"reopened for collection":`kept settled, ${formatTaka(Number(r.written_off||0))} written off`}.</p>}
          {me.loggedIn&&me.role==="admin"&&<HistoryReview id={r.id} decided={r.decision!=="pending"}/>}</details>)}
        {me.loggedIn&&me.role==="admin"&&[...new Map(reviews.filter(r=>r.historical_stage==="reconciliation"&&r.invoice_id).map(r=>[r.invoice_id,r])).values()].map(r=>
          <HistoryReconcile key={"rec"+r.invoice_id} invoiceId={r.invoice_id} number={r.number} face={Number(r.face)} verified={Number(r.allocated_total||0)} remainder={Math.max(0,Number(r.accounting_remainder||0))}/>)}</section>}
        {/* (v0.16.0, P2 batch, audit J-P2-10: the demo-data badge used
            to sit here unconditionally — it now lives once in the
            TopBar, shown only on seeded demo data.) */}
        <section aria-label="Settlement" className={cardCls + " mt-6"}>
          <Kicker>Settlement</Kicker>
          <h2 className="mt-2 font-vault text-[1.05rem] font-semibold">Latest matched</h2>
          {/* bKash sandbox vs live must be unmistakable (v0.11.16):
              sandbox is the default; live only when BKASH_SANDBOX
              is exactly "false". */}
          <p className="mt-2">
            <span className={`inline-block rounded-full border px-2.5 py-1 font-mono text-[0.6rem] uppercase tracking-[0.1em] ${isBkashSandbox ? "border-[#9a6a00]/50 bg-[#fdf3d7] text-[#9a6a00]" : "border-accent/40 bg-accent-soft text-accent"}`}>
              {isBkashSandbox ? "bKash: Sandbox — test payments only, no real money moves" : "bKash: Live — real payments"}
            </span>
          </p>
          {/* The matched line is one template string (v0.11.11, review
              item 17): the arrows and spaces live inside the string,
              so no extractor can drop the spaces between the pieces. */}
          {latestMatched ? (
            <p className="mt-2 text-[0.9rem] leading-relaxed text-vault-muted">
              {/* One template string (v0.11.11, review item 17): the
                  arrows and spaces live inside the string. An
                  unreferenced cash payment has no invoice (v0.11.13),
                  so its shop comes from the payment row itself and it
                  reads as "Unreferenced cash" instead of a number.
                  v0.12.0, §16 item 14: this line is a real payment
                  only — simulated payments never headline here. */}
              {`${settlementSourceLabel(latestMatched.source)} ${formatTaka(latestMatched.amount)} → ${shopName.get(latestMatched.shop_id ?? latestMatchedInvoice?.shop_id ?? -1) ?? ""} → ${latestMatchedInvoice ? latestMatchedInvoice.number : "Unreferenced cash"} → `}
              <b className="font-semibold text-accent">Verified.</b>
              {pendingCash.length > 0 && (
                <>
                  {" "}Cash {formatTaka(pendingCash[0].amount)} from {pendingCash[0].shopName} still needs the
                  owner to confirm it{pendingCash.length > 1 ? ` (${pendingCash.length} waiting)` : ""}.
                </>
              )}
            </p>
          ) : (
            <p className="mt-2 text-[0.9rem] leading-relaxed text-vault-muted">
              No matched payments yet — the first verified payment shows here.
              {pendingCash.length > 0 && (
                <>
                  {" "}Cash {formatTaka(pendingCash[0].amount)} from {pendingCash[0].shopName} still needs the
                  owner to confirm it{pendingCash.length > 1 ? ` (${pendingCash.length} waiting)` : ""}.
                </>
              )}
            </p>
          )}
          <p className="mt-3 text-sm">
            <a
              href="#settlement-full"
              className="inline-flex min-h-[42px] items-center rounded-[10px] bg-accent px-4 py-2.5 text-[0.85rem] font-bold text-white transition-colors hover:bg-accent-deep"
            >
              Open settlement →
            </a>
          </p>
        </section>

        {/* SETTLEMENT, MATCHED (full working panel) */}
        <section id="settlement-full" className="mt-12 scroll-mt-4">
          <Kicker>Settlement, matched</Kicker>
          <SectionHeading>Payments matched to invoices.</SectionHeading>
          {(openTotal > PICKER_LIMIT || pickerQuery) && (
            <form method="get" className="mt-4 flex flex-wrap items-end gap-2 text-sm">
              <label>Find an open invoice (number or shop)
                <input name="q" defaultValue={pickerQuery} className={inputCls + " mt-1"} />
              </label>
              <button className="rounded-lg border border-hairline px-3 py-2" type="submit">Search</button>
              <span className="text-xs text-vault-muted">
                {openTotal > PICKER_LIMIT ? `The lists below hold the ${PICKER_LIMIT} most overdue of ${openTotal} matching open invoices.` : `${openTotal} matching open invoices.`}
              </span>
            </form>
          )}
          <div className="mt-6">
            <SettlementBlocks
              openInvoices={openInvoices}
              isAdmin={me.role === "admin"}
              currentUsername={me.username ?? ""}
              pendingCash={await listPendingCashPayments(distributorId)}
              trxNotes={await listBkashTrxNotes(distributorId)}
              shops={shops.map((s) => ({ id: s.id, name: s.name }))}
              bkashSandbox={isBkashSandbox}
            />
          </div>
          {/* bKash RECONCILIATION (v0.12.0, §16 item 16) — owner
              only. Verified bKash money that could not be applied to
              its invoice waits here: apply it once room has opened,
              or close it with a note saying how the money was handled
              (refunded offline, written off). Staff see nothing here;
              the route enforces the same owner-only rule. */}
          {me.role === "admin" && (
            <div className="mt-8 text-left">
              <h3 className="font-mono text-[0.62rem] uppercase tracking-[0.18em] text-accent">bKash reconciliation</h3>
              <p className="mt-2 text-xs leading-relaxed text-vault-muted">
                Verified bKash money that could not be matched to an invoice yet. Apply it when there is room on the
                invoice, or close it with a note saying how the money was handled.
              </p>
              <div className="mt-4">
                <BkashReconciliationPanel
                  items={openReconciliations.map((r) => ({
                    id: r.id,
                    invoiceNumber: invoiceById.get(r.invoice_id)?.number ?? `#${r.invoice_id}`,
                    amount: r.amount,
                    trxId: r.trx_id,
                    reason: r.reason,
                  }))}
                />
              </div>
            </div>
          )}

          {payments.filter((p) => !isSimulatedPayment(p.source)).length > 0 && (
            <div className="mt-8 text-left">
              <h3 className="font-mono text-[0.62rem] uppercase tracking-[0.18em] text-accent">Payments on record</h3>
              {/* One state per payment (v0.11.16) — recorded, confirmed,
                  matched or settled — with what each one means. */}
              <p className="mt-2 text-xs leading-relaxed text-vault-muted">
                Recorded — written down, counts for nothing yet. Confirmed — the owner confirmed the cash. Only assigned cash reduces an invoice.
                Matched — verified and linked to an invoice, it counts. Settled — the payment closed the invoice, nothing more is owed.
              </p>
              {payments.filter((p) => !isSimulatedPayment(p.source)).length > PAYMENTS_LIMIT && (
                <p className="mt-2 text-xs text-vault-muted">Showing the latest {PAYMENTS_LIMIT} of {payments.filter((p) => !isSimulatedPayment(p.source)).length} payments. <a className="font-semibold text-vault-gold hover:text-vault-goldsoft" href="/api/export/ledger">Export the ledger</a> for every invoice&apos;s verified and pending totals.</p>
              )}
              {payments.filter((p) => !isSimulatedPayment(p.source)).sort((a, b) => b.id - a.id).slice(0, PAYMENTS_LIMIT).map((p) => {
                const st = p.reversed?"Reversed":paymentState(p, p.invoice_id !== null && (invoiceSettled.get(p.invoice_id) ?? false));
                return (
                <div key={p.id} className="mt-2 flex flex-wrap items-center gap-x-3 border-t border-dashed border-hairline pt-2 text-sm">
                  <span className="font-mono text-xs text-vault-muted">{p.reference || "—"}</span>
                  {p.assignment_reason && <span className="break-all">#{p.id} · Assigned{p.invoice_id ? ` to ${invoiceById.get(p.invoice_id)?.number}` : ""} by {p.assigned_by} · {p.assignment_reason}</span>}
                  {Number(p.allocated_amount ?? 0) > 0 && p.invoice_id === null && <span>{formatTaka(Number(p.allocated_amount))} allocated · {formatTaka(p.amount - Number(p.allocated_amount))} unallocated</span>}
                  <b>{formatTaka(p.amount)}</b>
                  <span className={`shrink-0 rounded-full border border-hairline px-2.5 py-1 font-mono text-[0.6rem] uppercase tracking-[0.1em] ${st === "Settled" ? "bg-accent-soft text-accent" : st === "Matched" ? "bg-accent-soft text-accent" : st === "Confirmed" ? "bg-paper text-vault-muted" : "bg-[#fdf3d7] text-[#9a6a00]"}`}>
                    {st}
                  </span>
                  {me.loggedIn&&me.role==="admin"&&p.matched===1&&p.invoice_id&&!p.reversed&&p.source!=="HISTORICAL_ALLOCATION"&&<AllocationReview paymentId={p.id}/>}
                  {p.reversed && p.reviewed_amount!=null && <span>Owner reviewed · {formatTaka(p.reviewed_amount)} reapplied</span>}
                  {me.loggedIn && me.role==="admin" && p.reversed && p.reviewed_amount==null && p.source!=="HISTORICAL_ALLOCATION" && <AllocationReview paymentId={p.id} reversed/>}
                  {p.paid_at && <span className="text-xs text-vault-muted">{formatDateBD(p.paid_at.slice(0, 10))}</span>}
                </div>
                );
              })}
            </div>
          )}

          {/* SIMULATED TEST PAYMENTS (v0.12.0, §16 item 14) — kept
              apart from real money, labelled as what they are. The
              matching on these is real; the money is not. */}
          {payments.filter((p) => isSimulatedPayment(p.source)).length > 0 && (
            <div className="mt-8 text-left">
              <h3 className="font-mono text-[0.62rem] uppercase tracking-[0.18em] text-accent">Simulated test payments</h3>
              <p className="mt-2 text-xs leading-relaxed text-vault-muted">
                Test payments only — no real money moved. They count for nothing in the totals above.
              </p>
              {payments.filter((p) => isSimulatedPayment(p.source)).map((p) => (
                <div key={p.id} className="mt-2 flex flex-wrap items-center gap-x-3 border-t border-dashed border-hairline pt-2 text-sm">
                  <span className="font-mono text-xs text-vault-muted">{p.reference || "—"}</span>
                  <b>{formatTaka(p.amount)}</b>
                  <span className="shrink-0 rounded-full border border-[#9a6a00]/50 bg-[#fdf3d7] px-2.5 py-1 font-mono text-[0.6rem] uppercase tracking-[0.1em] text-[#9a6a00]">
                    Simulated — no real money
                  </span>
                  {me.loggedIn&&me.role==="admin"&&p.matched===1&&p.invoice_id&&!p.reversed&&p.source!=="HISTORICAL_ALLOCATION"&&<AllocationReview paymentId={p.id}/>}
                  {p.paid_at && <span className="text-xs text-vault-muted">{formatDateBD(p.paid_at.slice(0, 10))}</span>}
                </div>
              ))}
            </div>
          )}
        </section>
      </div>
      </>
      )}
    </>
  );
}
