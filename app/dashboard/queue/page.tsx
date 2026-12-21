import { latestReviews, outcomeLabel } from "@/lib/follow-up";
import { matchesQuery } from "@/lib/search-filter";
import { inputCls, ghostBtn } from "@/lib/ui";
import { listShops, listInvoices, listPromises, getPermissionRecords, paymentHistoryByShop, getPool, isDisposableDemo, pendingChecks } from "@/lib/db";
import { formatTaka } from "@/lib/format";
import { consentKind } from "@/lib/consent";
import { dhakaTodayISO, formatDateBD } from "@/lib/dates";
import { prioritise } from "@/lib/rules";
import { orderWorklist, GROUP_LABEL, ORDER_RULE, type WorkGroup } from "@/lib/worklist";
import { contactStatusForShops } from "@/lib/contact-status";
import { Chip, Notice, PageHeader, StatTile, primaryBtn, secondaryBtn, type Tone } from "../kit";
import { policyStatesForInvoices } from "@/lib/intelligence-db";
import { TopBar } from "../ui";
import { dashboardDistributorId } from "../tenant";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

// v0.25.0 — Who to contact. One ordered list, one row per unpaid bill:
// who, how much, why it is here (the priority rule in plain words, see
// lib/rules.ts prioritise), one status, the last outcome, and one action
// that opens the follow-up page for that bill. Disputed and held bills
// sit at the bottom: they are listed so nobody forgets them, never chased.
//
// Removed from this page in v0.25.0 (see docs/USER-GUIDE.md):
//   the browser AI conversation and the sample script → Follow-up · Practice (demo)
//   per-row consent paragraphs → one status, details on the follow-up page
//   three sort modes → one explained order (old ?sort links still load)
const PAGE_SIZE = 50;

type Status = { text: string; tone: Tone; group: WorkGroup };

