import { ageingInvoices, ageingReport, AGEING_BUCKETS, listRoutes, listUsers, type AgeingBucket } from "@/lib/db";
import { statusLabel } from "@/lib/dispute-labels";
import { TopBar } from "../ui";
import { dashboardSession } from "../tenant";
import { captureSnapshot, listSnapshots, promisePerformance, disputeAgeing } from "@/lib/intelligence-db";
import { trend, ageingMovement, AGEING_BUCKET_LABEL } from "@/lib/intelligence";
import { canExport, canViewOfficeReports } from "@/lib/roles";
import { formatTaka } from "@/lib/format";
import { inputCls } from "@/lib/ui";
import { dhakaToday } from "@/lib/api-helpers";
import { isRealCalendarDate } from "@/lib/importRows";
import { formatDateBD } from "@/lib/dates";
import { ActionLink, Chip, Disclosure, Facts, Page, PageHeader, secondaryBtn, tableCls, thCls, tdCls, moneyCls, type Tone } from "../kit";
import { Bars } from "../charts";
import FilterForm from "../FilterForm";
import PickLink from "../PickLink";
import { DateField, DateRange } from "../../DateFields";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

// v0.22.0 — overdue ageing by DUE DATE (never by invoice creation date).
// Undisputed outstanding, disputed, in-review, pending cash and pending
// credit notes each have their own column, so nothing unverified is
// subtracted and nothing disputed is chased as if it were owed.
type SP = Promise<Record<string, string | undefined>>;
export default async function AgeingPage({ searchParams }: { searchParams: SP }) {
  const sp = await searchParams;
  const { distributorId, role } = await dashboardSession();
  if (!canViewOfficeReports(role)) return (<><TopBar section="ageing" hideTitle /><Page><PageHeader title="Late bills" sub="Only the owner or an accountant can open Late bills." /></Page></>);
  if (canExport(role)) { try { await captureSnapshot(distributorId, dhakaToday(), "opportunistic", { refresh: true }); } catch {} }
  const snapshots = await listSnapshots(distributorId, 50, 0, sp.hist ?? "");
  // v0.28.0: the "latest" figures come from the newest two days, not from
  // whatever day the history search happens to match.
  const latest = sp.hist ? await listSnapshots(distributorId, 2) : snapshots;
  const promisePerf = await promisePerformance(distributorId);
  const disputeAge = await disputeAgeing(distributorId);
  const asOf = dhakaToday();
  const routeId = sp.route === "none" ? ("none" as const) : Number(sp.route) > 0 ? Number(sp.route) : undefined;
  const srUserId = Number(sp.sr) > 0 ? Number(sp.sr) : undefined;
  const shopQuery = (sp.q ?? "").trim().slice(0, 80) || undefined;
  const bucket = AGEING_BUCKETS.some((b) => b.key === sp.bucket) ? (sp.bucket as AgeingBucket) : undefined;
  const status = ["OPEN", "DISPUTED", "HISTORICAL_REVIEW", "ALLOCATION_REVIEW", "DELIVERY_REVIEW", "RETAILER_HOLD"].includes(sp.status ?? "") ? sp.status : undefined;
  const sort = sp.sort === "amount" ? "amount" : "overdue";
  const page = Math.max(1, Number(sp.page) || 1);
  const dueFrom = isRealCalendarDate(sp.from ?? "") ? sp.from : undefined;
  const dueTo = isRealCalendarDate(sp.to ?? "") ? sp.to : undefined;
  const dateError = dueFrom && dueTo && dueFrom > dueTo
    ? `Due from (${formatDateBD(dueFrom)}) is after due to (${formatDateBD(dueTo)}) — swap the dates to see results.` : null;
  const filter = { asOf, routeId, srUserId, shopQuery, dueFrom, dueTo };
  const [summary, list, routes, users] = await Promise.all([
    ageingReport(distributorId, filter),
    ageingInvoices(distributorId, { ...filter, bucket, status }, sort, 50, (page - 1) * 50),
    listRoutes(distributorId),
    listUsers(distributorId),
  ]);
  const srs = users.filter((u) => u.role === "sr");
  const total = summary.reduce((a, r) => ({
    shops: 0, invoices: a.invoices + r.invoices, outstanding: a.outstanding + r.outstanding, disputed: a.disputed + r.disputed,
    held: a.held + r.held, in_review: a.in_review + r.in_review, verified_paid: a.verified_paid + r.verified_paid, pending_cash: a.pending_cash + r.pending_cash, pending_credits: a.pending_credits + r.pending_credits,
  }), { shops: 0, invoices: 0, outstanding: 0, disputed: 0, held: 0, in_review: 0, verified_paid: 0, pending_cash: 0, pending_credits: 0 });
  const qs = (patch: Record<string, string | undefined>) => {
    const u = new URLSearchParams();
    for (const [k, v] of Object.entries({ route: sp.route, sr: sp.sr, q: sp.q, from: sp.from, to: sp.to, bucket: sp.bucket, status: sp.status, sort: sp.sort, ...patch })) if (v) u.set(k, v);
    return "?" + u.toString();
  };
  const pages = Math.max(1, Math.ceil(list.total / 50));
  // The status narrows the list only; the totals above it cover every status.
  const totalsFiltered = Boolean(sp.q || sp.route || sp.sr || sp.from || sp.to);
  const filtered = Boolean(sp.q || sp.route || sp.sr || sp.status || sp.from || sp.to);
  const COLS = ["outstanding", "verified_paid", "disputed", "held", "in_review", "pending_cash", "pending_credits"] as const;
  const COL_LABEL: Record<(typeof COLS)[number], string> = {
    outstanding: "Outstanding (undisputed)", verified_paid: "Verified paid", disputed: "Disputed", held: "Held (paused — not chased)",
    in_review: "In review", pending_cash: "Cash waiting check", pending_credits: "Credit notes waiting",
  };
  // A column that is ৳0 in every row says nothing, so it is left out.
  const SHOWN = COLS.filter((c) => c === "outstanding" || total[c] !== 0);
  const anyRoute = list.rows.some((r) => r.route_name || r.sr_username);
  const zero = (v: number) => (v === 0 ? "text-vault-muted" : "");
  const statusOf = (r: (typeof list.rows)[number]): [string, Tone] =>
    r.status === "DISPUTED" ? ["Disputed — not chased", "stop"] : r.human_help ? ["Held — human review", "stop"] : r.status === "HISTORICAL_REVIEW" ? ["Needs review", "warn"]
      : r.status === "ALLOCATION_REVIEW" ? ["Held — allocation review", "warn"] : r.status === "DELIVERY_REVIEW" ? ["Held — delivery review", "warn"]
      : r.status === "RETAILER_HOLD" ? ["Held — retailer hold", "warn"] : ["Open", "muted"];
  const waiting = (r: (typeof list.rows)[number]) => [
    Number(r.pending_declarations) > 0 && `${formatTaka(Number(r.pending_declarations))} cash waiting check`,
    Number(r.pending_adjustments) > 0 && `${formatTaka(Number(r.pending_adjustments))} credit note waiting`,
  ].filter(Boolean).join(" · ");
  const late = (n: number) => (n > 0 ? `${n} day${n === 1 ? "" : "s"} late` : "Not due yet");
  const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? "" : "s"}`;
  const history = (number: string) => `/dashboard/evidence?invoice=${encodeURIComponent(number)}`;
  const shopLink = "font-semibold text-vault-gold hover:text-vault-goldsoft";
  const numTh = `${thCls} !text-right`;
  // The picture: everything still unpaid in each group (total_remainder), of
  // which the paused part is what nobody may ask for now.
  const groups = AGEING_BUCKETS.map((b) => { const r = summary.find((x) => x.bucket === b.key)!; return { ...b, r, all: r.total_remainder, paused: r.disputed + r.held + r.in_review }; });
  const most = Math.max(1, ...groups.map((g) => g.all));
  const notDue = groups[0].all, lateMoney = groups.slice(1).reduce((n, g) => n + g.all, 0), lateBills = groups.slice(1).reduce((n, g) => n + g.r.invoices, 0);
  const pausedMoney = total.disputed + total.held + total.in_review;
  // One scale for every row on this page, so the bars can be compared.
  const longest = Math.max(30, ...list.rows.map((r) => Number(r.days_overdue)));
  const lateBar = (days: number) => (
    <span aria-hidden="true" className="block h-2 overflow-hidden rounded-full bg-[#e8eeeb]"><span className="bar-x block h-full rounded-full bg-[#e0a21b]" style={{ width: days > 0 ? `max(5px, ${(days / longest) * 100}%)` : 0 }} /></span>
  );
  const tab = (on: boolean) => `inline-flex min-h-11 items-center rounded-lg px-3 text-sm font-semibold sm:min-h-9 ${on ? "bg-accent-soft text-vault-gold" : "text-vault-muted hover:text-vault-ink"}`;
  return (
    <>
      <TopBar section="ageing" hideTitle />
      <Page>
        <PageHeader title="Late bills" sub={`Unpaid money by due date, as of ${formatDateBD(asOf)}`}
          actions={<a className={secondaryBtn} href="/api/export/ledger">Export ledger CSV</a>} />


        <section className="mt-6 min-w-0" aria-labelledby="buckets-h">
          <h2 id="buckets-h" className="border-b border-hairline pb-2.5 text-[1.1rem] font-bold">How late is the money?{totalsFiltered && <span className="ml-2 text-sm font-normal text-vault-muted">with your filters</span>}</h2>
          {total.invoices === 0 ? (
            <div className="py-8">
              <p className="max-w-xl text-[0.95rem] text-vault-muted">{filtered ? "No unpaid bill matches these filters." : "No unpaid bills. When a shop buys on credit, its bill shows here by how late it is."}</p>
              {!filtered && <p className="mt-4"><ActionLink primary href="/dashboard/add-records">Add records</ActionLink></p>}
            </div>
          ) : (
          <div className="grid gap-x-12 gap-y-6 pt-5 lg:grid-cols-[15rem_minmax(0,1fr)]">
            <div>
              <p className="font-mono text-[2.1rem] font-bold leading-none tracking-[-0.03em] tabular-nums text-[#8a5200]">{formatTaka(lateMoney)}</p>
              <p className="mt-2 font-semibold">late, on {plural(lateBills, "bill")}</p>
              <dl className="mt-4 space-y-1.5 text-[0.92rem]">
                {([["bg-[#b7c3bd]", "Not due yet", notDue], ...(pausedMoney > 0 ? [["bg-[#d9604f]", "Paused, do not ask", pausedMoney] as const] : []), ["", "All unpaid", lateMoney + notDue]] as const).map(([dot, name, v]) => (
                  <div key={name} className="flex items-center gap-2"><span aria-hidden="true" className={`h-2.5 w-2.5 shrink-0 rounded-full ${dot}`} /><dt className="flex-1 text-vault-muted">{name === "Paused, do not ask" ? <a href="/dashboard/disputes" className="font-medium text-vault-gold hover:text-vault-goldsoft">{name}</a> : name}</dt><dd className="font-mono font-semibold tabular-nums">{formatTaka(v)}</dd></div>
                ))}
              </dl>
            </div>
            <nav aria-label="Bills by lateness" className="-mx-3 grid content-start gap-1">
              {groups.map((g, k) => {
                const on = bucket === g.key;
                const line = <>
                  <span className={`order-1 text-[0.95rem] ${on ? "font-bold" : "font-medium"}`}>{g.label}</span>
                  <span className="order-3 col-span-2 flex h-5 gap-0.5 sm:order-2 sm:col-span-1" aria-hidden="true">
                    {g.all > 0 ? <span className="flex h-full gap-0.5 overflow-hidden rounded-[5px]" style={{ width: `max(6px, ${(g.all / most) * 100}%)` }}>
                      {g.all > g.paused && <span className={`bar-x h-full ${k === 0 ? "bg-[#b7c3bd]" : "bg-[#e0a21b]"}`} style={{ flexGrow: g.all - g.paused }} />}
                      {g.paused > 0 && <span className="bar-x h-full bg-[#d9604f]" style={{ flexGrow: g.paused }} />}
                    </span> : <span className="my-auto h-px w-full bg-hairline" />}
                  </span>
                  <span className="order-2 text-right sm:order-3"><span className={`whitespace-nowrap font-mono tabular-nums ${g.all > 0 ? "font-semibold" : "text-vault-muted"}`}>{formatTaka(g.all)}</span></span>
                  <span className="order-4 col-span-2 text-[0.82rem] text-vault-muted sm:col-span-1 sm:text-right">{g.r.invoices > 0 ? plural(g.r.invoices, "bill") : "No bills"}{g.paused > 0 && <span className="sr-only">, {formatTaka(g.paused)} of it paused</span>}</span>
                </>;
                const cls = "grid min-h-12 grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-1 rounded-xl px-3 py-2 sm:grid-cols-[13.5rem_minmax(0,1fr)_5.5rem_4rem]";
                return g.r.invoices === 0 && !on ? <div key={g.key} className={`${cls} text-vault-muted`}>{line}</div>
                  : <PickLink key={g.key} href={qs({ bucket: on ? undefined : g.key, page: undefined })} aria-current={on ? "true" : undefined} title={on ? "Show every bill again" : `Show only: ${g.label}`}
                    className={`${cls} transition-colors hover:bg-[#f3f7f5] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-vault-gold ${on ? "bg-accent-soft ring-1 ring-inset ring-vault-gold" : ""}`}>{line}</PickLink>;
              })}
            </nav>
          </div>)}
          {total.invoices > 0 && <div className="mt-4 flex flex-wrap items-start gap-x-8">
          <Disclosure summary="See every figure in a table" className="order-2 min-w-0 open:w-full">
          <div className="text-vault-ink">
          {/* Mobile: one stacked block per bucket so every amount is visible
              at 390px; the wide table returns from sm up. v0.28.0: amounts of
              ৳0 are left out here, and the note under the list says so. */}
          <div className="py-3 sm:hidden">
          <ul className="grid gap-3 sm:hidden">
            {[...AGEING_BUCKETS.map((b) => ({ ...b, r: summary.find((x) => x.bucket === b.key)! })), { key: "total" as const, label: "Total", r: { ...total } }].map(({ key, label, r }) => (
              <li key={key} className="border-b border-hairline pb-3 last:border-0 last:pb-0">
                <div className="flex items-baseline justify-between gap-3">
                  {key === "total" ? <b className="font-semibold">Total</b> : <a className={`inline-flex min-h-11 items-center ${shopLink}`} href={qs({ bucket: key, page: undefined })}>{label}</a>}
                  <span className="text-xs text-vault-muted">{key === "total" ? "" : `${r.shops} shop${r.shops === 1 ? "" : "s"} · `}{r.invoices} bill{r.invoices === 1 ? "" : "s"}</span>
                </div>
                <dl className="grid grid-cols-[1fr_auto] gap-x-3 gap-y-0.5 text-sm">
                  {COLS.filter((c) => c === "outstanding" || r[c] !== 0).map((c) => (<div key={c} className="contents"><dt className="text-vault-muted">{COL_LABEL[c]}</dt><dd className={`whitespace-nowrap text-right font-mono tabular-nums ${c === "outstanding" ? "font-semibold" : ""}`}>{formatTaka(r[c])}</dd></div>))}
                </dl>
              </li>
            ))}
          </ul>
          <p className="mt-2 text-xs text-vault-muted">Amounts of ৳0 are not listed.</p>
          </div>
          <div className="hidden overflow-x-auto sm:block">
          <table className={`${tableCls}`}>
            <caption className="sr-only">Outstanding by days overdue</caption>
            <thead>
              <tr><th scope="col" className={`${thCls} !pl-0`}>Due</th><th scope="col" className={numTh}>Shops</th><th scope="col" className={numTh}>Bills</th>{SHOWN.map((c) => <th scope="col" key={c} className={`${numTh} last:!pr-0`}>{COL_LABEL[c]}</th>)}</tr>
            </thead>
            <tbody>
              {AGEING_BUCKETS.map((b) => {
                const r = summary.find((x) => x.bucket === b.key)!;
                return (
                  <tr key={b.key} className={bucket === b.key ? "bg-accent-soft/60" : ""}>
                    <th scope="row" className={`${tdCls} whitespace-nowrap !pl-0 text-left font-medium`}><a className={shopLink} aria-current={bucket === b.key ? "true" : undefined} href={qs({ bucket: b.key, page: undefined })}>{b.label}</a></th>
                    <td className={`${tdCls} text-right`}>{r.shops}</td><td className={`${tdCls} text-right`}>{r.invoices}</td>
                    {SHOWN.map((c) => <td key={c} className={`${tdCls} ${moneyCls} last:!pr-0 ${c === "outstanding" ? "font-semibold" : zero(r[c])}`}>{formatTaka(r[c])}</td>)}
                  </tr>
                );
              })}
              <tr className="bg-[#f7f9f8] font-semibold">
                <th scope="row" className={`${tdCls} !border-0 !pl-0 text-left`}>Total</th><td className={`${tdCls} !border-0 text-right`}>—</td><td className={`${tdCls} !border-0 text-right`}>{total.invoices}</td>
                {SHOWN.map((c) => <td key={c} className={`${tdCls} ${moneyCls} !border-0 last:!pr-0 ${zero(total[c])}`}>{formatTaka(total[c])}</td>)}
              </tr>
            </tbody>
          </table>
          </div>
          </div>
          </Disclosure>
          <Disclosure summary="What is counted where" className="order-1 max-w-3xl open:w-full">
            <p>Disputed, held (human review, allocation/delivery review, retailer hold, and — for the figures only — the undisputed part of a disputed bill; the whole bill is still paused and nothing on it is chased until a person decides) and historical-review balances are shown separately and are not counted as collectible — but they are included in the totals, never hidden. Cash and credit notes still waiting for a check are shown, not subtracted.</p>
          </Disclosure>
          </div>}
        </section>

        <section className="mt-9 min-w-0" aria-labelledby="bills-h">
          <header className="flex flex-wrap items-center justify-between gap-2 border-b border-hairline pb-1.5">
            <h2 id="bills-h" className="text-[1.1rem] font-bold">{bucket ? AGEING_BUCKETS.find((b) => b.key === bucket)!.label : "All unpaid bills"} ({list.total})</h2>
            <div className="-mx-1 flex flex-wrap items-center gap-1">
              {bucket && <PickLink className={tab(false)} href={qs({ bucket: undefined, page: undefined })}>Show every bill</PickLink>}
              <PickLink className={tab(sort === "overdue")} aria-current={sort === "overdue" ? "true" : undefined} href={qs({ sort: "overdue", page: undefined })}>Most overdue first</PickLink>
              <PickLink className={tab(sort === "amount")} aria-current={sort === "amount" ? "true" : undefined} href={qs({ sort: "amount", page: undefined })}>Largest first</PickLink>
            </div>
          </header>
          {(total.invoices > 0 || filtered) && <div className="border-b border-hairline py-4">
          <FilterForm key={qs({ bucket: undefined, sort: undefined })} label="Ageing filters">
            {bucket && <input type="hidden" name="bucket" value={bucket} />}
            {sp.sort && <input type="hidden" name="sort" value={sort} />}
            <div className="grid grid-cols-2 items-end gap-3 lg:grid-flow-col lg:auto-cols-fr lg:grid-cols-none">
              <label className="col-span-2 text-sm font-medium lg:col-auto">Shop or phone<input type="search" name="q" defaultValue={sp.q ?? ""} placeholder="Type and press Enter" className={inputCls + " mt-1"} /></label>
              {(routes.length > 0 || sp.route) && <label className="text-sm font-medium">Route
                <select name="route" defaultValue={sp.route ?? ""} className={inputCls + " mt-1"}>
                  <option value="">All routes</option><option value="none">No route</option>
                  {routes.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
                </select>
              </label>}
              {(srs.length > 0 || sp.sr) && <label className="text-sm font-medium">SR
                <select name="sr" defaultValue={sp.sr ?? ""} className={inputCls + " mt-1"}>
                  <option value="">All SRs</option>{srs.map((u) => <option key={u.id} value={u.id}>{u.username}</option>)}
                </select>
              </label>}
              <label className="col-span-2 text-sm font-medium sm:col-span-1 lg:col-auto">Status
                <select name="status" defaultValue={sp.status ?? ""} className={inputCls + " mt-1"}>
                  <option value="">All unpaid</option><option value="OPEN">Open only</option>
                  <option value="DISPUTED">Disputed only</option><option value="HISTORICAL_REVIEW">Historical review</option><option value="ALLOCATION_REVIEW">Allocation review (held)</option><option value="DELIVERY_REVIEW">Delivery review (held)</option><option value="RETAILER_HOLD">Retailer hold (held)</option>
                </select>
              </label>
            </div>
            <div className="mt-1 flex flex-wrap items-start gap-x-6">
              <details open={Boolean(sp.from || sp.to)} className="group">
                <summary className="flex min-h-11 w-fit cursor-pointer list-none items-center gap-1.5 text-sm font-semibold text-vault-gold hover:text-vault-goldsoft focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-vault-gold [&::-webkit-details-marker]:hidden">Due between two dates<span aria-hidden="true" className="transition-transform group-open:rotate-90">›</span></summary>
                <div className="pt-1"><DateRange from={sp.from ?? ""} to={sp.to ?? ""} today={asOf} idPrefix="due" fromLabel="Due from" toLabel="Due to"><button className={secondaryBtn} type="submit">Apply</button></DateRange></div>
              </details>
              {filtered && <a className="inline-flex min-h-11 items-center text-sm font-semibold text-vault-gold hover:text-vault-goldsoft" href="/dashboard/ageing">Clear filters</a>}
            </div>
          </FilterForm>
          </div>}
          {dateError && <p role="alert" className="mt-3 rounded-lg border border-[#f0c1ba] bg-[#fdf1ef] px-3 py-2 text-sm text-[#7c1f15]">{dateError}</p>}
          {list.rows.length === 0 ? (total.invoices > 0 || filtered) && <p className="py-6 text-[0.95rem] text-vault-muted">No unpaid invoices match. <a className={shopLink} href="/dashboard/ageing">Show every bill</a></p> : (
            <>
            <ul className="divide-y divide-hairline sm:hidden">
              {list.rows.map((r) => {
                const owed = Number(r.amount) - Number(r.allocated_total) - Number(r.credited_total);
                const [st, tone] = statusOf(r);
                const parts = [Number(r.allocated_total) > 0 && `paid ${formatTaka(Number(r.allocated_total))}`, Number(r.credited_total) > 0 && `credits ${formatTaka(Number(r.credited_total))}`].filter(Boolean);
                return (
                  <li key={r.id} className="py-3 text-[0.95rem]">
                    <div className="flex items-start justify-between gap-3">
                      <a className={`inline-flex min-h-11 items-center ${shopLink} [overflow-wrap:anywhere]`} href={`/dashboard/shops/${r.shop_id}`}>{r.shop_name}</a>
                      <p className="shrink-0 pt-2.5"><span className="sr-only">Still owed </span><b className="font-semibold tabular-nums">{formatTaka(owed)}</b></p>
                    </div>
                    {lateBar(Number(r.days_overdue))}
                    <p className="mt-1.5 flex justify-between gap-3 text-sm"><span className="min-w-0 text-vault-muted"><a href={history(r.number)} className="font-medium text-vault-gold">{r.number}</a> · due {formatDateBD(String(r.due_date).slice(0, 10))}{r.sr_username ? ` · ${r.sr_username}` : ""}</span><span className="shrink-0 font-medium">{late(Number(r.days_overdue))}</span></p>
                    {parts.length > 0 && <p className="text-sm text-vault-muted">Of {formatTaka(Number(r.amount))}: {parts.join(", ")}</p>}
                    {(waiting(r) || tone !== "muted") && <p className="mt-1.5 flex flex-wrap gap-2">{tone !== "muted" && <Chip tone={tone}>{st}</Chip>}{waiting(r) && <Chip tone="warn">{waiting(r)}</Chip>}</p>}
                  </li>
                );
              })}
            </ul>
            <div className="hidden overflow-x-auto sm:block">
              <table className={`${tableCls}`}>
                <caption className="sr-only">Unpaid bills with due date, amounts and status</caption>
                <thead><tr><th scope="col" className={`${thCls} !pl-0`}>Shop</th><th scope="col" className={thCls}>Bill</th>{anyRoute && <th scope="col" className={`${thCls} max-lg:hidden`}>Route and SR</th>}<th scope="col" className={thCls}>Due</th><th scope="col" className={`${thCls} w-[30%]`}>How late</th><th scope="col" className={numTh}>Still owed</th><th scope="col" className={`${thCls} !pr-0`}><span className="sr-only">Status and next step</span></th></tr></thead>
                <tbody>
                  {list.rows.map((r) => {
                    const owed = Number(r.amount) - Number(r.allocated_total) - Number(r.credited_total);
                    const [st, tone] = statusOf(r), days = Number(r.days_overdue);
                    const less = [Number(r.allocated_total) > 0 && `${formatTaka(Number(r.allocated_total))} paid`, Number(r.credited_total) > 0 && `${formatTaka(Number(r.credited_total))} credit note`].filter(Boolean);
                    return (
                      <tr key={r.id} className="hover:bg-[#f7f9f8]">
                        <td className={`${tdCls} !pl-0`}><a className={shopLink} href={`/dashboard/shops/${r.shop_id}`}>{r.shop_name}</a>{r.credit_limit !== null && Number(r.credit_limit) > 0 ? <span className="block text-xs text-vault-muted">limit {formatTaka(Number(r.credit_limit))}</span> : null}</td>
                        <td className={`${tdCls} whitespace-nowrap`}><a className="text-vault-ink hover:text-vault-gold" title="See everything that happened on this bill" href={history(r.number)}>{r.number}</a></td>{anyRoute && <td className={`${tdCls} text-xs leading-5 text-vault-muted max-lg:hidden`}>{[r.route_name, r.sr_username].filter(Boolean).join(" · ") || "—"}</td>}
                        <td className={`${tdCls} whitespace-nowrap`}>{formatDateBD(String(r.due_date).slice(0, 10))}</td>
                        <td className={tdCls}><span className="flex min-h-5 items-center gap-3"><span className="min-w-0 flex-1">{lateBar(days)}</span><span className={`w-[5.6rem] shrink-0 whitespace-nowrap ${days > 0 ? "" : "text-vault-muted"}`}>{late(days)}</span></span></td>
                        <td className={`${tdCls} ${moneyCls} font-semibold`}>{formatTaka(owed)}{less.length > 0 && <span className="block font-vault text-xs font-normal text-vault-muted">of {formatTaka(Number(r.amount))}, {less.join(", ")}</span>}</td>
                        <td className={`${tdCls} !pr-0 text-right`}>
                          {tone !== "muted" ? <a href={r.status === "DISPUTED" || r.human_help ? "/dashboard/disputes" : history(r.number)} className="inline-block"><Chip tone={tone}>{st}</Chip></a>
                            : waiting(r) ? <a href="/dashboard/settlement#verify" className="inline-block"><Chip tone="warn">{waiting(r)}</Chip></a>
                            : days > 0 ? <a className={shopLink} href={`/dashboard/follow-up/${r.id}`}>Follow up<span className="sr-only"> {r.number}</span></a> : null}
                          {tone !== "muted" && waiting(r) && <span className="block text-xs text-vault-muted">{waiting(r)}</span>}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            </>
          )}
          {pages > 1 && (
            <nav className="flex items-center gap-4 py-1.5 text-sm" aria-label="Pages">
              <span className="text-vault-muted">Page {page} of {pages}</span>
              {page > 1 && <PickLink className={`inline-flex min-h-11 items-center ${shopLink}`} href={qs({ page: String(page - 1) })}>Previous</PickLink>}
              {page < pages && <PickLink className={`inline-flex min-h-11 items-center ${shopLink}`} href={qs({ page: String(page + 1) })}>Next</PickLink>}
            </nav>
          )}
        </section>

        <section id="history" className="mt-10 min-w-0 scroll-mt-4" aria-labelledby="history-h">
          <h2 id="history-h" className="border-b border-hairline pb-2.5 text-[1.1rem] font-bold">Day by day</h2>
          {latest.length === 0 ? <p className="py-4 text-sm text-vault-muted">No snapshots yet. One is captured on owner/accountant visits, and history builds from today.</p> : (() => {
            const cur = latest[0], prev = latest[1] ?? null;
            const norm = (x:any)=>({business_date:String(x.business_date).slice(0,10),total_outstanding:Number(x.total_outstanding),buckets:x.buckets,disputed:Number(x.disputed),in_review:Number(x.in_review),pending_cash:Number(x.pending_cash),pending_credits:Number(x.pending_credits),verified_allocated:Number(x.verified_allocated)});
            const t = trend(norm(cur), prev ? norm(prev) : null);
            const signed = (v: number) => `${v > 0 ? "+" : v < 0 ? "−" : ""}${formatTaka(Math.abs(v))}`;
            const moved = prev ? ageingMovement(norm(cur), norm(prev)).filter((m) => m.change !== 0) : [];
            const day = (x: any) => formatDateBD(String(x.business_date).slice(0, 10));
            const days = [...latest].slice(0, 30).reverse(), first = days[0];
            return <>
              <div className="grid items-start gap-x-14 gap-y-6 pt-5 lg:grid-cols-[minmax(0,1fr)_20rem]">
                {days.length < 2 ? (
                  <div><p className="text-sm text-vault-muted">All unpaid money, {day(cur)}</p><p className="mt-0.5 font-mono text-[1.45rem] font-bold tabular-nums">{formatTaka(Number(cur.total_outstanding))}</p>
                    <p className="mt-2 max-w-md text-[0.95rem] text-vault-muted">This is the first saved day. Tomorrow&apos;s visit adds a second one, and the change shows here as bars.</p></div>
                ) : (
                  <div className={days.length < 10 ? "max-w-md" : ""}>
                    <Bars tone="muted" title={`All unpaid money, ${day(cur)}`} total={formatTaka(Number(cur.total_outstanding))} height={110}
                      bars={days.map((x: any) => { const iso = String(x.business_date).slice(0, 10), name = formatDateBD(iso);
                        return { key: iso, label: name.replace(/ \d{4}$/, ""), name, value: Number(x.total_outstanding), note: `${x.outstanding_invoices} bills, ${x.shops_with_debt} shops`, href: iso < asOf ? `/dashboard/close-out?from=${iso}&to=${asOf}` : undefined }; })} />
                    <p className="mt-2 text-sm text-vault-muted">{days.length} saved days since {day(first)}. Choose a day to see what changed after it.</p>
                  </div>
                )}
                {prev && <div>
                  <h3 className="text-sm text-vault-muted">Since {day(prev)}</h3>
                  <p className="font-mono text-[1.45rem] font-bold leading-tight tracking-[-0.03em] tabular-nums">{t.change === 0 ? "No change" : signed(t.change ?? 0)}{t.change !== 0 && t.pct !== null && <span className="ml-2 font-vault text-sm font-normal tracking-normal text-vault-muted">{t.pct}%</span>}</p>
                  {moved.length > 0 && <><p className="mb-1 mt-3 text-sm font-semibold">Bills moved between groups</p>
                    <ul className="divide-y divide-hairline text-[0.95rem]">{moved.map((m) => <li key={m.bucket} className="flex min-h-10 items-center justify-between gap-3"><span>{AGEING_BUCKET_LABEL[m.bucket] ?? m.bucket}</span><span className="font-mono font-semibold tabular-nums">{signed(m.change)}</span></li>)}</ul></>}
                </div>}
              </div>
              <div className="mt-4 flex flex-wrap items-start gap-x-8">
              <Disclosure summary="Every saved day" open={Boolean(sp.hist)} className="min-w-0 open:w-full">
              <div className="min-w-0 text-vault-ink">
                <form method="get" action="/dashboard/ageing#history" className="flex flex-wrap items-end gap-2 pb-3">
                  <div className="w-full sm:w-52"><DateField key={sp.hist ?? ""} name="hist" label="Find a day" defaultValue={sp.hist ?? ""} max={asOf} /></div>
                  <button className={secondaryBtn} type="submit">Search</button>
                  {sp.hist && <a className="inline-flex min-h-11 items-center px-2 text-sm font-semibold text-vault-gold hover:text-vault-goldsoft" href="/dashboard/ageing#history">Show every day</a>}
                </form>
                {snapshots.length === 0 ? <p className="border-t border-hairline py-4 text-sm text-vault-muted">No snapshot was saved for that day.</p> : (
                <div className="max-h-[28rem] overflow-auto border-t border-hairline" tabIndex={0} role="region" aria-label="Daily snapshot history">
                  <table className={tableCls}><caption className="sr-only">Daily snapshot history</caption>
                    <thead><tr><th scope="col" className={`${thCls} !pl-0`}>Day</th><th scope="col" className={numTh}>All unpaid</th><th scope="col" className={numTh}>Disputed</th>{["Held (paused)", "Cash waiting", "Bills", "Shops"].map((h) => <th key={h} scope="col" className={`${numTh} hidden sm:table-cell`}>{h}</th>)}</tr></thead>
                    <tbody>{snapshots.map((x:any)=><tr key={x.id}><th scope="row" className={`${tdCls} whitespace-nowrap !pl-0 text-left font-medium`}>{day(x)}</th><td className={`${tdCls} ${moneyCls}`}>{formatTaka(Number(x.total_outstanding))}</td><td className={`${tdCls} ${moneyCls}`}>{formatTaka(Number(x.disputed))}</td><td className={`${tdCls} ${moneyCls} hidden sm:table-cell`}>{formatTaka(Number(x.held ?? 0))}</td><td className={`${tdCls} ${moneyCls} hidden sm:table-cell`}>{formatTaka(Number(x.pending_cash))}</td><td className={`${tdCls} hidden text-right sm:table-cell`}>{x.outstanding_invoices}</td><td className={`${tdCls} hidden text-right sm:table-cell`}>{x.shops_with_debt}</td></tr>)}</tbody></table>
                </div>)}
              </div>
              </Disclosure>
              <Disclosure summary="Promises and problems so far" className="min-w-0 open:w-full"><div className="max-w-md text-vault-ink">
                <Facts rows={[
                  ["Promised, still open (not money)", formatTaka(Number(cur.promised_open))],
                  ["Approved credits (not payments)", formatTaka(Number(cur.approved_credits))],
                  ["Promises kept", `${promisePerf.kept} of ${promisePerf.total}`],
                  ["Broken · expired · open", `${promisePerf.broken} · ${promisePerf.expired} · ${promisePerf.open}`],
                  ...disputeAge.map((d: any): [string, string] => [`Disputes: ${d.status === "OPEN" ? "open" : statusLabel(d.status).toLowerCase()}`,
                    `${d.n}, ${d.oldest_days === null || d.oldest_days === undefined ? "duration unknown" : `longest ${Math.round(Number(d.oldest_days))} day${Math.round(Number(d.oldest_days)) === 1 ? "" : "s"}`}${Number(d.unknown_duration) > 0 ? ` (${d.unknown_duration} unknown)` : ""}`]),
                ]} />
              </div></Disclosure>
              <Disclosure summary="How days are saved" className="max-w-3xl open:w-full"><p>{t.note} Today&apos;s snapshot refreshes on every owner/accountant visit so it reconciles with the live ledger; past days never change. Missed days stay gaps — never fabricated.</p></Disclosure>
              </div>
            </>; })()}
        </section>
      </Page>
    </>
  );
}
