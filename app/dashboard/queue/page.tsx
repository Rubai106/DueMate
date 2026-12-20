import { latestReviews, outcomeLabel } from "@/lib/follow-up";
import { matchesQuery } from "@/lib/search-filter";
import { inputCls, ghostBtn } from "@/lib/ui";
import { listShops, listInvoices, listPromises, getPermissionRecords, paymentHistoryByShop, getPool, isDisposableDemo, pendingChecks } from "@/lib/db";
import { formatTaka } from "@/lib/format";
import { consentKind } from "@/lib/consent";
import { dhakaTodayISO, formatDateBD } from "@/lib/dates";
import { prioritise } from "@/lib/rules";
import { isUsableBDPhone } from "@/lib/phones";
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

type Status = { text: string; tone: "ready" | "wait" | "stop" | "info" };
const TONE = { ready: "text-accent", wait: "text-[#7a5500]", stop: "text-[#a1261b]", info: "text-vault-muted" };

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
  const ranked = prioritise(input, todayISO);
  const reviews = await latestReviews(distributorId, input.map((x) => x.inv.id));
  const dueOnly = params.due === "1";
  const ordered = ranked.filter((r) => {
    const i = input[r.index].inv;
    if (!matchesQuery(`${shopById.get(i.shop_id)?.name ?? ""} ${i.number}`, find)) return false;
    if (dueOnly) { const rv = reviews.get(i.id); return !!rv?.date && rv.date <= todayISO && i.status === "OPEN"; }
    return true;
  });
  const total = ordered.length;
  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const page = Math.min(pages, Math.max(1, Math.trunc(Number(params.page) || 1)));
  const windowRows = ordered.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);
  const ids = windowRows.map((r) => input[r.index].inv.id);
  const proposals = new Set((await getPool().query(
"SELECT invoice_id FROM commitment_proposals WHERE invoice_id=ANY($1::int[]) AND distributor_id=$2 AND status='awaiting_retailer' AND promised_date >= $3::date AND created_at >= now() - interval '14 days'",
    [ids, distributorId, todayISO])).rows.map((r) => Number(r.invoice_id)));
  // The workspace's collection policy for the visible rows (quiet hours,
  // attempts this week, holds): a blocked row says so, with when to reconsider.
  const policy = await policyStatesForInvoices(distributorId, windowRows.map((r) => ({ invoiceId: input[r.index].inv.id, shopId: input[r.index].inv.shop_id }))).catch(() => new Map());
  const locked = new Map(promises.filter((p) => p.status === "LOCKED" && p.promised_date >= todayISO).map((p) => [p.invoice_id, p]));
  const link = (o: Record<string, string>) => "?" + new URLSearchParams({ ...(find ? { find } : {}), ...(dueOnly ? { due: "1" } : {}), ...o });

  const statusOf = (i: (typeof invoices)[number]): Status => {
    if (i.status === "DISPUTED") return { text: "Disputed — do not ask", tone: "stop" };
    if (i.human_help) return { text: "With a person — collection paused, do not ask", tone: "stop" };
    if (i.status !== "OPEN") return { text: "On hold — do not ask", tone: "stop" };
    if (Number(i.pending_declarations) > 0 || Number(i.pending_adjustments) > 0) return { text: "Verify payment first", tone: "wait" };
    const lp = locked.get(i.id);
    if (lp) return { text: `Committed for ${formatDateBD(lp.promised_date)}`, tone: "info" };
    if (proposals.has(i.id)) return { text: "Waiting for retailer's answer", tone: "info" };
    const rv = reviews.get(i.id);
    if (rv?.date && rv.date > todayISO) return { text: `Follow up on ${formatDateBD(rv.date)}`, tone: "info" };
    const rec = perms.get(i.shop_id);
    const kind = consentKind(rec);
    if (rec?.withdrawn_at && String(rec.channel).startsWith("retailer")) return { text: "Asked not to be contacted", tone: "stop" };
    const pol = policy.get(i.id);
    if (pol && !pol.allowed) return { text: `Follow-up blocked — ${pol.reason.replace(/\.+$/, "")}. Try again: ${pol.reconsider.replace(/\.+$/, "")}.${pol.humanReview ? " Human review required." : ""}`, tone: "wait" };
    const phoneOk = isUsableBDPhone(shopById.get(i.shop_id)?.phone);
    const permOk = kind === "retailer" || kind === "attested" || (kind === "demo" && demo);
    if (phoneOk && permOk) return { text: "Ready to call", tone: "ready" };
    if (!phoneOk) return { text: "No phone — visit", tone: "wait" };
    return { text: "No call permission — visit", tone: "wait" };
  };

  return (
    <>
      <TopBar section="follow-up" />
      <div className="px-5 pb-24 pt-5 min-[901px]:px-7">
        {(checks.cashN > 0 || checks.notesN > 0) && (
          <p role="note" className="mb-4 rounded-md border border-[#e6c770] bg-[#fbf1d3] px-4 py-2.5 text-sm text-[#4a3500]">
            Check money first:{" "}
            {checks.cashN > 0 && <a className="font-semibold " href="/dashboard/settlement#verify">{checks.cashN} bill{checks.cashN === 1 ? " has" : "s have"} reported cash ({formatTaka(checks.cashSum)}) to verify</a>}
            {checks.cashN > 0 && checks.notesN > 0 && " · "}
            {checks.notesN > 0 && <a className="font-semibold " href="/dashboard/adjustments">{checks.notesN} credit note{checks.notesN === 1 ? "" : "s"} to approve</a>}
            . Those bills are not chased until then.
          </p>
        )}
        <div className="flex flex-wrap items-end justify-between gap-3">
          <form className="flex min-w-0 flex-1 flex-wrap items-end gap-2" role="search">
            <label className="grid min-w-[14rem] flex-1 gap-1 text-sm">Find a retailer or bill
              <input className={inputCls} name="find" defaultValue={find} maxLength={80} placeholder="Shop name or invoice number" /></label>
            {dueOnly && <input type="hidden" className="hidden" name="due" value="1" />}
            <button className={ghostBtn + " min-h-11"}>Search</button>
            {(find || dueOnly) && <a className={ghostBtn + " inline-flex min-h-11 items-center"} href="/dashboard/queue">Show all</a>}
          </form>
        </div>
        {dueOnly && (
          <p className="mt-3 text-sm">
            <span className="inline-flex items-center gap-2 rounded-full border border-hairline bg-vault-panel px-3 py-1">
              Filter: callbacks and follow-ups due today or earlier
              <a className="font-semibold text-vault-gold" href={find ? "/dashboard/queue?find=" + encodeURIComponent(find) : "/dashboard/queue"} aria-label="Clear the due-date filter">✕ Clear</a>
            </span>
          </p>
        )}
        <p className="mt-3 text-sm text-vault-muted">
          {total} bill{total === 1 ? "" : "s"} · most overdue first — the oldest due date is always at the top. Bills due on the same day are ordered by size, with a small lift for retailers who kept earlier commitments. Disputed and held bills are listed last, however overdue, and never chased.
        </p>
        {total === 0 ? (
          <div className="mt-4 rounded-md border border-hairline bg-vault-panel px-5 py-8 text-center text-sm">
            {find || dueOnly ? <p>Nothing matches. <a className="font-semibold text-vault-gold " href="/dashboard/queue">Show all</a></p>
              : <><p className="font-semibold">Nothing to follow up.</p><p className="mt-1 text-vault-muted">When retailers have unpaid bills, they appear here in order.</p>
                <a href="/dashboard/add-records" className="mt-3 inline-flex min-h-11 items-center rounded-md bg-vault-gold px-4 font-semibold text-white">Add retailers or invoices</a></>}
          </div>
        ) : (
          <ol className="mt-3 divide-y divide-hairline rounded-md border border-hairline bg-vault-panel">
            {windowRows.map((r, idx) => {
              const i = input[r.index].inv;
              const shop = shopById.get(i.shop_id);
              const st = statusOf(i);
              const rv = reviews.get(i.id);
              const remaining = input[r.index].amount;
              return (
                <li key={i.id} className={`grid grid-cols-[2rem_minmax(0,1fr)] gap-x-2 px-3 py-3 sm:grid-cols-[2rem_minmax(0,1fr)_auto_auto] sm:items-center sm:gap-x-4 ${input[r.index].held ? "bg-[rgba(0,0,0,0.015)]" : ""}`}>
                  <span className="pt-0.5 text-right font-mono text-sm text-vault-muted">{input[r.index].held ? "—" : (page - 1) * PAGE_SIZE + idx + 1}</span>
                  <div className="min-w-0">
                    <a href={`/dashboard/shops/${i.shop_id}`} className="font-semibold text-vault-ink hover:text-vault-goldsoft">{shop?.name}</a>
                    <span className="ml-2 font-mono text-xs text-vault-muted">{i.number}</span>
                    <p className="text-xs text-vault-muted">Why: {r.reason}{rv ? ` · last: ${outcomeLabel(rv.result)} (${formatDateBD(rv.recorded)})` : ""}</p>
                    <p className={`text-xs font-semibold ${TONE[st.tone]}`}>{st.text}</p>
                  </div>
                  <span className="col-start-2 mt-1 font-mono text-sm font-semibold tabular-nums sm:col-start-auto sm:mt-0 sm:text-right">{formatTaka(remaining)}</span>
                  <a href={`/dashboard/follow-up/${i.id}`} className="col-start-2 mt-2 inline-flex min-h-11 w-fit items-center rounded-md border border-hairline px-3 text-sm font-semibold hover:border-vault-gold sm:col-start-auto sm:mt-0">Follow up →</a>
                </li>
              );
            })}
          </ol>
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
