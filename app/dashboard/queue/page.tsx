import { latestReviews } from "@/lib/follow-up";
import { matchesQuery } from "@/lib/search-filter";
import { inputCls, ghostBtn } from "@/lib/ui";
import {
  listShops, listInvoices, listPromises, getPermissions, getPermissionRecords,
  paymentHistoryByShop, latestCallByInvoice, openDisputeReasons,
  invoicePaidTotals, listInstalmentPlans,
} from "@/lib/db";
import { netFace, pendingChecks } from "@/lib/db";
import { formatTaka } from "@/lib/format";
import { isDisposableDemo } from "@/lib/db";
import { consentVerdict, hasCallConsent,consentKind, type ConsentRecord } from "@/lib/consent";
import { dhakaTodayISO } from "@/lib/dates";
import PriorityQueue from "../../PriorityQueue";
import type { ConsentBlockedState } from "../../ConsentUnblock";
import CallPanel from "../../CallPanel";
import LiveCall from "../../LiveCall";
import AutoCallLive from "../../AutoCallLive";
import { physicalDispatchEnabled } from "@/lib/dispatch";
import { prioritise, orderQueue, type QueueSortMode } from "@/lib/rules";
import { isUsableBDPhone, canonicaliseBDPhone } from "@/lib/phones";
import { getPool } from "@/lib/db";
import { cardCls, Kicker, SectionHeading, TopBar } from "../ui";
import { dashboardDistributorId } from "../tenant";
import { policyStatesForInvoices } from "@/lib/intelligence-db";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

// Call Queue (v0.11.11): this page shows only the call queue and the
// Bangla call demo that belongs with it — nothing else.
//
// v0.11.16, review item 8 — demo flow: the page is two distinct
// halves, in this order. (1) PRIORITISATION: the ranked list of who
// to call first, and nothing else. (2) CALLING CONTROLS: how the
// calls go out — the auto-call worker with its settings, the live AI
// demo, phone-call status, and the scripted call. The scripted call
// (CallPanel) is DEMOTED, not removed: it now lives inside a
// collapsed "Sample script" details block. Why demoted, not removed:
// the script is a fixed, canned preview — keeping it as a labelled
// sample lets staff preview the exact wording, and the panel also
// still carries the dispute card until the Disputes page carries
// resolution itself (item 3). The one primary AI demo interaction is
// the real browser AI conversation (LiveCall), expanded and on its
// own. Nothing here is a live phone call.
const QUEUE_LIMIT = 100;

// Why calls are blocked for consent, for the unblock hint wherever a
// call control is disabled. consentVerdict() alone collapses these
// into one "calls blocked" line; the record itself separates them:
// no record = never granted; a withdrawn_at on a retailer channel =
// the retailer withdrew; a withdrawn_at on any other channel = calls
// switched off, with no evidence the retailer withdrew; anything else
// still blocked = a staff-only / incomplete grant. Granted, attested
// and demo shops return null (no hint).
function consentBlockedState(
  rec: ConsentRecord | undefined
): ConsentBlockedState | null {
  if (!rec) return "never-granted";
  const kind = consentKind(rec);
  if (kind === "retailer" || kind === "attested" || kind === "demo") return null;
  if (rec.withdrawn_at)
    return rec.channel.startsWith("retailer") ? "withdrawn" : "switched-off";
  if (rec.calls_allowed !== 1) return "switched-off";
  return "incomplete";
}

