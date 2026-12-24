import { latestReviews, outcomeLabel } from "@/lib/follow-up";
import { matchesQuery } from "@/lib/search-filter";
import { inputCls, ghostBtn } from "@/lib/ui";
import { listShops, getPermissionRecords, paymentHistoryByShop, getPool, isDisposableDemo, pendingChecks } from "@/lib/db";
import { formatTaka } from "@/lib/format";
import { consentKind } from "@/lib/consent";
import { dhakaTodayISO, formatDateBD } from "@/lib/dates";
import { prioritise } from "@/lib/rules";
import { orderWorklist, GROUP_LABEL, ORDER_RULE, type WorkGroup } from "@/lib/worklist";
import { lockedPromises, promiseCounts, unsettledInvoices } from "@/lib/worklist-db";
import { contactStatusForShops } from "@/lib/contact-status";
import { Avatar, Chip, Disclosure, Notice, Page, PageHeader, moneyCls, primaryBtn, secondaryBtn, tableCls, tdCls, thCls, type Tone } from "../kit";
import { policyStatesForInvoices } from "@/lib/intelligence-db";
import { QuickFilter } from "../charts";
import WorkView, { type Choice, type Show } from "./WorkView";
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
//
// v0.28.0 — a real table per group: days overdue, how to reach the retailer
// and what they did before each have a column, so rows can be compared.
// Order, groups, rank and every status rule are unchanged.
//
// The figures on top are the lists: one is open at a time (WorkView.tsx).
// Only unpaid bills are read (lib/worklist-db.ts), however long the history.
const PAGE_SIZE = 50;
const GROUPS: WorkGroup[] = ["now", "waiting", "blocked"];
const DOT: Record<WorkGroup, string> = { now: "bg-vault-gold", waiting: "bg-[#6b93d6]", blocked: "bg-[#e07a6b]" };

type Status = { text: string; tone: Tone; group: WorkGroup };

