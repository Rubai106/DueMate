import { ageingInvoices, ageingReport, AGEING_BUCKETS, listRoutes, listUsers, type AgeingBucket } from "@/lib/db";
import { statusLabel } from "@/lib/dispute-labels";
import { cardCls, Kicker, TopBar } from "../ui";
import { dashboardSession } from "../tenant";
import { captureSnapshot, listSnapshots, promisePerformance, disputeAgeing, periodSources } from "@/lib/intelligence-db";
import { trend, ageingMovement, explainChange, AGEING_BUCKET_LABEL } from "@/lib/intelligence";
import { canExport, canViewOfficeReports } from "@/lib/roles";
import { formatTaka } from "@/lib/format";
import { inputCls, ghostBtn } from "@/lib/ui";
import { dhakaToday } from "@/lib/api-helpers";
import { isRealCalendarDate } from "@/lib/importRows";
import { Disclosure } from "../kit";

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
  if (!canViewOfficeReports(role)) return (<><TopBar section="ageing" /><p className="m-7 rounded-md border border-hairline bg-vault-panel px-4 py-3 text-sm">Only the owner or an accountant can open Overdue ageing.</p></>);
  if (canExport(role)) { try { await captureSnapshot(distributorId, dhakaToday(), "opportunistic", { refresh: true }); } catch {} }
  const snapshots = await listSnapshots(distributorId, 50, 0, sp.hist ?? "");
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
    ? `Due from (${dueFrom}) is after due to (${dueTo}) - swap the dates to see results.` : null;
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
  return (
    <>
      <TopBar section="ageing" />
      <div className="px-5 pb-24 pt-6 min-[901px]:px-7 min-[901px]:pt-[26px]">
        <section className={cardCls} aria-label="Ageing filters">
          <Kicker>Overdue ageing · as of {asOf} (Dhaka)</Kicker>
          <h2 className="mt-2 font-vault text-[1.15rem] font-semibold">How late is the money?</h2>
          {dateError && <p role="alert" className="mt-2 rounded-lg border border-red-400/50 px-3 py-2 text-sm text-[#b3261e]">{dateError}</p>}
          <p className="mt-1 text-sm text-vault-muted">Grouped by each invoice&apos;s due date. Disputed, held and review balances are shown separately — included in the totals, never hidden.</p>
          <Disclosure summary="What is counted where" className="mt-1">
                      <p className="max-w-3xl">Grouped by each invoice&apos;s due date. Disputed, held (human review, allocation/delivery review, retailer hold, and — for the figures only — the undisputed part of a disputed bill; the whole bill is still paused and nothing on it is chased until a person decides) and historical-review balances are shown separately and are not counted as collectible — but they are included in the totals, never hidden. Cash and credit notes still waiting for a check are shown, not subtracted.</p>
          </Disclosure>
          <form className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-4" method="get">
            <label className="text-sm">Shop or phone<input name="q" defaultValue={sp.q ?? ""} className={inputCls + " mt-1"} /></label>
            <label className="text-sm">Route
              <select name="route" defaultValue={sp.route ?? ""} className={inputCls + " mt-1"}>
                <option value="">All routes</option><option value="none">No route</option>
                {routes.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
              </select>
            </label>
            <label className="text-sm">SR
              <select name="sr" defaultValue={sp.sr ?? ""} className={inputCls + " mt-1"}>
                <option value="">All SRs</option>{srs.map((u) => <option key={u.id} value={u.id}>{u.username}</option>)}
              </select>
            </label>
            <label className="text-sm">Status
              <select name="status" defaultValue={sp.status ?? ""} className={inputCls + " mt-1"}>
                <option value="">Open + disputed + review + held</option><option value="OPEN">Open only</option>
                <option value="DISPUTED">Disputed only</option><option value="HISTORICAL_REVIEW">Historical review</option><option value="ALLOCATION_REVIEW">Allocation review (held)</option><option value="DELIVERY_REVIEW">Delivery review (held)</option><option value="RETAILER_HOLD">Retailer hold (held)</option>
              </select>
            </label>
            <label className="text-sm">Due from (yyyy-mm-dd)<input name="from" defaultValue={sp.from ?? ""} placeholder="2026-11-01" className={inputCls + " mt-1"} /></label>
            <label className="text-sm">Due to (yyyy-mm-dd)<input name="to" defaultValue={sp.to ?? ""} placeholder="2026-12-31" className={inputCls + " mt-1"} /></label>
            <div className="flex items-end gap-2">
              <button className={ghostBtn} type="submit">Apply</button>
              <a className="text-sm font-semibold text-vault-gold hover:text-vault-goldsoft" href="/dashboard/ageing">Clear</a>
            </div>
          </form>
        </section>

        <section className={cardCls + " mt-6"} aria-label="Ageing buckets">
          {/* Mobile: one stacked card per bucket so every amount is visible
              at 390px; the wide table returns from sm up. */}
          <ul className="grid gap-3 sm:hidden">
            {AGEING_BUCKETS.map((b) => {
              const r = summary.find((x) => x.bucket === b.key)!;
              const rows: [string, string][] = [["Outstanding (undisputed)", formatTaka(r.outstanding)], ["Verified paid", formatTaka(r.verified_paid)], ["Disputed", formatTaka(r.disputed)], ["Held (paused — not chased)", formatTaka(r.held)], ["In review", formatTaka(r.in_review)], ["Cash waiting check", formatTaka(r.pending_cash)], ["Credit notes waiting", formatTaka(r.pending_credits)]];
              return (
                <li key={b.key} className="rounded-md border border-hairline p-3">
                  <a className="font-semibold text-vault-gold hover:text-vault-goldsoft" href={qs({ bucket: b.key, page: undefined })}>{b.label}</a>
                  <span className="text-xs text-vault-muted"> · {r.shops} shops · {r.invoices} invoices</span>
                  <dl className="mt-2 grid grid-cols-[1fr_auto] gap-x-3 text-sm">
                    {rows.map(([label, v]) => (<div key={label} className="contents"><dt className="text-vault-muted">{label}</dt><dd className="whitespace-nowrap text-right font-mono tabular-nums">{v}</dd></div>))}
                  </dl>
                </li>
              );
            })}
            <li className="rounded-md border border-hairline p-3 font-semibold">Total · {total.invoices} invoices
              <dl className="mt-2 grid grid-cols-[1fr_auto] gap-x-3 text-sm font-normal">
                {([["Outstanding (undisputed)", total.outstanding], ["Verified paid", total.verified_paid], ["Disputed", total.disputed], ["Held (paused — not chased)", total.held], ["In review", total.in_review], ["Cash waiting check", total.pending_cash], ["Credit notes waiting", total.pending_credits]] as [string, number][]).map(([label, v]) => (<div key={label} className="contents"><dt className="text-vault-muted">{label}</dt><dd className="whitespace-nowrap text-right font-mono tabular-nums">{formatTaka(v)}</dd></div>))}
              </dl>
            </li>
          </ul>
          <div className="hidden overflow-x-auto sm:block">
          <table data-numeric="true" className="w-full min-w-[860px] text-sm">
            <caption className="sr-only">Outstanding by days overdue</caption>
            <thead className="text-left text-xs text-vault-muted">
              <tr><th className="py-2">Bucket</th><th>Shops</th><th>Invoices</th><th>Outstanding (undisputed)</th><th>Verified paid</th><th>Disputed</th><th>Held (paused — not chased)</th><th>In review</th><th>Cash waiting check</th><th>Credit notes waiting</th></tr>
            </thead>
            <tbody>
              {AGEING_BUCKETS.map((b) => {
                const r = summary.find((x) => x.bucket === b.key)!;
                return (
                  <tr key={b.key} className={`border-t border-hairline ${bucket === b.key ? "bg-black/[0.03]" : ""}`}>
                    <th scope="row" className="py-2 text-left font-medium"><a className="font-semibold text-vault-gold hover:text-vault-goldsoft" href={qs({ bucket: b.key, page: undefined })}>{b.label}</a></th>
                    <td>{r.shops}</td><td>{r.invoices}</td><td className="font-mono">{formatTaka(r.outstanding)}</td>
                    <td className="font-mono">{formatTaka(r.verified_paid)}</td><td className="font-mono">{formatTaka(r.disputed)}</td><td className="font-mono">{formatTaka(r.held)}</td><td className="font-mono">{formatTaka(r.in_review)}</td>
                    <td className="font-mono">{formatTaka(r.pending_cash)}</td><td className="font-mono">{formatTaka(r.pending_credits)}</td>
                  </tr>
                );
              })}
              <tr className="border-t border-hairline font-semibold">
                <th scope="row" className="py-2 text-left">Total</th><td>—</td><td>{total.invoices}</td><td className="font-mono">{formatTaka(total.outstanding)}</td>
                <td className="font-mono">{formatTaka(total.verified_paid)}</td><td className="font-mono">{formatTaka(total.disputed)}</td><td className="font-mono">{formatTaka(total.held)}</td><td className="font-mono">{formatTaka(total.in_review)}</td>
                <td className="font-mono">{formatTaka(total.pending_cash)}</td><td className="font-mono">{formatTaka(total.pending_credits)}</td>
              </tr>
            </tbody>
          </table>
          </div>
          <p className="mt-3 text-xs text-vault-muted">Today&apos;s snapshot refreshes on every owner/accountant visit so it reconciles with the live ledger; past days never change. Missed days stay gaps — never fabricated.</p>
        </section>


        <section className={cardCls + " mt-6"} aria-label="Historical receivables intelligence">
          <Kicker>Historical receivables intelligence</Kicker>
          {snapshots.length === 0 ? <p className="mt-2 text-sm text-vault-muted">No snapshots yet. One is captured on owner/accountant visits; history builds from today, gaps shown honestly.</p> : (() => {
            const cur = snapshots[0], prev = snapshots[1] ?? null;
            const norm = (x:any)=>({business_date:String(x.business_date).slice(0,10),total_outstanding:Number(x.total_outstanding),buckets:x.buckets,disputed:Number(x.disputed),in_review:Number(x.in_review),pending_cash:Number(x.pending_cash),pending_credits:Number(x.pending_credits),verified_allocated:Number(x.verified_allocated)});
            const t = trend(norm(cur), prev ? norm(prev) : null);
            return <div className="mt-2 text-sm">
              <p>Current outstanding <strong>{formatTaka(Number(cur.total_outstanding))}</strong> (snapshot {String(cur.business_date).slice(0,10)}, refreshed today){prev ? <> vs {formatTaka(Number(prev.total_outstanding))} ({String(prev.business_date).slice(0,10)}): change {formatTaka(t.change ?? 0)}{t.pct !== null ? ` (${t.pct}%)` : ""}</> : " — no earlier snapshot"}. {t.note}</p>
              <p className="mt-1">Collection quality: verified allocated {formatTaka(Number(cur.verified_allocated))} · pending cash {formatTaka(Number(cur.pending_cash))} (not collected) · promised open {formatTaka(Number(cur.promised_open))} (not money) · approved credits {formatTaka(Number(cur.approved_credits))} (debt reduction, not payment) · disputed {formatTaka(Number(cur.disputed))} · held (paused) {formatTaka(Number(cur.held ?? 0))} · in review {formatTaka(Number(cur.in_review))}</p>
              {prev && <p className="mt-1">Ageing movement: {ageingMovement(norm(cur), norm(prev)).map(m=>`${AGEING_BUCKET_LABEL[m.bucket] ?? m.bucket} ${formatTaka(m.change)}`).join(" · ")}</p>}
              <p className="mt-1">Promise performance: kept {promisePerf.kept}, broken {promisePerf.broken}, expired {promisePerf.expired}, open {promisePerf.open} (denominator {promisePerf.total}).</p>
              <p className="mt-1">Disputes: {disputeAge.map((d:any)=>`${statusLabel(d.status)}: ${d.n}, ${d.oldest_days===null||d.oldest_days===undefined?"duration unknown":`oldest ${Math.round(Number(d.oldest_days))}d`}${Number(d.unknown_duration)>0?` (${d.unknown_duration} unknown duration)`:""}`).join(" · ") || "none"}</p>
              <form method="get" className="mt-3"><label className="text-sm">Search history (date) <input name="hist" defaultValue={sp.hist ?? ""} className={inputCls} /></label> <button className={ghostBtn} type="submit">Search</button></form>
              <div className="mt-2 overflow-x-auto"><table data-numeric="true" className="w-full text-sm"><caption className="sr-only">Daily snapshot history</caption>
              <thead className="text-left text-xs text-vault-muted"><tr><th className="py-2">Date</th><th>Outstanding (all non-settled)</th><th>Disputed</th><th className="hidden sm:table-cell">Held (paused)</th><th className="hidden sm:table-cell">Pending cash</th><th className="hidden sm:table-cell">Invoices</th><th className="hidden sm:table-cell">Shops</th></tr></thead>
              <tbody>{snapshots.map((x:any)=><tr key={x.id} className="border-t border-hairline"><td className="py-1">{String(x.business_date).slice(0,10)}</td><td className="font-mono">{formatTaka(Number(x.total_outstanding))}</td><td className="font-mono">{formatTaka(Number(x.disputed))}</td><td className="hidden font-mono sm:table-cell">{formatTaka(Number(x.held ?? 0))}</td><td className="hidden font-mono sm:table-cell">{formatTaka(Number(x.pending_cash))}</td><td className="hidden sm:table-cell">{x.outstanding_invoices}</td><td className="hidden sm:table-cell">{x.shops_with_debt}</td></tr>)}</tbody></table></div>
            </div>; })()}
        </section>
        <section className={cardCls + " mt-6"} aria-label="Invoices">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="font-vault text-[1.05rem] font-semibold">{bucket ? AGEING_BUCKETS.find((b) => b.key === bucket)!.label : "All unpaid invoices"} · {list.total}</h2>
            <div className="flex flex-wrap gap-3 text-sm">
              <a className={sort === "overdue" ? "font-semibold text-vault-gold" : "text-vault-gold hover:text-vault-goldsoft"} href={qs({ sort: "overdue", page: undefined })}>Most overdue first</a>
              <a className={sort === "amount" ? "font-semibold text-vault-gold" : "text-vault-gold hover:text-vault-goldsoft"} href={qs({ sort: "amount", page: undefined })}>Largest first</a>
              {bucket && <a className="font-semibold text-vault-gold hover:text-vault-goldsoft" href={qs({ bucket: undefined, page: undefined })}>All buckets</a>}
              <a className="font-semibold text-vault-gold hover:text-vault-goldsoft" href="/api/export/ledger">Export ledger CSV</a>
            </div>
          </div>
          {list.rows.length === 0 ? <p className="mt-3 text-sm text-vault-muted">No unpaid invoices match.</p> : (
            <>
            <ul className="mt-3 grid gap-3 sm:hidden">
              {list.rows.map((r) => {
                const owed = Number(r.amount) - Number(r.allocated_total) - Number(r.credited_total);
                return (
                  <li key={r.id} className="rounded-md border border-hairline p-3 text-sm">
                    <a className="font-semibold text-vault-gold hover:text-vault-goldsoft" href={`/dashboard/shops/${r.shop_id}`}>{r.shop_name}</a>
                    <span className="text-vault-muted"> · {r.number} · due {String(r.due_date).slice(0, 10)} · {Number(r.days_overdue)} day{Number(r.days_overdue) === 1 ? "" : "s"} late</span>
                    <dl className="mt-2 grid grid-cols-[1fr_auto] gap-x-3">
                      <dt className="text-vault-muted">Still owed</dt><dd className="whitespace-nowrap text-right font-mono font-semibold tabular-nums">{formatTaka(owed)}</dd>
                      <dt className="text-vault-muted">Invoice amount</dt><dd className="whitespace-nowrap text-right font-mono tabular-nums">{formatTaka(Number(r.amount))}</dd>
                      <dt className="text-vault-muted">Paid (verified)</dt><dd className="whitespace-nowrap text-right font-mono tabular-nums">{formatTaka(Number(r.allocated_total))}</dd>
                      <dt className="text-vault-muted">Credits</dt><dd className="whitespace-nowrap text-right font-mono tabular-nums">{formatTaka(Number(r.credited_total))}</dd>
                    </dl>
                    <p className="mt-1 text-xs text-vault-muted">{r.status === "DISPUTED" ? "Disputed — not chased" : r.human_help ? "Held — human review" : r.status === "OPEN" ? "Open" : r.status === "HISTORICAL_REVIEW" ? "Needs review" : "Held / in review"}{r.route_name ? ` · ${r.route_name}` : ""}{r.sr_username ? ` · ${r.sr_username}` : ""}</p>
                  </li>
                );
              })}
            </ul>
            <div className="mt-3 hidden overflow-x-auto sm:block">
              <table data-numeric="true" className="w-full min-w-[820px] text-sm">
                <thead className="text-left text-xs text-vault-muted"><tr><th className="py-2">Shop</th><th>Invoice</th><th>Route / SR</th><th>Due</th><th>Days late</th><th>Invoice amount</th><th>Paid (verified)</th><th>Credits</th><th>Still owed</th><th>Status</th></tr></thead>
                <tbody>
                  {list.rows.map((r) => {
                    const owed = Number(r.amount) - Number(r.allocated_total) - Number(r.credited_total);
                    return (
                      <tr key={r.id} className="border-t border-hairline">
                        <td className="py-2"><a className="font-semibold text-vault-gold hover:text-vault-goldsoft" href={`/dashboard/shops/${r.shop_id}`}>{r.shop_name}</a>{r.credit_limit !== null && Number(r.credit_limit) > 0 ? <span className="block text-xs text-vault-muted">limit {formatTaka(Number(r.credit_limit))}</span> : null}</td>
                        <td>{r.number}</td><td>{r.route_name ?? "—"}{r.sr_username ? ` · ${r.sr_username}` : ""}</td>
                        <td>{String(r.due_date).slice(0, 10)}</td><td>{Number(r.days_overdue)}</td>
                        <td className="font-mono">{formatTaka(Number(r.amount))}</td><td className="font-mono">{formatTaka(Number(r.allocated_total))}</td>
                        <td className="font-mono">{formatTaka(Number(r.credited_total))}</td><td className="font-mono font-semibold">{formatTaka(owed)}</td>
                        <td>{r.status === "DISPUTED" ? "Disputed — not chased" : r.human_help ? "Held — human review" : r.status === "HISTORICAL_REVIEW" ? "Needs review" : r.status === "ALLOCATION_REVIEW" ? "Held — allocation review" : r.status === "DELIVERY_REVIEW" ? "Held — delivery review" : r.status === "RETAILER_HOLD" ? "Held — retailer hold" : "Open"}
                          {Number(r.pending_declarations) > 0 && <span className="block text-xs text-vault-muted">{formatTaka(Number(r.pending_declarations))} cash waiting check</span>}
                          {Number(r.pending_adjustments) > 0 && <span className="block text-xs text-vault-muted">{formatTaka(Number(r.pending_adjustments))} credit note waiting</span>}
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
            <nav className="mt-3 flex gap-3 text-sm" aria-label="Pages">
              {page > 1 && <a className="font-semibold text-vault-gold hover:text-vault-goldsoft" href={qs({ page: String(page - 1) })}>Previous</a>}
              <span>Page {page} of {pages}</span>
              {page < pages && <a className="font-semibold text-vault-gold hover:text-vault-goldsoft" href={qs({ page: String(page + 1) })}>Next</a>}
            </nav>
          )}
        </section>
      </div>
    </>
  );
}