export default async function QueuePage({
  searchParams,
}: {
  searchParams?: Promise<{ sort?: string; find?: string; page?: string }>;
}) {
  const params = (await searchParams) ?? {};
  // v0.21.3 (R3): the sort mode is read here so ordering runs over the
  // full candidate set before the 100-row display limit. Sorting only
  // the rendered rows (the old client behaviour) hid every invoice
  // ranked below 100 by priority from "Biggest first" and "Due first".
  const sortMode: QueueSortMode =
    params.sort === "amount" || params.sort === "due" ? params.sort : "rule";
  const dispatchEnabled = physicalDispatchEnabled();
  // v0.11.16, tenant isolation (review P0): this distributor's rows
  // only, permissions included (scoped query, v0.23.12 scalability).
  const distributorId = await dashboardDistributorId();
  const shops = await listShops(distributorId);
  const invoices = await listInvoices(distributorId);
  const promises = await listPromises(distributorId);
  const plans = await listInstalmentPlans(distributorId);
  const checks = await pendingChecks(distributorId);

  // Default-deny (v0.11.0, Phase 2 item 2d): a shop with no permission
  // record is NOT callable, so the fallback here is false, not true.
  const permissions = await getPermissions(distributorId);
  // v0.15.1, Batch 4, audit J-P1-07 (honest labelling): the full
  // permission records, so every row and every call control can say
  // HOW the permission was granted — staff-attested or retailer
  // consent — in the same words everywhere. v0.19.0, item A1 (strict
  // consent): the gate no longer accepts a staff toggle — only a
  // recorded retailer grant (or the recorded demo grant) authorises
  // a call — so the queue row's call button follows the same rule
  // (hasCallConsent), or a staff-toggle shop would show an enabled
  // button while the call itself is refused with 403. The browser
  // demo pickers below keep the old boolean on purpose: they are a
  // demo, not a phone call, and the server still refuses them with
  // 403 when no recorded grant exists.
  const demo=await isDisposableDemo();
  const permissionRecords = await getPermissionRecords(distributorId);
  // v0.12.0, §16 item 5: "today" is the Dhaka date.
  const todayISO = dhakaTodayISO();
  // v0.21.2 (final audit B19): every per-row lookup below comes from a map
  // built by ONE query or ONE pass. Before, a 10,000-invoice ledger ran
  // ~20,000 queries and rendered 13.6 MB of HTML in ~4.7 s.
  const [historyByShop, latestCalls, disputeReasons, paidTotals] = await Promise.all([
    paymentHistoryByShop(distributorId),
    latestCallByInvoice(distributorId),
    openDisputeReasons(distributorId),
    invoicePaidTotals(distributorId),
  ]);
  const shopById = new Map(shops.map((s) => [s.id, s]));
  const promiseStatsByShop = new Map<number, { kept: number; total: number }>();
  for (const p of promises) {
    if (p.shop_id === undefined || p.shop_id === null) continue;
    const st = promiseStatsByShop.get(p.shop_id) ?? { kept: 0, total: 0 };
    st.total++;
    if (p.status === "KEPT") st.kept++;
    promiseStatsByShop.set(p.shop_id, st);
  }
  const shopPromiseStats = (shopId: number) => promiseStatsByShop.get(shopId) ?? { kept: 0, total: 0 };
  const plansByInvoice = new Map<number, typeof plans>();
  for (const p of plans) {
    const arr = plansByInvoice.get(p.invoice_id) ?? [];
    arr.push(p);
    plansByInvoice.set(p.invoice_id, arr);
  }
  const queueInput = await Promise.all(invoices
    .filter((i) => i.status !== "SETTLED")
    .map(async (i) => {
      const st = shopPromiseStats(i.shop_id);
      const hist = historyByShop.get(i.shop_id) ?? { paidOnTime: 0, totalPaid: 0 };
      return {
        amount: i.accounting_remainder ?? i.amount, dueDateISO: i.due_date,
        keptPromises: st.kept, totalPromises: st.total, disputeOpen: i.status !== "OPEN",
        paidOnTime: hist.paidOnTime, totalPaid: hist.totalPaid,
        inv: i,
      };
    }));
  // Render one QUEUE_LIMIT page at a time. The queue is a work list,
  // not a ledger (the Ledger has search and paging). Ordering for the
  // chosen sort mode runs over the full candidate set first (R3).
  const prioritised = prioritise(queueInput, todayISO);
  const find = String(params.find ?? "").trim().slice(0,80);
  const ordered = orderQueue(queueInput, prioritised, sortMode).filter(r=>{
    const i=queueInput[r.index].inv;
    return matchesQuery((shopById.get(i.shop_id)?.name ?? "")+" "+i.number,find);
  });
  const queueTotal = ordered.length;
  const pages=Math.max(1,Math.ceil(queueTotal/QUEUE_LIMIT));
  const page=Math.min(pages,Math.max(1,Math.trunc(Number(params.page)||1)));
  const offset=(page-1)*QUEUE_LIMIT;
  const windowRows=offset ? ordered.slice(offset,offset+QUEUE_LIMIT) : ordered.slice(0, QUEUE_LIMIT);
  const pageLink=(n:number)=>"?"+new URLSearchParams({sort:sortMode,find,page:String(n)});
  const reports=await latestReviews(distributorId,windowRows.map(r=>queueInput[r.index].inv.id));
  // v0.24.0 — Call Companion context for the visible window only.
  const windowIds=windowRows.map(r=>queueInput[r.index].inv.id);
  const windowShops=[...new Set(windowRows.map(r=>queueInput[r.index].inv.shop_id))];
  const [prefRows,propRows,decRows]=await Promise.all([
    getPool().query("SELECT id, preferred_contact FROM shops WHERE id=ANY($1::int[]) AND distributor_id=$2",[windowShops,distributorId]),
    getPool().query(`SELECT DISTINCT ON(invoice_id) invoice_id, amount, promised_date::text AS d, retailer_said_yes FROM commitment_proposals
      WHERE invoice_id=ANY($1::int[]) AND distributor_id=$2 AND status='awaiting_retailer' AND created_at > now() - interval '14 days' ORDER BY invoice_id, id DESC`,[windowIds,distributorId]),
    getPool().query(`SELECT DISTINCT ON(d.invoice_id) d.invoice_id, coalesce(x.outcome,'resolved') AS outcome, x.decided_at::date::text AS day
      FROM disputes d JOIN dispute_decisions x ON x.dispute_id=d.id JOIN invoices i ON i.id=d.invoice_id
      WHERE d.invoice_id=ANY($1::int[]) AND i.distributor_id=$2 ORDER BY d.invoice_id, d.id DESC`,[windowIds,distributorId]),
  ]);
  const contactPrefs=new Map<number,string>(prefRows.rows.filter(r=>r.preferred_contact).map(r=>[Number(r.id),String(r.preferred_contact)]));
  const openProposals=new Map(propRows.rows.map(r=>[Number(r.invoice_id),{amount:Number(r.amount),date:String(r.d),retailerSaidYes:Boolean(r.retailer_said_yes)}]));
  const lastDecisions=new Map(decRows.rows.map(r=>[Number(r.invoice_id),`${String(r.outcome).replace("_"," ")} on ${r.day}`]));
  const latestPromise=new Map(promises.map(p=>[p.invoice_id,p] as const).reverse());
  const policyByInvoice = await policyStatesForInvoices(
    distributorId,
    windowRows.map((r) => ({ invoiceId: queueInput[r.index].inv.id, shopId: queueInput[r.index].inv.shop_id }))
  ).catch(() => new Map());
  const queueRows = await Promise.all(windowRows.map(async (r) => {
    const q = queueInput[r.index];
    const latest = latestCalls.get(q.inv.id);
    const promise=latestPromise.get(q.inv.id);
    const review=reports.get(q.inv.id);
    const pending=Boolean(Number(q.inv.pending_declarations)||Number(q.inv.pending_adjustments));
    const permission=hasCallConsent(permissionRecords.get(q.inv.shop_id));
    const policy=policyByInvoice.get(q.inv.id);
    const block=q.disputeOpen ? "Invoice on hold" : pending ? "Pending financial review" :
      !permission ? "No active call consent" : !isUsableBDPhone(shopById.get(q.inv.shop_id)?.phone??"") ? "Check phone number" :
      review?.date && review.date>todayISO ? "Review scheduled for "+review.date : !policy ? "Policy unavailable" : "";
    // Instalment plan (v0.14.0, Batch 3, audit J-P1-02): the next
    // instalment still to arrange for this invoice, if the retailer
    // picked a plan — shown as a plan, never as a locked promise.
    const planRows = plansByInvoice.get(q.inv.id) ?? [];
    const nextInst = planRows
      .filter((p) => p.status === "TO_ARRANGE")
      .sort((a, b) => a.due_date.localeCompare(b.due_date) || a.plan_index - b.plan_index)[0];
    return {
      shopName: shopById.get(q.inv.shop_id)?.name ?? "",
      number: q.inv.number, amount: q.amount, dueDate: q.inv.due_date,
      score: r.score, reason: q.disputeOpen ? "Collection paused · " + q.inv.status.toLowerCase().replaceAll("_", " ") : r.reason, disputed: q.disputeOpen,
      invoiceId: q.inv.id, shopId:q.inv.shop_id, demoReview:demo && consentKind(permissionRecords.get(q.inv.shop_id))==="demo" && !!policy?.allowed, version:q.inv.balance_version, today:todayISO, pending, review,
      daysLate:Math.max(0,(Date.parse(todayISO)-Date.parse(q.inv.due_date))/86400000),
      lastPromise:promise ? formatTaka(promise.amount)+" · "+promise.promised_date+" · "+promise.status : undefined,
      // v0.19.0, item B5 extra: the "Call by phone" button greys out
      // on the recorded-grant rule (hasCallConsent), not the old
      // boolean permission — a staff-toggle shop shows the button
      // disabled, matching the 403 the call itself would get.
      permission: hasCallConsent(permissionRecords.get(q.inv.shop_id)),
      // v0.15.1, Batch 4, audit J-P1-07: how the permission was
      // granted, in plain words on the row.
      consentLabel: consentVerdict(permissionRecords.get(q.inv.shop_id)),
      consentBlockedState: consentBlockedState(permissionRecords.get(q.inv.shop_id)),
      consentWithdrawnAt: permissionRecords.get(q.inv.shop_id)?.withdrawn_at ?? null,
      latestCall: latest
        ? { status: latest.status, outcome: latest.outcome, createdAt: latest.created_at }
        : null,
      nextInstalment: nextInst
        ? {
            amount: nextInst.amount,
            dueDate: nextInst.due_date,
            index: nextInst.plan_index,
            total: planRows.length,
          }
        : null,
      // v0.14.0, Batch 3, audit J-P1-14: flag the row when the shop
      // has no usable phone — the failure used to surface only at
      // call time, mid-queue.
      noUsablePhone: !isUsableBDPhone(shopById.get(q.inv.shop_id)?.phone ?? ""),
      phone: isUsableBDPhone(shopById.get(q.inv.shop_id)?.phone ?? "") && !permissionRecords.get(q.inv.shop_id)?.withdrawn_at
        ? canonicaliseBDPhone(shopById.get(q.inv.shop_id)!.phone) : null,
      preferredContact: contactPrefs.get(q.inv.shop_id) ?? null,
      openProposal: openProposals.get(q.inv.id) ?? null,
      disputeDecision: lastDecisions.get(q.inv.id) ?? null,
      policy: block ? {allowed:false,reason:block,reconsider:"check before contact",humanReview:true} : policy,
    };
  }));

  const byShop = new Map<number, typeof invoices>();
  for (const inv of invoices) {
    const arr = byShop.get(inv.shop_id) ?? [];
    arr.push(inv);
    byShop.set(inv.shop_id, arr);
  }
  const callShops = (await Promise.all(shops
    .map(async (shop) => {
      const invs = byShop.get(shop.id) ?? [];
      const primary = invs.find((i) => i.status === "DISPUTED") ?? invs.find((i) => i.status === "OPEN");
      if (!primary) return null;
      return {
        shopId: shop.id, shopName: shop.name, invoiceId: primary.id,
        number: primary.number, amount: primary.amount,
        // v0.12.0, §16 item 6: what is still owed — the call UIs
        // negotiate from this, never the original invoice amount.
        remaining: Math.max(0, netFace(primary) - (paidTotals.get(primary.id) ?? 0)),
        disputed: primary.status === "DISPUTED",
        disputeReason: primary.status === "DISPUTED" ? disputeReasons.get(primary.id) ?? null : null,
        permission: hasCallConsent(permissionRecords.get(shop.id)) || (demo && consentKind(permissionRecords.get(shop.id))==="demo"),
        // v0.15.1, Batch 4, audit J-P1-07: how the permission was
        // granted — shown where the call is placed (LiveCall, the
        // sample script) as well as on the queue row.
        consentLabel: consentVerdict(permissionRecords.get(shop.id)),
        consentBlockedState: consentBlockedState(permissionRecords.get(shop.id)),
        consentWithdrawnAt: permissionRecords.get(shop.id)?.withdrawn_at ?? null,
        phone: permissionRecords.get(shop.id)?.withdrawn_at ? "" : shop.phone,
      };
    })))
    .filter((x) => x !== null)
    // Default the demo to a shop that can actually be called
    // (v0.11.11, review item 12): the list was in shop order, so
    // Rahela Store INV-219 — the one invoice with a dispute open —
    // came first and the demo opened blocked. Callable shops first.
    .sort((a, b) => Number(!b.disputed && b.permission) - Number(!a.disputed && a.permission));

  return (
    <>
      <TopBar section="call queue" />

      <div className="px-5 pb-24 pt-6 min-[901px]:px-7 min-[901px]:pt-[26px]">
        {/* 1 · PRIORITISATION — who to call first, and nothing else.
            The order is the decision; how the calls go out lives in
            the Calling controls section below. */}
        {/* v0.22.0 — waiting for a person's check: never counted as
            collected, and never a reason to call the shop again. */}
        {(checks.cashN > 0 || checks.notesN > 0 || checks.visitsN > 0) && (
          <section aria-label="Waiting for a check" className={cardCls + " mb-6"}>
            <Kicker>Waiting for your check · not counted as collected</Kicker>
            <ul className="mt-2 flex flex-wrap gap-x-6 gap-y-1 text-sm">
              {checks.cashN > 0 && <li><a className="font-semibold text-vault-gold hover:text-vault-goldsoft" href="/dashboard/settlement">{checks.cashN} invoices with cash reported · {formatTaka(checks.cashSum)}</a></li>}
              {checks.notesN > 0 && <li><a className="font-semibold text-vault-gold hover:text-vault-goldsoft" href="/dashboard/adjustments">{checks.notesN} credit notes · {formatTaka(checks.notesSum)}</a></li>}
              {checks.visitsN > 0 && <li><a className="font-semibold text-vault-gold hover:text-vault-goldsoft" href="/dashboard/routes">{checks.visitsN} field visits to review</a></li>}
            </ul>
          </section>
        )}
        <section aria-label="Prioritisation" className={cardCls}>
          <Kicker>Collection review</Kicker>
          <h2 className="mt-2 font-vault text-lg font-semibold">In this order · {queueTotal} {queueTotal === 1 ? "case" : "cases"}</h2>
          <p className="my-2 text-sm">Check holds and permission first. Open the call companion on a case to record what happened.</p>
          <form className="flex flex-wrap items-end gap-2">
            <input type="hidden" className="hidden" name="sort" value={sortMode}/>
            <label className="min-w-0 flex-1 text-sm">Search all cases
              <input className={inputCls} name="find" defaultValue={find} maxLength={80} placeholder="Shop or invoice"/>
            </label>
            <button className={ghostBtn}>Search</button>
            {find && <a className={ghostBtn} href="/dashboard/queue">Reset</a>}
          </form>
          <div className="mt-4">
            {!queueTotal && find ? <p role="status">No matching cases. Check spelling or reset the search.</p> :
              <PriorityQueue key={pageLink(page)} rows={queueRows} dispatchEnabled={dispatchEnabled} sortMode={sortMode} offset={offset}/>}
            {pages>1 && <nav aria-label="Case pages" className="mt-4 flex flex-wrap items-center gap-3">
              {page>1 && <a className={ghostBtn} href={pageLink(page-1)}>Previous</a>}
              Page {page} of {pages}
              {page<pages && <a className={ghostBtn} href={pageLink(page+1)}>Next</a>}
            </nav>}
          </div>
        </section>

        {/* 2 · CALLING CONTROLS — how the calls go out. Three parts,
            in order: the auto-call worker (with its settings), the
            live AI demo (the one primary demo interaction), and
            phone-call status. The scripted call is demoted to a
            collapsed sample at the bottom of this section. */}
        <section aria-label="Calling controls" className="mt-12">
          <Kicker>Calling controls</Kicker>
          <SectionHeading>
            How follow-up happens.
          </SectionHeading>
          <p className="mt-3 max-w-3xl text-sm leading-relaxed text-vault-muted">
            The order above is who to follow up first. Send the retailer their
            one-time link from the Overview, or run the Bangla negotiation in
            your browser below with the retailer present.
          </p>
          {!dispatchEnabled && (
            <p role="note" className="mt-4 max-w-3xl rounded-xl border border-hairline px-4 py-3 text-sm leading-relaxed text-vault-ink/80">
              <b>Automated phone calls are off on this release.</b> No phone call is placed by DueMate,
              and no call button is shown. Turning phone dispatch on needs the platform operator,
              a verified calling provider and each retailer&apos;s recorded permission.
            </p>
          )}

          {/* 2a · AUTO-CALL WORKER + SETTINGS (v0.11.14). v0.21.2: shown
              only when physical dispatch is enabled (final audit B7). */}
          {dispatchEnabled && <section id="calling-server" aria-label="Auto-call worker" className="mt-8 scroll-mt-4">
            <Kicker>Physical calling</Kicker>
            <SectionHeading>
              Call attempts and schedule.
            </SectionHeading>
            <div className="mt-6">
              <AutoCallLive />
            </div>
            <p className="mt-6 max-w-3xl text-xs leading-relaxed text-vault-muted/70">
              Physical dispatch requires owner activation and retailer permission. The local rehearsal uses the browser. Completed attempts appear here with their recorded outcome.
            </p>
          </section>}

          {/* 2b · AI DEMO — the one primary demo interaction: the real
              browser AI conversation (LiveCall), expanded and on its
              own. The scripted call is NOT beside it any more. */}
          <section aria-label="AI demo" className="mt-12 scroll-mt-4">
            <Kicker>Bangla AI call — demo</Kicker>
            <SectionHeading>
              Try the Bangla call{" "}in your browser.
            </SectionHeading>
            <div className="mt-6 max-w-3xl">
              <LiveCall shops={callShops} />
            </div>
            <p className="mt-6 max-w-3xl text-xs leading-relaxed text-vault-muted/70">
              Demo — browser only, not a phone call. Read each step to the retailer or let
              them type. Amounts, dates, refusals and disputes are decided by fixed
              rules, not by the AI; nothing is recorded until the retailer confirms
              the read-back.
            </p>
          </section>

          {/* 2c · PHONE-CALL STATUS — where a call's real outcome
              lives. Nothing here dials: it points at the two places
              status is already shown. */}
          {dispatchEnabled && <section aria-label="Phone-call status" className="mt-12">
            <Kicker>Phone-call status</Kicker>
            <h3 className="mt-2 font-vault text-[1.05rem] font-semibold">Every call leaves a real outcome.</h3>
            <p className="mt-3 text-sm leading-relaxed text-vault-muted">
              Each row in the prioritisation list above shows the last real
              call for that invoice — its outcome, or the button to place
              one. The auto-call worker above shows the same for the calls
              it placed, with the live status of each attempt.
            </p>
          </section>}

          {/* 2d · SAMPLE SCRIPT — demoted (v0.11.16, review item 8).
              A fixed, scripted preview of the call wording — not a
              live call and not the demo. Collapsed on purpose: the
              real demo is the AI conversation above. The panel also
              still carries the dispute card (reason, WhatsApp, what
              we agreed, resolve) until the Disputes page carries
              resolution itself. */}
          <details id="call" className="mt-12 scroll-mt-4 rounded-2xl border border-hairline bg-vault-panel p-5 sm:p-6">
            <summary className="cursor-pointer text-sm font-semibold text-vault-ink">
              Sample script — training material only
            </summary>
            <p className="mt-3 text-sm leading-relaxed text-vault-muted">
              Training material only — a fixed script preview of the call wording. The real demo is
              the AI conversation above. Nothing here locks a promise or dials a phone.
            </p>
            <div className="mt-6">
              <CallPanel shops={callShops} />
            </div>
          </details>
        </section>
      </div>
    </>
  );
}
