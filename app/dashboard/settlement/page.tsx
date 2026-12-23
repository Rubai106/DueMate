import { ActionLink, Chip, Disclosure, Page, PageHeader, StatTile, tableCls, thCls, tdCls, moneyCls, type Tone } from "../kit";
import { verifiedReceived } from "@/lib/money";
import CashAssignment from "../../CashAssignment";
import AllocationReview from "../../AllocationReview";
import HistoryReview from "../../HistoryReview";
import HistoryReconcile from "../../HistoryReconcile";
import {historicalCases} from "@/lib/historical-review";
import { dashboardSession } from "../tenant";
import { ghostBtn, inputCls } from "@/lib/ui";
import {
  listShops, listInvoices, listPayments, isSampleScopeWorkspace,
  listPendingCashPayments, listBkashTrxNotes, listOpenPaymentReconciliations,
  listBkashAttemptsNeedingVerification,
} from "@/lib/db";
import { netFace } from "@/lib/db";
import { bkashSandbox } from "@/lib/bkash";
import SettlementBlocks from "../../SettlementBlocks";
import BkashReconciliationPanel from "../../BkashReconciliationPanel";
import { isSimulatedPayment, sourceLabel, TopBar } from "../ui";
import { formatDateBD, dhakaTodayISO } from "@/lib/dates";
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
// v0.28.0: the newest payments are on the page; the rest of the latest 300
// open under them, in the same table layout.
const PAYMENTS_FIRST = 12;
const STATE_TONE: Record<string, Tone> = { Recorded: "warn", Confirmed: "info", Matched: "ok", Settled: "ok", Reversed: "stop" };
const panel = "min-w-0 rounded-2xl border border-hairline bg-surface";
const pageLink = "inline-flex min-h-11 items-center px-1 text-sm font-semibold text-vault-gold hover:text-vault-goldsoft";
export default async function SettlementPage({ searchParams }: { searchParams?: Promise<{ q?: string; cash?:string; offset?:string; bill?:string; shopId?:string; invoiceId?:string }> }) {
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
  const eligible = selected ? invoices.filter(i => i.shop_id === selected.shop_id && i.status === "OPEN" && !i.human_help &&
    !Number(i.pending_adjustments) && !Number(i.pending_declarations) && Number(i.collectible) > 0 &&
    i.number.toLowerCase().includes(term)).sort((a,b)=>Number(b.number.toLowerCase()===term)-Number(a.number.toLowerCase()===term)) : [];

  const openMatching = invoices
    .filter((i) => i.status === "OPEN" && !i.human_help && Math.max(0, netFace(i) - Number(i.allocated_total ?? 0)) > 0)
    .filter((i) => !pickerQuery || i.number.toLowerCase().includes(pickerQuery) || (shopName.get(i.shop_id) ?? "").toLowerCase().includes(pickerQuery))
    .sort((a, b) => String(a.due_date).localeCompare(String(b.due_date)) || a.id - b.id);
  const openTotal = openMatching.length;
  // Preselect from a shop page (2026-12-21 E2E): validated against
  // this tenant's own shops/invoices; bogus or cross-tenant values
  // are ignored. The chosen invoice is moved into the picker even
  // outside the limit/search, or the select falls back to [0].
  const wantShopId = shops.some((s) => s.id === Number(params?.shopId)) ? Number(params?.shopId) : 0;
  const wantInvoice = invoices.find((i) => i.id === Number(params?.invoiceId) && i.status === "OPEN"
    && (!wantShopId || i.shop_id === wantShopId));
  const pickerRows = wantInvoice && !openMatching.slice(0, PICKER_LIMIT).some((i) => i.id === wantInvoice.id)
    ? [wantInvoice, ...openMatching.slice(0, PICKER_LIMIT - 1)] : openMatching.slice(0, PICKER_LIMIT);
  const openInvoices = await Promise.all(pickerRows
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
  const monthVerified = await verifiedReceived(distributorId, dhakaTodayISO().slice(0, 8) + "01", dhakaTodayISO());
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
  // Attempts bKash has not definitively answered for, plus recent
  // failed ones — the owner re-checks them from the same panel, so a
  // completed-but-failed payment (query raced the execute) is never
  // stranded without a recovery path.
  const bkashAttemptsToRecheck = me.role === "admin"
    ? await listBkashAttemptsNeedingVerification(distributorId)
    : [];
  const invoiceById = new Map(invoices.map((i) => [i.id, i]));
  const outstandingOf = (invoiceId: number) => {
    const i = invoiceById.get(invoiceId);
    return i ? Math.max(0, netFace(i) - Number(i.allocated_total ?? 0)) : 0;
  };
  const latestMatchedInvoice = latestMatched
    ? invoices.find((i) => i.id === latestMatched.invoice_id)
    : undefined;
  // bKash sandbox vs live (v0.11.16): sandbox is the default unless
  // BKASH_SANDBOX is exactly "false" — the page must say so plainly.
  const isBkashSandbox = bkashSandbox();
  const sample = await isSampleScopeWorkspace(distributorId);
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
    openReconciliations.length === 0 && bkashAttemptsToRecheck.length === 0;

  // Test payments exist only on sample data; a real business has none to be warned about.
  const bkashText = !isBkashSandbox ? "bKash: connected — real payments" : sample ? "bKash: test payments only, no real money moves" : "Record cash and bKash here. Money counts after the owner confirms it.";
  if (isEmpty) return (
    <>
      <TopBar section="settlement" hideTitle />
      <Page>
        <PageHeader title="Payments" sub={bkashText} />
        <section aria-label="Settlement" className={`${panel} mt-5 max-w-2xl p-5`}>
          <h2 className="text-base font-semibold">Nothing waiting for your confirmation</h2>
          <p className="mt-1.5 text-sm leading-relaxed text-vault-muted">
            Cash that staff record appears here for you to confirm or reject. Add a shop and an invoice first.
          </p>
          <div className="mt-4 flex flex-wrap gap-2">
            <ActionLink primary href="/dashboard/add-records">Add records</ActionLink>
            <ActionLink href="/dashboard/retailers">See retailers</ActionLink>
          </div>
        </section>
      </Page>
    </>
  );

  const owner = me.loggedIn && me.role === "admin";
  const real = payments.filter((p) => !isSimulatedPayment(p.source));
  const simulated = payments.filter((p) => isSimulatedPayment(p.source));
  const onRecord = [...real].sort((a, b) => b.id - a.id).slice(0, PAYMENTS_LIMIT);
  const month = new Date(`${dhakaTodayISO()}T12:00:00+06:00`).toLocaleDateString("en-GB", { month: "long", timeZone: "Asia/Dhaka" });
  const bkashWaiting = bkashAttemptsToRecheck.filter((a) => a.status !== "failed").length;
  const bkashOpen = bkashAttemptsToRecheck.length + openReconciliations.length;

  // One table row per payment, one state each. On a phone the row becomes two
  // columns: who and what on the left, how much and its state on the right.
  const rows = (list: typeof payments) => (
    <table className={`${tableCls} sm:table-fixed`}>
      <caption className="sr-only">Payments: retailer and bill, how it was received, date, amount and state</caption>
      <thead className="hidden sm:table-header-group">
        <tr>
          <th scope="col" className={`${thCls} !pl-4`}>Retailer and bill</th>
          <th scope="col" className={`${thCls} hidden min-[1500px]:table-cell`}>How</th>
          <th scope="col" className={`${thCls} hidden w-32 min-[1500px]:table-cell`}>Date</th>
          <th scope="col" className={`${thCls} w-28 !text-right`}>Amount</th>
          <th scope="col" className={`${thCls} w-32`}>State</th>
          {owner && <th scope="col" className={`${thCls} w-24`}><span className="sr-only">Action</span></th>}
        </tr>
      </thead>
      <tbody>
        {list.map((p) => {
          const fake = isSimulatedPayment(p.source);
          const st = p.reversed ? "Reversed" : paymentState(p, p.invoice_id !== null && (invoiceSettled.get(p.invoice_id) ?? false));
          const bill = p.invoice_id !== null ? invoiceById.get(p.invoice_id) : undefined;
          const shop = shopName.get(bill?.shop_id ?? p.shop_id ?? -1);
          const allocated = Number(p.allocated_amount ?? 0);
          const mayReview = owner && p.source !== "HISTORICAL_ALLOCATION" && (p.reversed ? !fake && p.reviewed_amount == null : p.matched === 1 && p.invoice_id !== null);
          const cell = "max-sm:block max-sm:border-0 max-sm:px-0 max-sm:py-0 sm:align-middle";
          return (
            <tr key={p.id} className="max-sm:grid max-sm:grid-cols-[minmax(0,1fr)_auto] max-sm:gap-x-3 max-sm:border-b max-sm:border-hairline max-sm:px-4 max-sm:py-2.5">
              <td className={`${tdCls} ${cell} max-sm:col-start-1 sm:!pl-4`}>
                <span className="block font-medium [overflow-wrap:anywhere]">{shop ?? "—"}</span>
                <span className="block text-xs text-vault-muted">{bill?.number ?? (allocated > 0 ? "Split across bills" : "Unreferenced cash")}{p.paid_at && <span className="min-[1500px]:hidden"> · {formatDateBD(p.paid_at.slice(0, 10))}</span>}</span>
                <span className="hidden text-xs text-vault-muted [overflow-wrap:anywhere] sm:max-[1499px]:block">{sourceLabel(p.source)}{p.reference ? ` · ${p.reference.replace(/^CASH · /, "")}` : ""}{p.reversed && p.reviewed_amount != null ? ` · owner reviewed, ${formatTaka(p.reviewed_amount)} reapplied` : ""}{allocated > 0 && p.invoice_id === null ? ` · ${formatTaka(allocated)} allocated, ${formatTaka(p.amount - allocated)} not` : ""}{p.assignment_reason ? ` · assigned by ${p.assigned_by}: ${p.assignment_reason}` : ""}</span>
              </td>
              <td className={`${tdCls} ${cell} max-sm:col-start-1 text-xs text-vault-muted sm:max-[1499px]:hidden`}>
                <span className="[overflow-wrap:anywhere]">{sourceLabel(p.source)}{p.reference ? ` · ${p.reference.replace(/^CASH · /, "")}` : ""}</span>
                {p.assignment_reason && <span className="block [overflow-wrap:anywhere]">Assigned by {p.assigned_by}: {p.assignment_reason}</span>}
                {allocated > 0 && p.invoice_id === null && <span className="block">{formatTaka(allocated)} allocated · {formatTaka(p.amount - allocated)} unallocated</span>}
                {p.reversed && p.reviewed_amount != null && <span className="block">Owner reviewed · {formatTaka(p.reviewed_amount)} reapplied</span>}
              </td>
              <td className={`${tdCls} hidden whitespace-nowrap align-middle text-vault-muted min-[1500px]:table-cell`}>{p.paid_at ? <>{formatDateBD(p.paid_at.slice(0, 10))}</> : "—"}</td>
              <td className={`${tdCls} ${cell} ${moneyCls} font-semibold max-sm:col-start-2 max-sm:row-start-1`}>{formatTaka(p.amount)}</td>
              <td className={`${tdCls} ${cell} max-sm:col-start-2 max-sm:row-start-2 max-sm:text-right`}>{fake ? <Chip tone="warn">Simulated</Chip> : <Chip tone={STATE_TONE[st]}>{st}</Chip>}</td>
              {owner && <td className={`${tdCls} ${cell} !py-1 max-sm:col-span-2 max-sm:text-right`}>
                {mayReview && <AllocationReview paymentId={p.id} reversed={Boolean(p.reversed)} about={`${formatTaka(p.amount)}${shop ? ` · ${shop}` : ""}${bill ? ` · ${bill.number}` : ""}`} />}
              </td>}
            </tr>
          );
        })}
      </tbody>
    </table>
  );

  const allocation = (
    <section key="allocation" id="cash-review" aria-label="Cash allocation" className={`${panel} scroll-mt-4 break-words text-sm`}>
      <header className={`flex flex-wrap items-center justify-between gap-2 px-4 py-3 ${unassigned.length > 0 || params?.cash ? "border-b border-hairline" : ""}`}>
        <h2 className="text-[0.95rem] font-semibold">Confirmed cash — which bill is it for? ({unassigned.length})</h2>
        {unassigned.length > 0 ? <Chip tone="warn">Not on a bill yet</Chip> : <span className="text-vault-muted">No confirmed cash waiting for an invoice.</span>}
      </header>
      {unassigned.length > 0 && <>
        <ul className="divide-y divide-hairline">
          {unassigned.slice(offset,offset+10).map(p=><li key={p.id}><a aria-current={selected?.id===p.id ? "true" : undefined}
            className={`flex min-h-14 items-center justify-between gap-3 px-4 py-2 hover:bg-accent-soft/50 ${selected?.id===p.id ? "bg-accent-soft/60" : ""}`}
            href={`?cash=${p.id}&offset=${offset}#cash-review`}>
            <span className="min-w-0"><span className="font-semibold">{shopName.get(p.shop_id!)}</span>
              <span className="block text-xs text-vault-muted">{formatTaka(remainderOf(p))} unallocated{Number(p.allocated_amount ?? 0) > 0 ? ` of ${formatTaka(p.amount)}` : ""} · {formatDateBD(p.paid_at.slice(0,10))} · #{p.id}</span></span>
            <span className="shrink-0 font-semibold text-vault-gold">Review →</span>
          </a></li>)}
        </ul>
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-hairline px-4 py-1.5">
          <Disclosure summary="How allocation works"><p className="pb-2">Check the shop and ledger. Unallocated cash reduces no invoice. Split a receipt across invoices or allocate part of it — the remainder stays here.</p></Disclosure>
          {(offset>0 || offset+10<unassigned.length) && <span className="flex gap-2">
            {offset>0 && <a className={pageLink} href={`?offset=${Math.max(0,offset-10)}#cash-review`}>Previous payments</a>}
            {offset+10<unassigned.length && <a className={pageLink} href={`?offset=${offset+10}#cash-review`}>Next payments</a>}
          </span>}
        </div>
      </>}
      {params?.cash && <div className="grid gap-4 border-t border-hairline px-4 py-4">
        {selected && <>
          <div>
            <h3 className="font-semibold">{shopName.get(selected.shop_id!)} · {formatTaka(remainderOf(selected))} unallocated of {formatTaka(selected.amount)}</h3>
            <p className="text-xs text-vault-muted">#{selected.id}{selected.reference ? ` · ${selected.reference.replace(/^CASH · /, "")}` : ""}</p>
          </div>
          <form action="/dashboard/settlement#cash-review" className="flex flex-wrap items-end gap-2">
            <input className="hidden" type="hidden" name="cash" value={selected.id}/>
            <input className="hidden" type="hidden" name="offset" value={offset}/>
            <label className="min-w-0 flex-1 basis-52 font-medium sm:max-w-xs">Find invoice by number<input name="bill" maxLength={80} defaultValue={term} className={inputCls+" mt-1"}/></label>
            <button className={ghostBtn+" min-h-11"}>Search invoices</button>
            {term && <a className={pageLink} href={`?cash=${selected.id}&offset=${offset}#cash-review`}>Clear invoice search “{term}”</a>}
          </form>
          {eligible.length>30 && <p className="text-xs text-vault-muted">Showing 30 of {eligible.length}. Search by exact number for another invoice.</p>}
        </>}
        <CashAssignment key={String(params.cash)} owner={me.role==="admin"} paymentId={Number(params.cash)}
          amount={selected ? remainderOf(selected) : 0} receiptAmount={selected?.amount ?? 0} searchTerm={term} bills={eligible.slice(0,30).map(i=>({id:i.id,number:i.number,
            version:i.balance_version!,balance:Number(i.collectible),due:String(i.due_date).slice(0,10)}))}/>
      </div>}
    </section>
  );

  // Over PICKER_LIMIT open bills the picker holds only the most overdue, so a
  // search on the server reaches the others.
  const finder = (openTotal > PICKER_LIMIT || pickerQuery) ? (
    <form key="finder" method="get" action="/dashboard/settlement#record" className="grid gap-2 rounded-lg bg-[#f7f9f8] p-3 text-sm">
      <label className="font-medium">Find an open invoice (number or shop)
        <input name="q" defaultValue={pickerQuery} className={inputCls + " mt-1"} />
      </label>
      <span className="flex flex-wrap items-center gap-2">
        <button className={ghostBtn + " min-h-11"} type="submit">Search</button>
        {pickerQuery && <a className={pageLink} href="/dashboard/settlement">Clear search “{pickerQuery}”</a>}
      </span>
      <span className="text-xs text-vault-muted">
        {openTotal > PICKER_LIMIT ? `The list holds the ${PICKER_LIMIT} most overdue of ${openTotal} matching open invoices.` : `${openTotal} matching open invoices.`}
      </span>
    </form>
  ) : null;

  return (
    <>
      <TopBar section="settlement" hideTitle />
      <Page>
      {/* v0.26.0: the four money states this page deals with, as figures
          first — each tile jumps to its block. Pending money is never
          added to confirmed money.
          v0.28.0: then the owner's order of work: check cash, put confirmed
          cash on a bill, look at bKash, and the record of everything last. */}
      <PageHeader title="Payments" sub={bkashText} />
      {pendingCash.length + unassigned.length + bkashWaiting === 0 ? (
        <p className="mb-4 mt-3 text-sm">Received in {month}: <b className="font-mono font-semibold tabular-nums">{formatTaka(monthVerified.amount)}</b> <span className="text-vault-muted">· nothing waiting to be confirmed</span></p>
      ) : <>
      {/* Only figures that ask for something; the month's total always shows. */}
      <div className="mb-5 mt-5 grid grid-cols-2 gap-3 lg:grid-cols-4">
        {pendingCash.length > 0 && <StatTile label="Cash to confirm" value={formatTaka(pendingCash.reduce((t, p) => t + p.amount, 0))} hint={`${pendingCash.length} reported, not counted`} tone="warn" href="#verify" />}
        {unassigned.length > 0 && <StatTile label="Cash not on a bill yet" value={formatTaka(unassigned.reduce((t, p) => t + remainderOf(p), 0))} hint={`${unassigned.length} confirmed — choose the bill`} tone="warn" href="#cash-review" />}
        {bkashWaiting > 0 && <StatTile label="bKash not finished" value={bkashWaiting} hint="Started, not confirmed or counted" tone="warn" href={me.role === "admin" ? "#bkash" : undefined} />}
        <StatTile label={`Received in ${month}`} value={formatTaka(monthVerified.amount)} hint={`${monthVerified.count} payment${monthVerified.count === 1 ? "" : "s"} confirmed`} tone={monthVerified.amount ? "ok" : undefined} />
      </div></>}

      <div className={pendingCash.length + unassigned.length === 0 && !params?.cash ? "grid grid-cols-[minmax(0,1fr)] items-start gap-6 min-[1100px]:grid-cols-[400px_minmax(0,1fr)]" : ""}>
      <SettlementBlocks
        openInvoices={openInvoices}
        isAdmin={me.role === "admin"}
        currentUsername={me.username ?? ""}
        pendingCash={pendingCash}
        trxNotes={await listBkashTrxNotes(distributorId)}
        shops={shops.map((s) => ({ id: s.id, name: s.name }))}
        bkashSandbox={isBkashSandbox}
        sampleData={sample}
        initialInvoiceId={wantInvoice?.id ?? 0}
        initialShopId={wantShopId || (wantInvoice?.shop_id ?? 0)}
        before={params?.cash ? allocation : null}
        after={params?.cash || unassigned.length === 0 ? null : allocation}
        finder={finder}
      />

      <div id="settlement-full" className={`grid min-w-0 gap-5 ${pendingCash.length + unassigned.length === 0 && !params?.cash ? "" : "mt-6"}`}>
        {/* bKash RECONCILIATION (v0.12.0, §16 item 16) — owner
            only. Verified bKash money that could not be applied to
            its invoice waits here: apply it once room has opened,
            or close it with a note saying how the money was handled
            (refunded offline, written off). Staff see nothing here;
            the route enforces the same owner-only rule. */}
        {me.role === "admin" && bkashOpen > 0 && (
          <section id="bkash" aria-labelledby="bkash-h" className={`${panel} scroll-mt-4`}>
            <header className={`flex flex-wrap items-center justify-between gap-2 border-b border-hairline px-4 py-3`}>
              <h2 id="bkash-h" className="text-[0.95rem] font-semibold">bKash reconciliation ({bkashAttemptsToRecheck.length + openReconciliations.length})</h2>
              <Chip tone="warn">Needs a check</Chip>
            </header>
            <div className="px-4 py-3">
              <BkashReconciliationPanel
                attempts={bkashAttemptsToRecheck.map((a) => ({
                  id: a.id,
                  invoiceNumber: a.invoice_number,
                  shopName: shopName.get(invoiceById.get(a.invoice_id)?.shop_id ?? -1) ?? "",
                  outstanding: outstandingOf(a.invoice_id),
                  amount: a.amount,
                  status: a.status,
                  invoiceStatus: a.invoice_status,
                  createdAt: String(a.created_at),
                }))}
                items={openReconciliations.map((r) => ({
                  id: r.id,
                  invoiceNumber: invoiceById.get(r.invoice_id)?.number ?? `#${r.invoice_id}`,
                  shopName: shopName.get(invoiceById.get(r.invoice_id)?.shop_id ?? -1) ?? "",
                  outstanding: outstandingOf(r.invoice_id),
                  amount: r.amount,
                  trxId: r.trx_id,
                  reason: r.reason,
                }))}
              />
            </div>
          </section>
        )}

        {reviews.length>0 && <section className={`${panel} text-sm`} aria-label="Historical payment review">
          <header className="border-b border-hairline px-4 py-3"><h2 className="text-[0.95rem] font-semibold">Historical payment review ({reviews.length})</h2></header>
          <div className="px-4 pb-4">
          <div className="divide-y divide-hairline">
          {reviews.map(r=><details key={r.id} className="py-1"><summary className="min-h-11 cursor-pointer py-2.5 font-medium">{r.number??"Unreferenced"} · {formatTaka(r.snapshot.amount)} · {HISTORY_LABEL[r.decision]??r.decision}</summary>
            <div className="space-y-1 pb-3 text-vault-muted">
            <p>{r.snapshot.source} · originally {r.snapshot.matched?"matched":"unmatched"} · {r.reason}</p>
            <p>Accounting remainder {formatTaka(Number(r.accounting_remainder||0))} · eligible to collect {formatTaka(Number(r.collectible||0))}</p>
            {r.reviewer&&<p>Reviewed by {r.reviewer} · {r.support}</p>}
            {r.historical_stage==="reconciliation"&&<p>Every case on this invoice is decided; the invoice needs an owner reconciliation decision.</p>}
            {r.historical_reconciliation&&<p>Reconciled: {r.historical_reconciliation==="reopen"?"reopened for collection":`kept settled, ${formatTaka(Number(r.written_off||0))} written off`}.</p>}
            </div>
            {me.loggedIn&&me.role==="admin"&&<HistoryReview id={r.id} decided={r.decision!=="pending"}/>}</details>)}
          </div>
          {me.loggedIn&&me.role==="admin"&&[...new Map(reviews.filter(r=>r.historical_stage==="reconciliation"&&r.invoice_id).map(r=>[r.invoice_id,r])).values()].map(r=>
            <HistoryReconcile key={"rec"+r.invoice_id} invoiceId={r.invoice_id} number={r.number} face={Number(r.face)} verified={Number(r.allocated_total||0)} remainder={Math.max(0,Number(r.accounting_remainder||0))}/>)}
          </div></section>}

        {onRecord.length > 0 && (
          <section aria-labelledby="on-record-h" className={panel}>
            <header className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 border-b border-hairline px-4 py-2">
              <h2 id="on-record-h" className="text-[0.95rem] font-semibold">All payments ({real.length})</h2>
              {/* One state per payment (v0.11.16) — recorded, confirmed,
                  matched or settled — with what each one means. */}
              <Disclosure summary="What each state means" className="max-w-3xl">
                <p className="pb-2">Recorded — written down, counts for nothing yet. Confirmed — the owner confirmed the cash. Only assigned cash reduces an invoice.
                Matched — verified and linked to an invoice, it counts. Settled — the payment closed the invoice, nothing more is owed. Reversed — taken back, it no longer counts.</p>
              </Disclosure>
            </header>
            {rows(onRecord.slice(0, PAYMENTS_FIRST))}
            {onRecord.length > PAYMENTS_FIRST && (
              <details className="group">
                <summary className="flex min-h-11 cursor-pointer list-none items-center px-4 text-sm font-semibold text-vault-gold hover:text-vault-goldsoft [&::-webkit-details-marker]:hidden">
                  <span className="group-open:hidden">Show {onRecord.length - PAYMENTS_FIRST} older payments</span><span className="hidden group-open:inline">Hide older payments</span>
                </summary>
                <div className="border-t border-hairline">{rows(onRecord.slice(PAYMENTS_FIRST))}</div>
              </details>
            )}
            {(latestMatched || real.length > PAYMENTS_LIMIT) && (
              <footer className="border-t border-hairline px-4 py-2.5 text-xs text-vault-muted">
                {latestMatched ? ` Latest verified: ${formatTaka(latestMatched.amount)} on ${latestMatchedInvoice ? latestMatchedInvoice.number : "Unreferenced cash"}.` : null}
                {real.length > PAYMENTS_LIMIT && <> Showing the latest {PAYMENTS_LIMIT} of {real.length} payments. <a className="font-semibold text-vault-gold hover:text-vault-goldsoft" href="/api/export/ledger">Export the ledger</a> for every invoice&apos;s verified and pending totals.</>}
              </footer>
            )}
          </section>
        )}

        {/* SIMULATED TEST PAYMENTS (v0.12.0, §16 item 14) — kept
            apart from real money, labelled as what they are. The
            matching on these is real; the money is not. */}
        {simulated.length > 0 && (
          <section aria-labelledby="simulated-h" className={panel}>
            <header className="flex flex-wrap items-center gap-2 border-b border-hairline px-4 py-3">
              <h2 id="simulated-h" className="text-[0.95rem] font-semibold">Simulated test payments</h2>
              <Chip tone="warn">Simulated — no real money</Chip>
              <span className="text-xs text-vault-muted">Never counted in the totals above.</span>
            </header>
            {rows(simulated)}
          </section>
        )}
      </div>
      </div>
      </Page>
    </>
  );
}
