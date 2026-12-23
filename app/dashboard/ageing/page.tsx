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
import { Chip, Disclosure, Facts, Page, PageHeader, secondaryBtn, tableCls, thCls, tdCls, moneyCls, type Tone } from "../kit";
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
  const filtered = Boolean(sp.q || sp.route || sp.sr || sp.status || sp.from || sp.to);
  const COLS = ["outstanding", "verified_paid", "disputed", "held", "in_review", "pending_cash", "pending_credits"] as const;
  const COL_LABEL: Record<(typeof COLS)[number], string> = {
    outstanding: "Outstanding (undisputed)", verified_paid: "Verified paid", disputed: "Disputed", held: "Held (paused — not chased)",
    in_review: "In review", pending_cash: "Cash waiting check", pending_credits: "Credit notes waiting",
  };
  // A column that is ৳0 in every row says nothing, so it is left out.
  const SHOWN = COLS.filter((c) => c === "outstanding" || total[c] !== 0);
  const anyRoute = list.rows.some((r) => r.route_name || r.sr_username);
  const anyPaid = list.rows.some((r) => Number(r.allocated_total) !== 0), anyCredit = list.rows.some((r) => Number(r.credited_total) !== 0);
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
  const shopLink = "font-semibold text-vault-gold hover:text-vault-goldsoft";
  const numTh = `${thCls} !text-right`;
  const tab = (on: boolean) => `inline-flex min-h-11 items-center rounded-lg px-3 text-sm font-semibold sm:min-h-9 ${on ? "bg-accent-soft text-vault-gold" : "text-vault-muted hover:text-vault-ink"}`;
  return (
    <>
      <TopBar section="ageing" hideTitle />
      <Page>
        <PageHeader title="Late bills" sub={`Unpaid money by due date, as of ${formatDateBD(asOf)}`}
          actions={<a className={secondaryBtn} href="/api/export/ledger">Export ledger CSV</a>} />


        <section className="mt-6 min-w-0" aria-labelledby="buckets-h">
          <header className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 border-b border-hairline pb-1.5">
            <h2 id="buckets-h" className="text-[1.1rem] font-bold">How late is the money?</h2>
            <Disclosure summary="What is counted where" className="max-w-3xl">
              <p className="pb-2">Disputed, held (human review, allocation/delivery review, retailer hold, and — for the figures only — the undisputed part of a disputed bill; the whole bill is still paused and nothing on it is chased until a person decides) and historical-review balances are shown separately and are not counted as collectible — but they are included in the totals, never hidden. Cash and credit notes still waiting for a check are shown, not subtracted.</p>
            </Disclosure>
          </header>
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
        </section>

        <section className="mt-10 min-w-0" aria-labelledby="bills-h">
          <header className="flex flex-wrap items-center justify-between gap-2 border-b border-hairline pb-1.5">
            <h2 id="bills-h" className="text-[1.1rem] font-bold">{bucket ? AGEING_BUCKETS.find((b) => b.key === bucket)!.label : "All unpaid bills"} ({list.total})</h2>
            <div className="-mx-1 flex flex-wrap items-center gap-1">
              {bucket && <a className={tab(false)} href={qs({ bucket: undefined, page: undefined })}>Show all</a>}
              <a className={tab(sort === "overdue")} aria-current={sort === "overdue" ? "true" : undefined} href={qs({ sort: "overdue", page: undefined })}>Most overdue first</a>
              <a className={tab(sort === "amount")} aria-current={sort === "amount" ? "true" : undefined} href={qs({ sort: "amount", page: undefined })}>Largest first</a>
            </div>
          </header>
          <details open={filtered || Boolean(dateError)} className="group border-b border-hairline">
            <summary className="flex min-h-11 w-fit cursor-pointer list-none items-center gap-1.5 text-sm font-semibold text-vault-gold hover:text-vault-goldsoft focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-vault-gold [&::-webkit-details-marker]:hidden">Search and filter<span aria-hidden="true" className="transition-transform group-open:rotate-90">›</span></summary>
            <div className="pb-4">
          <form method="get" aria-label="Ageing filters">
            {bucket && <input type="hidden" name="bucket" value={bucket} />}
            {sp.sort && <input type="hidden" name="sort" value={sort} />}
            <div className="grid gap-3 sm:grid-cols-2 lg:max-w-5xl lg:grid-cols-4">
              <label className="text-sm font-medium">Shop or phone<input name="q" defaultValue={sp.q ?? ""} className={inputCls + " mt-1"} /></label>
              <label className="text-sm font-medium">Route
                <select name="route" defaultValue={sp.route ?? ""} className={inputCls + " mt-1"}>
                  <option value="">All routes</option><option value="none">No route</option>
                  {routes.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
                </select>
              </label>
              <label className="text-sm font-medium">SR
                <select name="sr" defaultValue={sp.sr ?? ""} className={inputCls + " mt-1"}>
                  <option value="">All SRs</option>{srs.map((u) => <option key={u.id} value={u.id}>{u.username}</option>)}
                </select>
              </label>
              <label className="text-sm font-medium">Status
                <select name="status" defaultValue={sp.status ?? ""} className={inputCls + " mt-1"}>
                  <option value="">All unpaid</option><option value="OPEN">Open only</option>
                  <option value="DISPUTED">Disputed only</option><option value="HISTORICAL_REVIEW">Historical review</option><option value="ALLOCATION_REVIEW">Allocation review (held)</option><option value="DELIVERY_REVIEW">Delivery review (held)</option><option value="RETAILER_HOLD">Retailer hold (held)</option>
                </select>
              </label>
            </div>
            <div className="mt-3">
              <DateRange key={`${sp.from}_${sp.to}`} from={sp.from ?? ""} to={sp.to ?? ""} today={asOf} idPrefix="due" fromLabel="Due from" toLabel="Due to">
                <button className={secondaryBtn} type="submit">Apply</button>
                {filtered && <a className="inline-flex min-h-11 items-center px-2 text-sm font-semibold text-vault-gold hover:text-vault-goldsoft" href="/dashboard/ageing">Clear</a>}
              </DateRange>
            </div>
          </form>
            </div>
          </details>
          {dateError && <p role="alert" className="mt-3 rounded-lg border border-[#f0c1ba] bg-[#fdf1ef] px-3 py-2 text-sm text-[#7c1f15]">{dateError}</p>}
          {list.rows.length === 0 ? <p className="py-4 text-sm text-vault-muted">No unpaid invoices match.</p> : (
            <>
            <ul className="divide-y divide-hairline sm:hidden">
              {list.rows.map((r) => {
                const owed = Number(r.amount) - Number(r.allocated_total) - Number(r.credited_total);
                const [st, tone] = statusOf(r);
                const parts = [Number(r.allocated_total) > 0 && `paid ${formatTaka(Number(r.allocated_total))}`, Number(r.credited_total) > 0 && `credits ${formatTaka(Number(r.credited_total))}`].filter(Boolean);
                return (
                  <li key={r.id} className="flex items-start justify-between gap-3 py-2.5 text-[0.95rem]">
                    <div className="min-w-0">
                      <a className={`inline-flex min-h-11 items-center ${shopLink} [overflow-wrap:anywhere]`} href={`/dashboard/shops/${r.shop_id}`}>{r.shop_name}</a>
                      <p className="text-xs text-vault-muted">{r.number} · due {formatDateBD(String(r.due_date).slice(0, 10))}{r.sr_username ? ` · ${r.sr_username}` : ""}</p>
                      {parts.length > 0 && <p className="text-xs text-vault-muted">Of {formatTaka(Number(r.amount))}: {parts.join(", ")}</p>}
                      {waiting(r) && <p className="text-xs text-vault-muted">{waiting(r)}</p>}
                      {tone !== "muted" && <p className="mt-1"><Chip tone={tone}>{st}</Chip></p>}
                    </div>
                    <p className="shrink-0 pt-2.5 text-right"><span className="sr-only">Still owed </span><b className="font-semibold tabular-nums">{formatTaka(owed)}</b><span className="block text-xs text-vault-muted">{late(Number(r.days_overdue))}</span></p>
                  </li>
                );
              })}
            </ul>
            <div className="hidden overflow-x-auto sm:block">
              <table className={`${tableCls}`}>
                <caption className="sr-only">Unpaid bills with due date, amounts and status</caption>
                <thead><tr><th scope="col" className={`${thCls} !pr-2.5 !pl-0`}>Shop</th><th scope="col" className={`${thCls} !px-2.5`}>Bill</th>{anyRoute && <th scope="col" className={`${thCls} !px-2.5`}>Route and SR</th>}<th scope="col" className={`${thCls} !px-2.5`}>Due</th><th scope="col" className={`${numTh} !px-2.5`}>Days late</th><th scope="col" className={`${numTh} !px-2.5`}>Bill amount</th>{anyPaid && <th scope="col" className={`${numTh} !px-2.5`}>Paid (verified)</th>}{anyCredit && <th scope="col" className={`${numTh} !px-2.5`}>Credits</th>}<th scope="col" className={`${numTh} !px-2.5`}>Still owed</th><th scope="col" className={`${thCls} !pr-2.5 !pl-5`}>Status</th></tr></thead>
                <tbody>
                  {list.rows.map((r) => {
                    const owed = Number(r.amount) - Number(r.allocated_total) - Number(r.credited_total);
                    const [st, tone] = statusOf(r);
                    return (
                      <tr key={r.id} className="hover:bg-[#f7f9f8]">
                        <td className={`${tdCls} !pr-2.5 !pl-0`}><a className={shopLink} href={`/dashboard/shops/${r.shop_id}`}>{r.shop_name}</a>{r.credit_limit !== null && Number(r.credit_limit) > 0 ? <span className="block text-xs text-vault-muted">limit {formatTaka(Number(r.credit_limit))}</span> : null}</td>
                        <td className={`${tdCls} !px-2.5 whitespace-nowrap`}>{r.number}</td>{anyRoute && <td className={`${tdCls} !px-2.5 whitespace-nowrap text-xs leading-5 text-vault-muted`}>{[r.route_name, r.sr_username].filter(Boolean).join(" · ") || "—"}</td>}
                        <td className={`${tdCls} !px-2.5 whitespace-nowrap`}>{formatDateBD(String(r.due_date).slice(0, 10))}</td><td className={`${tdCls} !px-2.5 text-right`}>{Number(r.days_overdue) > 0 ? Number(r.days_overdue) : "—"}</td>
                        <td className={`${tdCls} !px-2.5 ${moneyCls}`}>{formatTaka(Number(r.amount))}</td>{anyPaid && <td className={`${tdCls} !px-2.5 ${moneyCls} ${zero(Number(r.allocated_total))}`}>{formatTaka(Number(r.allocated_total))}</td>}
                        {anyCredit && <td className={`${tdCls} !px-2.5 ${moneyCls} ${zero(Number(r.credited_total))}`}>{formatTaka(Number(r.credited_total))}</td>}<td className={`${tdCls} !px-2.5 ${moneyCls} font-semibold`}>{formatTaka(owed)}</td>
                        <td className={`${tdCls} !pr-2.5 !pl-5`}>{tone === "muted" ? <span className="text-vault-muted">{st}</span> : <Chip tone={tone}>{st}</Chip>}
                          {waiting(r) && <span className="block text-xs text-vault-muted">{waiting(r)}</span>}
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
              {page > 1 && <a className={`inline-flex min-h-11 items-center ${shopLink}`} href={qs({ page: String(page - 1) })}>Previous</a>}
              {page < pages && <a className={`inline-flex min-h-11 items-center ${shopLink}`} href={qs({ page: String(page + 1) })}>Next</a>}
            </nav>
          )}
        </section>

        <section id="history" className="mt-10 min-w-0 scroll-mt-4" aria-labelledby="history-h">
          <header className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 border-b border-hairline pb-1.5">
            <h2 id="history-h" className="text-[1.1rem] font-bold">Day by day</h2>
            <Disclosure summary="How days are saved" className="max-w-3xl"><p className="pb-2">Today&apos;s snapshot refreshes on every owner/accountant visit so it reconciles with the live ledger; past days never change. Missed days stay gaps — never fabricated.</p></Disclosure>
          </header>
          {latest.length === 0 ? <p className="py-4 text-sm text-vault-muted">No snapshots yet. One is captured on owner/accountant visits, and history builds from today.</p> : (() => {
            const cur = latest[0], prev = latest[1] ?? null;
            const norm = (x:any)=>({business_date:String(x.business_date).slice(0,10),total_outstanding:Number(x.total_outstanding),buckets:x.buckets,disputed:Number(x.disputed),in_review:Number(x.in_review),pending_cash:Number(x.pending_cash),pending_credits:Number(x.pending_credits),verified_allocated:Number(x.verified_allocated)});
            const t = trend(norm(cur), prev ? norm(prev) : null);
            const signed = (v: number) => `${v > 0 ? "+" : v < 0 ? "−" : ""}${formatTaka(Math.abs(v))}`;
            const moved = prev ? ageingMovement(norm(cur), norm(prev)).filter((m) => m.change !== 0) : [];
            const day = (x: any) => formatDateBD(String(x.business_date).slice(0, 10));
            return <div className="grid lg:grid-cols-[minmax(0,22rem)_minmax(0,1fr)]">
              <div className="border-b border-hairline py-4 lg:border-b-0 lg:border-r lg:pr-6">
                <p className="text-xs text-vault-muted">All unpaid money, {day(cur)}</p>
                <p className="mt-0.5 text-xl font-semibold tabular-nums">{formatTaka(Number(cur.total_outstanding))}</p>
                <p className="mb-3 mt-0.5 text-xs text-vault-muted">{prev ? <>{signed(t.change ?? 0)}{t.pct !== null ? ` (${t.pct}%)` : ""} since {day(prev)}. </> : null}{t.note}</p>
                <Facts rows={[
                  ["Promised, still open (not money)", formatTaka(Number(cur.promised_open))],
                  ["Approved credits (not payments)", formatTaka(Number(cur.approved_credits))],
                  ["Promises kept", `${promisePerf.kept} of ${promisePerf.total}`],
                  ["Broken · expired · open", `${promisePerf.broken} · ${promisePerf.expired} · ${promisePerf.open}`],
                  ...disputeAge.map((d: any): [string, string] => [`Disputes: ${d.status === "OPEN" ? "open" : statusLabel(d.status).toLowerCase()}`,
                    `${d.n}, ${d.oldest_days === null || d.oldest_days === undefined ? "duration unknown" : `longest ${Math.round(Number(d.oldest_days))} day${Math.round(Number(d.oldest_days)) === 1 ? "" : "s"}`}${Number(d.unknown_duration) > 0 ? ` (${d.unknown_duration} unknown)` : ""}`]),
                ]} />
                {moved.length > 0 && <div className="mt-3 border-t border-hairline pt-3"><h3 className="mb-1.5 text-[0.8rem] font-semibold">Moved since {day(prev)}</h3>
                  <Facts rows={moved.map((m): [string, string] => [AGEING_BUCKET_LABEL[m.bucket] ?? m.bucket, signed(m.change)])} /></div>}
              </div>
              <div className="min-w-0">
                <form method="get" action="/dashboard/ageing#history" className="flex flex-wrap items-end gap-2 py-3 lg:pl-6">
                  <div className="w-full sm:w-52"><DateField key={sp.hist ?? ""} name="hist" label="Find a day" defaultValue={sp.hist ?? ""} max={asOf} /></div>
                  <button className={secondaryBtn} type="submit">Search</button>
                  {sp.hist && <a className="inline-flex min-h-11 items-center px-2 text-sm font-semibold text-vault-gold hover:text-vault-goldsoft" href="/dashboard/ageing#history">Show every day</a>}
                </form>
                {snapshots.length === 0 ? <p className="border-t border-hairline px-4 py-4 text-sm text-vault-muted">No snapshot was saved for that day.</p> : (
                <div className="max-h-[28rem] overflow-auto lg:ml-6 border-t border-hairline" tabIndex={0} role="region" aria-label="Daily snapshot history">
                  <table className={tableCls}><caption className="sr-only">Daily snapshot history</caption>
                    <thead><tr><th scope="col" className={`${thCls} !pl-0`}>Day</th><th scope="col" className={numTh}>All unpaid</th><th scope="col" className={numTh}>Disputed</th>{["Held (paused)", "Cash waiting", "Bills", "Shops"].map((h) => <th key={h} scope="col" className={`${numTh} hidden sm:table-cell`}>{h}</th>)}</tr></thead>
                    <tbody>{snapshots.map((x:any)=><tr key={x.id}><th scope="row" className={`${tdCls} whitespace-nowrap !pl-0 text-left font-medium`}>{day(x)}</th><td className={`${tdCls} ${moneyCls}`}>{formatTaka(Number(x.total_outstanding))}</td><td className={`${tdCls} ${moneyCls}`}>{formatTaka(Number(x.disputed))}</td><td className={`${tdCls} ${moneyCls} hidden sm:table-cell`}>{formatTaka(Number(x.held ?? 0))}</td><td className={`${tdCls} ${moneyCls} hidden sm:table-cell`}>{formatTaka(Number(x.pending_cash))}</td><td className={`${tdCls} hidden text-right sm:table-cell`}>{x.outstanding_invoices}</td><td className={`${tdCls} hidden text-right sm:table-cell`}>{x.shops_with_debt}</td></tr>)}</tbody></table>
                </div>)}
              </div>
            </div>; })()}
        </section>
      </Page>
    </>
  );
}