export default async function QueuePage({ searchParams }: { searchParams?: Promise<{ find?: string; page?: string; due?: string; show?: string }> }) {
  const params = (await searchParams) ?? {};
  const distributorId = await dashboardDistributorId();
  const todayISO = dhakaTodayISO();
  const [shops, invoices, stats, promises, perms, history, demo, checks] = await Promise.all([
    listShops(distributorId), unsettledInvoices(distributorId), promiseCounts(distributorId), lockedPromises(distributorId, todayISO), getPermissionRecords(distributorId),
    paymentHistoryByShop(distributorId), isDisposableDemo(), pendingChecks(distributorId),
  ]);
  const shopById = new Map(shops.map((s) => [s.id, s]));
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
  const locked = new Map(promises.map((p) => [p.invoice_id, p])) // LOCKED, day not passed;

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
      keptAll: x.totalPromises > 0 && x.keptPromises === x.totalPromises, shopName: shopById.get(x.inv.shop_id)?.name ?? "", number: x.inv.number,
      days: Math.round((Date.parse(todayISO + "T00:00:00Z") - Date.parse(x.dueDateISO + "T00:00:00Z")) / 86400000) };
  });
  // Rank over the FULL ordered list, before any search or filter, so a
  // bill keeps the same number whatever is typed in the search box.
  const orderedAll = orderWorklist(rows).map((r, k) => ({ ...r, rank: k + 1 }));
  const dueOnly = params.due === "1";
  const n = (g: WorkGroup) => orderedAll.filter((r) => r.group === g).length;
  // One list at a time. A search or a filter looks through all of them. When
  // every bill fits on the page, all lists are sent and the choice is instant.
  const whole = orderedAll.length <= PAGE_SIZE && !find && !dueOnly;
  const show: Show = find || dueOnly ? "all" : params.show === "all" || GROUPS.some((g) => g === params.show) ? params.show as Show : GROUPS.find((g) => n(g) > 0) ?? "now";
  const ordered = orderedAll.filter((r) => {
    const i = r.x.inv;
    if (!whole && show !== "all" && r.group !== show) return false;
    if (!matchesQuery(`${shopById.get(i.shop_id)?.name ?? ""} ${i.number}`, find)) return false;
    if (dueOnly) { const rv = reviews.get(i.id); return !!rv?.date && rv.date <= todayISO && i.status === "OPEN"; }
    return true;
  });
  const total = ordered.length;
  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const page = Math.min(pages, Math.max(1, Math.trunc(Number(params.page) || 1)));
  const windowRows = ordered.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);
  const link = (o: Record<string, string>) => "?" + new URLSearchParams({ ...(find ? { find } : {}), ...(dueOnly ? { due: "1" } : {}), ...(params.show ? { show } : {}), ...o });
  const sum = (g?: WorkGroup) => formatTaka(orderedAll.reduce((t, r) => t + (!g || r.group === g ? r.remaining : 0), 0));
  const oldest = Math.max(1, ...windowRows.map((r) => r.days));
  const sameShop = (r: (typeof orderedAll)[number]) => r.group === "now" ? orderedAll.filter((x) => x.group === "now" && x.id !== r.id && x.x.inv.shop_id === r.x.inv.shop_id).length : 0;
  const anyContact = [...contactMap.values()][0];
  const outsideHours = anyContact && !anyContact.insideHours ? anyContact.blocks.find((b) => b.key === "outside_hours")?.detail : null;

  const plural = (k: number, w: string) => `${k} ${w}${k === 1 ? "" : "s"}`;
  const dueText = (d: number) => (d > 0 ? `overdue by ${plural(d, "day")}` : d === 0 ? "due today" : d === -1 ? "due tomorrow" : `due in ${-d} days`);
  // The day count has its own column, so the history cell keeps the rest of
  // the reason (kept promises, paid on time). A blocked row's reason only
  // repeats its status.
  const historyOf = (r: (typeof orderedAll)[number]) => {
    const rv = reviews.get(r.id);
    const past = r.group === "blocked" ? "" : (reasons.get(r.id) ?? "").split(" · ").filter((b) => !/^(overdue by|due (today|tomorrow|in)) ?/.test(b)).join(" · ");
    return { past: past.charAt(0).toUpperCase() + past.slice(1), last: rv ? `Last: ${outcomeLabel(rv.result)}, ${formatDateBD(rv.recorded)}` : "" };
  };
  // The policy verdict, when it says something the status does not (contact
  // hours are shown once, above the list, not on every row).
  const policyLine = (r: (typeof orderedAll)[number]) => {
    const pol = policy.get(r.id);
    if (!pol || pol.allowed || r.group === "blocked" || /contact hours/i.test(pol.reason)) return null;
    return `Follow-up blocked — ${pol.reason.replace(/\.+$/, "")}. Try again: ${pol.reconsider.replace(/\.+$/, "")}.${pol.humanReview ? " Human review required." : ""}`;
  };
  // One signal per row. The group heading already says "do not ask", so the
  // tail of the status is dropped there; when only a visit is possible the
  // row says so in plain words and "Ready to call" stays the one that stands out.
  const statusCell = (r: (typeof orderedAll)[number]) => {
    const [what, next] = r.st.text.split(" — ");
    const line = policyLine(r);
    const todo = next === "fix it, or visit" ? "Fix the number, or visit" : next ? next.charAt(0).toUpperCase() + next.slice(1) : "";
    return (
      <>
        {r.group === "now" && next
          ? <span title={r.st.text}><span className="font-medium">{todo}</span><span className="text-xs text-vault-muted"> · {what.charAt(0).toLowerCase() + what.slice(1)}</span></span>
          : <Chip tone={r.st.tone} title={r.st.text}>{what}</Chip>}
        {next && r.group === "waiting" && !line && <span className="mt-0.5 block text-xs text-vault-muted">{todo}</span>}
        {line && <span className="mt-0.5 block text-xs text-[#7a5500]">{line}</span>}
      </>
    );
  };
  const choices: Choice[] = [
    { key: "now", label: "Follow up now", count: n("now"), note: sum("now"), tone: "ok", href: "/dashboard/queue?show=now" },
    { key: "waiting", label: "Waiting", count: n("waiting"), note: sum("waiting"), tone: "info", href: "/dashboard/queue?show=waiting" },
    { key: "blocked", label: "Do not ask", count: n("blocked"), note: sum("blocked"), tone: "stop", href: "/dashboard/queue?show=blocked" },
    { key: "all", label: "All unpaid bills", count: orderedAll.length, note: sum(), tone: "muted", href: "/dashboard/queue?show=all" },
  ];
  // Length only: the longest bar is the oldest bill on this page.
  const lateBar = (d: number) => d > 0 && <span aria-hidden="true" className="mt-1.5 block h-1.5 w-24 max-w-full overflow-hidden rounded-full bg-[#f3efe2]"><span className="bar-x block h-full rounded-full bg-[#e0a21b]" style={{ width: `${Math.max(4, (d / oldest) * 100)}%` }} /></span>;
  const groupsShown = GROUPS.map((g) => ({ g, list: windowRows.filter((r) => r.group === g) })).filter((x) => x.list.length > 0);
  const check = [checks.cashN ? `${formatTaka(checks.cashSum)} cash` : "", checks.notesN ? `${plural(checks.notesN, "credit note")} to approve` : ""].filter(Boolean).join(" · ");

  return (
    <>
      <TopBar section="follow-up" hideTitle />
      <Page>
        <PageHeader title="Who to contact" sub="Unpaid bills, most overdue first" />
        {check && <div className="mt-4"><Notice tone="warn" action={<a className="inline-flex min-h-11 items-center font-semibold" href={checks.cashN > 0 ? "/dashboard/settlement#verify" : "/dashboard/adjustments"}>{checks.cashN > 0 ? "Check cash" : "Review credit notes"} →</a>}><b>Money to check first:</b> {check}</Notice></div>}
        {outsideHours && <div className="mt-3"><Notice tone="info">{outsideHours} You can still open a bill and write down what a shop tells you.</Notice></div>}

        {orderedAll.length > 0 && <WorkView choices={choices} show={show} searching={!!find || dueOnly} whole={whole}>
        <div className="mt-5 flex flex-wrap items-center justify-between gap-x-6 gap-y-2">
          {whole ? <div className="w-full sm:w-auto"><QuickFilter list="work-rows" label="Find a retailer or bill" placeholder="Shop name or invoice number" noun="bill" /></div> : <form className="flex w-full min-w-0 flex-wrap items-center gap-2 sm:w-auto" role="search">
            <input className={inputCls + " flex-1 sm:w-80 sm:flex-none"} name="find" defaultValue={find} maxLength={80} placeholder="Shop name or invoice number" aria-label="Find a retailer or bill" />
            {dueOnly && <input type="hidden" className="hidden" name="due" value="1" />}
            <button className={ghostBtn + " min-h-11"}>Search</button>
            {(find || dueOnly) && <a className={ghostBtn + " inline-flex min-h-11 items-center"} href="/dashboard/queue">Show all</a>}
          </form>}
          <Disclosure summary="How this list is ordered" className="max-w-2xl"><p>{ORDER_RULE}</p></Disclosure>
        </div>
        {dueOnly && (
          <p className="mt-3 text-sm">
            <span className="inline-flex items-center gap-2 rounded-full border border-hairline bg-surface px-3 py-1">
              Filter: callbacks due today or earlier
              <a className="font-semibold text-vault-gold" href={find ? "/dashboard/queue?find=" + encodeURIComponent(find) : "/dashboard/queue"} aria-label="Clear the due-date filter">✕ Clear</a>
            </span>
          </p>
        )}
        {total === 0 ? (
          <div className="mt-3 rounded-2xl border border-hairline bg-surface px-5 py-8 text-sm">
            <p>{find || dueOnly ? "Nothing matches." : "Nothing in this list."} <a className="font-semibold text-vault-gold" href="/dashboard/queue">Show all</a></p>
          </div>
        ) : (
          <div id="work-rows" className="mt-6 grid gap-8">
            {groupsShown.map(({ g, list }) => (
              <section key={g} data-group={g} aria-labelledby={`group-${g}`} className="min-w-0">
                <h2 id={`group-${g}`} className="flex items-center gap-2.5 border-b border-hairline pb-2.5 text-[1.1rem] font-bold">
                  <span aria-hidden="true" className={`h-2.5 w-2.5 rounded-full ${DOT[g]}`} />{GROUP_LABEL[g]}<span className="text-[0.95rem] font-normal tabular-nums text-vault-muted">{list.length < n(g) ? `${list.length} of ${n(g)} shown` : n(g)}</span>
                </h2>
                {/* Phones: each row becomes a stacked block; the headings go. */}
                <table className={`${tableCls} block md:table md:table-fixed`}>
                  <colgroup className="hidden md:table-column-group">
                    <col className="w-11" /><col /><col className="w-32" /><col className="w-44 lg:w-[15rem]" /><col className="hidden w-[16%] min-[1480px]:table-column" /><col className="w-24 xl:w-28" /><col className="w-[8.5rem]" />
                  </colgroup>
                  <thead className="hidden md:table-header-group">
                    <tr>
                      <th scope="col" className={`${thCls} pl-4`}><span title="Position in the whole list">#</span></th><th scope="col" className={thCls}>Retailer and bill</th><th scope="col" className={thCls}>Overdue</th>
                      <th scope="col" className={thCls}>Contact</th><th scope="col" className={`${thCls} hidden min-[1480px]:table-cell`}>History</th>
                      <th scope="col" className={`${thCls} text-right`}>Amount</th><th scope="col" className={`${thCls} pr-4 text-right`}>Action</th>
                    </tr>
                  </thead>
                  <tbody className="block md:table-row-group">
                    {list.map((r) => {
                      const i = r.x.inv;
                      const c = contactMap.get(i.shop_id);
                      const reachBlocked = r.group === "blocked" ? null : c && !c.insideHours ? "Outside contact hours" : null;
                      const h = historyOf(r);
                      const wideCell = `${tdCls} md:align-middle`, cell = `${wideCell} max-md:block max-md:border-0 max-md:p-0`;
                      return (
                        <tr key={i.id} data-find={`${r.shopName} ${i.number}`} className="group relative grid grid-cols-[minmax(0,1fr)_auto] gap-x-3 items-start gap-y-1.5 border-b border-hairline py-4 hover:bg-[#fafcfb] md:table-row md:border-0 md:p-0 [&[hidden]]:hidden">
                          <td className={`${wideCell} hidden pl-4 text-xs text-vault-muted md:table-cell`}>{r.rank}</td>
                          <td className={cell} id={`bill-${i.id}`}>
                            <span className="flex items-center gap-3"><Avatar name={r.shopName} /><span className="min-w-0">
                            <a href={`/dashboard/shops/${i.shop_id}`} className="text-[0.98rem] font-semibold text-vault-ink hover:text-vault-goldsoft">{r.shopName}</a>
                            <span className="block text-[0.82rem] text-vault-muted"><span className="md:hidden">{r.rank}. </span>{i.number}{sameShop(r) > 0 && <span className="max-md:hidden"> · {plural(sameShop(r), "more bill")} here</span>}<span className="md:hidden"> · <span className={r.days > 0 ? "font-semibold text-[#8a5200]" : "text-vault-muted"}>{r.days > 0 ? `${plural(r.days, "day")} late` : dueText(r.days).replace(/^d/, "D")}</span></span></span>
                            <span className="md:hidden">{lateBar(r.days)}</span>
                            </span></span>
                          </td>
                          <td className={`${wideCell} hidden md:table-cell`}>
                            <span aria-hidden="true" className={r.days > 0 ? "font-semibold text-[#8a5200]" : "text-vault-muted"}>{r.days > 0 ? plural(r.days, "day") : dueText(r.days).replace(/^d/, "D")}</span>
                            <span className="sr-only">{dueText(r.days)}</span>{lateBar(r.days)}
                          </td>
                          <td className={`${cell} max-md:col-start-1 max-md:self-center`}>{statusCell(r)}</td>
                          <td className={`${wideCell} hidden text-xs text-vault-muted min-[1480px]:table-cell`}>{h.past || (h.last ? "" : "—")}{h.last && <span className="block">{h.last}</span>}</td>
                          <td className={`${cell} ${moneyCls} font-semibold max-md:col-start-2 max-md:row-start-1`}>{formatTaka(r.remaining)}</td>
                          <td className={`${cell} pr-4 text-right max-md:col-start-2 max-md:row-start-2`}>
                            {/* The first shop has the page's one filled button; the others repeat it lighter. */}
                            {r.group === "now" && !reachBlocked && r.rank === 1
                              ? <a href={`/dashboard/follow-up/${i.id}`} aria-describedby={`bill-${i.id}`} className={primaryBtn}>Follow up</a>
                              : r.group === "now" && !reachBlocked
                              ? <a href={`/dashboard/follow-up/${i.id}`} aria-describedby={`bill-${i.id}`} className={secondaryBtn}>Follow up</a>
                              : <a href={`/dashboard/follow-up/${i.id}`} aria-describedby={`bill-${i.id}`} className={secondaryBtn + " min-w-[6.6rem]"} title={reachBlocked ?? r.st.text}>View</a>}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </section>
            ))}
          </div>
        )}
        {pages > 1 && (
          <nav aria-label="Pages" className="mt-4 flex items-center justify-between gap-3 text-sm">
            {page > 1 ? <a className={ghostBtn + " inline-flex min-h-11 items-center"} href={link({ page: String(page - 1) })}>← Previous</a> : <span />}
            <span className="text-vault-muted">Page {page} of {pages}</span>
            {page < pages ? <a className={ghostBtn + " inline-flex min-h-11 items-center"} href={link({ page: String(page + 1) })}>Next →</a> : <span />}
          </nav>
        )}
        </WorkView>}
        {orderedAll.length === 0 && (
          <div className="mt-6 rounded-2xl border border-hairline bg-surface px-5 py-10 text-center">
            <p className="text-[1.1rem] font-bold">Nothing to follow up</p>
            <p className="mt-1 text-vault-muted">Unpaid bills appear here in order.</p>
            <a href="/dashboard/add-records" className={`mt-4 ${primaryBtn}`}>Add retailers or invoices</a>
          </div>
        )}
      </Page>
    </>
  );
}