export default async function QueuePage({ searchParams }: { searchParams?: Promise<{ find?: string; page?: string; due?: string }> }) {
  const params = (await searchParams) ?? {};
  const distributorId = await dashboardDistributorId();
  const todayISO = dhakaTodayISO();
  const [shops, invoices, promises, perms, history, demo, checks] = await Promise.all([
    listShops(distributorId), listInvoices(distributorId), listPromises(distributorId), getPermissionRecords(distributorId),
    paymentHistoryByShop(distributorId), isDisposableDemo(), pendingChecks(distributorId),
  ]);
  const shopById = new Map(shops.map((s) => [s.id, s]));
  const stats = new Map<number, { kept: number; total: number }>();
  const invById = new Map(invoices.map((i) => [i.id, i]));
  for (const p of promises) {
    const inv = invById.get(p.invoice_id);
    if (!inv) continue;
    const st = stats.get(inv.shop_id) ?? { kept: 0, total: 0 };
    st.total++; if (p.status === "KEPT") st.kept++;
    stats.set(inv.shop_id, st);
  }
  const input = invoices.filter((i) => i.status !== "SETTLED" && Number(i.accounting_remainder ?? i.amount) > 0).map((i) => {
    const st = stats.get(i.shop_id) ?? { kept: 0, total: 0 };
    const h = history.get(i.shop_id) ?? { paidOnTime: 0, totalPaid: 0 };
    return { amount: Number(i.accounting_remainder ?? i.amount), dueDateISO: i.due_date, keptPromises: st.kept, totalPromises: st.total,
      disputeOpen: i.status === "DISPUTED", held: i.status !== "OPEN" || i.human_help === true,
      paidOnTime: h.paidOnTime, totalPaid: h.totalPaid, inv: i };
  });
  const find = String(params.find ?? "").trim().slice(0, 80);
  // prioritise() still writes each row's "why" (overdue by N days, kept
  // K of N commitments …); the ORDER comes from lib/worklist.ts, whose
  // rule is the sentence shown on this page.
  const reasons = new Map(prioritise(input, todayISO).map((r) => [input[r.index].inv.id, r.reason]));
  const allIds = input.map((x) => x.inv.id);
  const [reviews, proposalRows, bkashRows, contactMap, policy] = await Promise.all([
    latestReviews(distributorId, allIds),
    getPool().query("SELECT invoice_id FROM commitment_proposals WHERE invoice_id=ANY($1::int[]) AND distributor_id=$2 AND status='awaiting_retailer' AND promised_date >= $3::date AND created_at >= now() - interval '14 days'",
      [allIds, distributorId, todayISO]),
    getPool().query("SELECT DISTINCT invoice_id FROM payment_attempts WHERE invoice_id=ANY($1::int[]) AND ((status IN ('executed','pending_verification') AND created_at > now() - interval '2 hours') OR (status='created' AND reserved_until > now()))", [allIds]),
    contactStatusForShops(distributorId, [...new Set(input.map((x) => x.inv.shop_id))]),
    policyStatesForInvoices(distributorId, input.map((x) => ({ invoiceId: x.inv.id, shopId: x.inv.shop_id }))).catch(() => new Map()),
  ]);
  const proposals = new Set(proposalRows.rows.map((r) => Number(r.invoice_id)));
  const bkashPending = new Set(bkashRows.rows.map((r) => Number(r.invoice_id)));
  const locked = new Map(promises.filter((p) => p.status === "LOCKED" && p.promised_date >= todayISO).map((p) => [p.invoice_id, p]));

  const statusOf = (i: (typeof invoices)[number]): Status => {
    const c = contactMap.get(i.shop_id);
    if (i.status === "DISPUTED") return { text: "Disputed — do not ask", tone: "stop", group: "blocked" };
    if (i.human_help) return { text: "With a person — do not ask", tone: "stop", group: "blocked" };
    if (i.status !== "OPEN") return { text: "On hold — do not ask", tone: "stop", group: "blocked" };
    if (c?.optedOut) return { text: "Asked not to be contacted", tone: "stop", group: "blocked" };
    if (Number(i.pending_declarations) > 0 || Number(i.pending_adjustments) > 0) return { text: "Verify payment first", tone: "warn", group: "waiting" };
    if (bkashPending.has(i.id)) return { text: "bKash payment in progress", tone: "info", group: "waiting" };
    const lp = locked.get(i.id);
    if (lp) return { text: `Committed for ${formatDateBD(lp.promised_date)}`, tone: "info", group: "waiting" };
    if (proposals.has(i.id)) return { text: "Waiting for retailer's answer", tone: "info", group: "waiting" };
    const rv = reviews.get(i.id);
    if (rv?.date && rv.date > todayISO) return { text: `Follow up on ${formatDateBD(rv.date)}`, tone: "info", group: "waiting" };
    const pol = policy.get(i.id);
    if (pol && !pol.allowed && /frequency|cooldown/i.test(pol.reason)) return { text: `Contact limit reached — try ${pol.reconsider.replace(/\.+$/, "")}`, tone: "muted", group: "waiting" };
    const rec = perms.get(i.shop_id);
    const kind = consentKind(rec);
    const permOk = kind === "retailer" || kind === "attested" || (kind === "demo" && demo);
    if (c?.phoneState === "invalid") return { text: "Invalid phone — fix it, or visit", tone: "warn", group: "now" };
    if (c?.phoneState === "missing") return { text: "No phone — visit", tone: "warn", group: "now" };
    if (!permOk) return { text: "No call permission — visit", tone: "warn", group: "now" };
    return { text: "Ready to call", tone: "ok", group: "now" };
  };

  const rows = input.map((x) => {
    const st = statusOf(x.inv);
    return { id: x.inv.id, x, st, group: st.group, dueDateISO: x.dueDateISO, remaining: x.amount,
      keptAll: x.totalPromises > 0 && x.keptPromises === x.totalPromises, shopName: shopById.get(x.inv.shop_id)?.name ?? "", number: x.inv.number };
  });
  // Rank over the FULL ordered list, before any search or filter, so a
  // bill keeps the same number whatever is typed in the search box.
  const orderedAll = orderWorklist(rows).map((r, k) => ({ ...r, rank: k + 1 }));
  const dueOnly = params.due === "1";
  const ordered = orderedAll.filter((r) => {
    const i = r.x.inv;
    if (!matchesQuery(`${shopById.get(i.shop_id)?.name ?? ""} ${i.number}`, find)) return false;
    if (dueOnly) { const rv = reviews.get(i.id); return !!rv?.date && rv.date <= todayISO && i.status === "OPEN"; }
    return true;
  });
  const total = ordered.length;
  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const page = Math.min(pages, Math.max(1, Math.trunc(Number(params.page) || 1)));
  const windowRows = ordered.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);
  const link = (o: Record<string, string>) => "?" + new URLSearchParams({ ...(find ? { find } : {}), ...(dueOnly ? { due: "1" } : {}), ...o });
  const n = (g: WorkGroup) => orderedAll.filter((r) => r.group === g).length;
  const nowRows = orderedAll.filter((r) => r.group === "now");
  const sum = (list: typeof orderedAll) => list.reduce((t, r) => t + r.remaining, 0);
  const anyContact = [...contactMap.values()][0];
  const outsideHours = anyContact && !anyContact.insideHours ? anyContact.blocks.find((b) => b.key === "outside_hours")?.detail : null;

  return (
    <>
      <TopBar section="follow-up" hideTitle />
      <div className="px-5 pb-24 pt-5 min-[901px]:px-7">
        <PageHeader title="Who to contact" sub={ORDER_RULE} />
        <div className="mt-4 grid grid-cols-2 gap-3 lg:grid-cols-4">
          <StatTile label="Follow up now" value={n("now")} hint={formatTaka(sum(nowRows))} tone={n("now") ? "warn" : undefined} icon="phone" />
          <StatTile label="Waiting" value={n("waiting")} hint="Nothing to ask yet" icon="clock" />
          <StatTile label="Do not ask" value={n("blocked")} hint="Disputed, held or opted out" tone={n("blocked") ? "stop" : undefined} icon="pause" />
          <StatTile label="Cash to verify first" value={checks.cashN} hint={checks.cashN ? formatTaka(checks.cashSum) : "None"} href={checks.cashN ? "/dashboard/settlement#verify" : undefined} tone={checks.cashN ? "warn" : undefined} icon="wallet" />
        </div>
        <div className="mt-3 grid gap-2">
          {outsideHours && <Notice tone="info">{outsideHours} Calls, visits and bill links are paused; you can still record a conversation the retailer starts.</Notice>}
          {(checks.cashN > 0 || checks.notesN > 0) && (
            <Notice tone="warn" action={<a className="text-sm font-semibold" href={checks.cashN > 0 ? "/dashboard/settlement#verify" : "/dashboard/adjustments"}>Check money →</a>}>
              {checks.cashN > 0 && <>{checks.cashN} bill{checks.cashN === 1 ? " has" : "s have"} reported cash ({formatTaka(checks.cashSum)}) to verify</>}
              {checks.cashN > 0 && checks.notesN > 0 && " · "}
              {checks.notesN > 0 && <>{checks.notesN} credit note{checks.notesN === 1 ? "" : "s"} to approve</>}. Those bills wait until then.
            </Notice>
          )}
        </div>

        <form className="mt-4 flex min-w-0 flex-wrap items-end gap-2" role="search">
          <label className="grid min-w-[14rem] flex-1 gap-1 text-sm"><span className="sr-only">Find a retailer or bill</span>
            <input className={inputCls} name="find" defaultValue={find} maxLength={80} placeholder="Shop name or invoice number" aria-label="Find a retailer or bill" /></label>
          {dueOnly && <input type="hidden" className="hidden" name="due" value="1" />}
          <button className={ghostBtn + " min-h-11"}>Search</button>
          {(find || dueOnly) && <a className={ghostBtn + " inline-flex min-h-11 items-center"} href="/dashboard/queue">Show all</a>}
        </form>
        {dueOnly && (
          <p className="mt-3 text-sm">
            <span className="inline-flex items-center gap-2 rounded-full border border-hairline bg-surface px-3 py-1">
              Filter: callbacks due today or earlier
              <a className="font-semibold text-vault-gold" href={find ? "/dashboard/queue?find=" + encodeURIComponent(find) : "/dashboard/queue"} aria-label="Clear the due-date filter">✕ Clear</a>
            </span>
          </p>
        )}
        {total === 0 ? (
          <div className="mt-4 rounded-xl border border-hairline bg-surface px-5 py-8 text-center text-sm">
            {find || dueOnly ? <p>Nothing matches. <a className="font-semibold text-vault-gold" href="/dashboard/queue">Show all</a></p>
              : <><p className="font-semibold">Nothing to follow up.</p><p className="mt-1 text-vault-muted">Unpaid bills appear here in order.</p>
                <a href="/dashboard/add-records" className={`mt-3 ${primaryBtn}`}>Add retailers or invoices</a></>}
          </div>
        ) : (
          <div className="mt-3 overflow-hidden rounded-xl border border-hairline bg-surface shadow-card">
            {/* v0.27.0: column headings for the rows below (wide screens only). */}
            <div aria-hidden="true" className="hidden grid-cols-[2.25rem_minmax(0,1fr)_8rem_9.5rem] gap-x-4 border-b border-hairline px-3 py-2 text-xs font-semibold text-vault-muted sm:grid">
              <span className="text-right">#</span><span>Retailer · bill · status · reason</span><span className="text-right">Amount</span><span className="text-right">Action</span>
            </div>
            {windowRows.map((r, idx) => {
              const i = r.x.inv;
              const shop = shopById.get(i.shop_id);
              const rv = reviews.get(i.id);
              const c = contactMap.get(i.shop_id);
              const header = idx === 0 || windowRows[idx - 1].group !== r.group;
              const reachBlocked = r.group === "blocked" ? null : c && !c.insideHours ? "Outside contact hours" : null;
              return (
                <div key={i.id}>
                  {header && (
                    <h2 className="flex items-center justify-between border-b border-hairline bg-[#f7f9f8] px-4 py-2 text-xs font-semibold text-vault-ink">
                      <span>{GROUP_LABEL[r.group]}</span><span className="font-mono">{n(r.group)}</span>
                    </h2>
                  )}
                  <div className={`grid grid-cols-[2.25rem_minmax(0,1fr)] gap-x-2 border-b border-hairline px-3 py-3 last:border-b-0 sm:grid-cols-[2.25rem_minmax(0,1fr)_8rem_9.5rem] sm:items-center sm:gap-x-4 ${r.group === "blocked" ? "bg-[rgba(0,0,0,0.015)]" : ""}`}>
                    <span className="pt-0.5 text-right font-mono text-sm text-vault-muted" title="Position in the whole list">{r.rank}</span>
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                        <a href={`/dashboard/shops/${i.shop_id}`} className="font-semibold text-vault-ink hover:text-vault-goldsoft">{shop?.name}</a>
                        <span className="font-mono text-xs text-vault-muted">{i.number}</span>
                        <Chip tone={r.st.tone}>{r.st.text}</Chip>
                      </div>
                      <p className="mt-0.5 text-xs text-vault-muted">{reasons.get(i.id)}{rv ? ` · last: ${outcomeLabel(rv.result)} (${formatDateBD(rv.recorded)})` : ""}</p>
                      {(() => {
                        // The policy verdict, when it says something the status chip does not
                        // (contact hours are shown once, above the list, not on every row).
                        const pol = policy.get(i.id);
                        if (!pol || pol.allowed || r.group === "blocked" || /contact hours/i.test(pol.reason)) return null;
                        return <p className="text-xs text-[#7a5500]">Follow-up blocked — {pol.reason.replace(/\.+$/, "")}. Try again: {pol.reconsider.replace(/\.+$/, "")}.{pol.humanReview ? " Human review required." : ""}</p>;
                      })()}
                    </div>
                    <span className="col-start-2 mt-1 font-mono text-sm font-semibold tabular-nums sm:col-start-auto sm:mt-0 sm:text-right">{formatTaka(r.remaining)}</span>
                    <div className="col-start-2 mt-2 sm:col-start-auto sm:mt-0 sm:justify-self-end">
                      {r.group === "now" && !reachBlocked
                        ? <a href={`/dashboard/follow-up/${i.id}`} className={primaryBtn}>Follow up</a>
                        : <a href={`/dashboard/follow-up/${i.id}`} className={secondaryBtn} title={reachBlocked ?? r.st.text}>{reachBlocked ? "View · not now" : "View"}</a>}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
        {pages > 1 && (
          <nav aria-label="Pages" className="mt-4 flex items-center justify-between gap-3 text-sm">
            {page > 1 ? <a className={ghostBtn} href={link({ page: String(page - 1) })}>← Previous</a> : <span />}
            <span className="text-vault-muted">Page {page} of {pages}</span>
            {page < pages ? <a className={ghostBtn} href={link({ page: String(page + 1) })}>Next →</a> : <span />}
          </nav>
        )}
      </div>
    </>
  );
}
