import { ageingInvoices, ageingReport, AGEING_BUCKETS, listRoutes, listUsers, type AgeingBucket } from "@/lib/db";
import { cardCls, Kicker, TopBar } from "../ui";
import { dashboardDistributorId } from "../tenant";
import { formatTaka } from "@/lib/format";
import { inputCls, ghostBtn } from "@/lib/ui";
import { dhakaToday } from "@/lib/api-helpers";
import { isRealCalendarDate } from "@/lib/importRows";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

// v0.22.0 — overdue ageing by DUE DATE (never by invoice creation date).
// Undisputed outstanding, disputed, in-review, pending cash and pending
// credit notes each have their own column, so nothing unverified is
// subtracted and nothing disputed is chased as if it were owed.
type SP = Promise<Record<string, string | undefined>>;
export default async function AgeingPage({ searchParams }: { searchParams: SP }) {
  const sp = await searchParams;
  const distributorId = await dashboardDistributorId();
  const asOf = dhakaToday();
  const routeId = sp.route === "none" ? ("none" as const) : Number(sp.route) > 0 ? Number(sp.route) : undefined;
  const srUserId = Number(sp.sr) > 0 ? Number(sp.sr) : undefined;
  const shopQuery = (sp.q ?? "").trim().slice(0, 80) || undefined;
  const bucket = AGEING_BUCKETS.some((b) => b.key === sp.bucket) ? (sp.bucket as AgeingBucket) : undefined;
  const status = ["OPEN", "DISPUTED", "HISTORICAL_REVIEW"].includes(sp.status ?? "") ? sp.status : undefined;
  const sort = sp.sort === "amount" ? "amount" : "overdue";
  const page = Math.max(1, Number(sp.page) || 1);
  const dueFrom = isRealCalendarDate(sp.from ?? "") ? sp.from : undefined;
  const dueTo = isRealCalendarDate(sp.to ?? "") ? sp.to : undefined;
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
    in_review: a.in_review + r.in_review, verified_paid: a.verified_paid + r.verified_paid, pending_cash: a.pending_cash + r.pending_cash, pending_credits: a.pending_credits + r.pending_credits,
  }), { shops: 0, invoices: 0, outstanding: 0, disputed: 0, in_review: 0, verified_paid: 0, pending_cash: 0, pending_credits: 0 });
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
          <p className="mt-1 max-w-3xl text-sm text-vault-muted">Grouped by each invoice&apos;s due date. Disputed balances and invoices under historical review are shown separately and are not counted as collectible. Cash and credit notes still waiting for a check are shown, not subtracted.</p>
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
                <option value="">Open + disputed + review</option><option value="OPEN">Open only</option>
                <option value="DISPUTED">Disputed only</option><option value="HISTORICAL_REVIEW">Historical review</option>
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

        <section className={cardCls + " mt-6 overflow-x-auto"} aria-label="Ageing buckets">
          <table className="w-full min-w-[860px] text-sm">
            <caption className="sr-only">Outstanding by days overdue</caption>
            <thead className="text-left text-xs text-vault-muted">
              <tr><th className="py-2">Bucket</th><th>Shops</th><th>Invoices</th><th>Outstanding (undisputed)</th><th>Verified paid</th><th>Disputed</th><th>In review</th><th>Cash waiting check</th><th>Credit notes waiting</th></tr>
            </thead>
            <tbody>
              {AGEING_BUCKETS.map((b) => {
                const r = summary.find((x) => x.bucket === b.key)!;
                return (
                  <tr key={b.key} className={`border-t border-white/10 ${bucket === b.key ? "bg-white/5" : ""}`}>
                    <th scope="row" className="py-2 text-left font-medium"><a className="font-semibold text-vault-gold hover:text-vault-goldsoft" href={qs({ bucket: b.key, page: undefined })}>{b.label}</a></th>
                    <td>{r.shops}</td><td>{r.invoices}</td><td className="font-mono">{formatTaka(r.outstanding)}</td>
                    <td className="font-mono">{formatTaka(r.verified_paid)}</td><td className="font-mono">{formatTaka(r.disputed)}</td><td className="font-mono">{formatTaka(r.in_review)}</td>
                    <td className="font-mono">{formatTaka(r.pending_cash)}</td><td className="font-mono">{formatTaka(r.pending_credits)}</td>
                  </tr>
                );
              })}
              <tr className="border-t border-white/30 font-semibold">
                <th scope="row" className="py-2 text-left">Total</th><td>—</td><td>{total.invoices}</td><td className="font-mono">{formatTaka(total.outstanding)}</td>
                <td className="font-mono">{formatTaka(total.verified_paid)}</td><td className="font-mono">{formatTaka(total.disputed)}</td><td className="font-mono">{formatTaka(total.in_review)}</td>
                <td className="font-mono">{formatTaka(total.pending_cash)}</td><td className="font-mono">{formatTaka(total.pending_credits)}</td>
              </tr>
            </tbody>
          </table>
          <p className="mt-3 text-xs text-vault-muted">Change against an earlier period is not shown: DueMate does not yet keep daily balance snapshots, so a past ageing cannot be reconstructed truthfully.</p>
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
            <div className="mt-3 overflow-x-auto">
              <table className="w-full min-w-[820px] text-sm">
                <thead className="text-left text-xs text-vault-muted"><tr><th className="py-2">Shop</th><th>Invoice</th><th>Route / SR</th><th>Due</th><th>Days late</th><th>Invoice amount</th><th>Paid (verified)</th><th>Credits</th><th>Still owed</th><th>Status</th></tr></thead>
                <tbody>
                  {list.rows.map((r) => {
                    const owed = Number(r.amount) - Number(r.allocated_total) - Number(r.credited_total);
                    return (
                      <tr key={r.id} className="border-t border-white/10">
                        <td className="py-2">{r.shop_name}{r.credit_limit !== null && Number(r.credit_limit) > 0 ? <span className="block text-xs text-vault-muted">limit {formatTaka(Number(r.credit_limit))}</span> : null}</td>
                        <td>{r.number}</td><td>{r.route_name ?? "—"}{r.sr_username ? ` · ${r.sr_username}` : ""}</td>
                        <td>{String(r.due_date).slice(0, 10)}</td><td>{Number(r.days_overdue)}</td>
                        <td className="font-mono">{formatTaka(Number(r.amount))}</td><td className="font-mono">{formatTaka(Number(r.allocated_total))}</td>
                        <td className="font-mono">{formatTaka(Number(r.credited_total))}</td><td className="font-mono font-semibold">{formatTaka(owed)}</td>
                        <td>{r.status === "DISPUTED" ? "Disputed — not chased" : r.status === "HISTORICAL_REVIEW" ? "Needs review" : "Open"}
                          {Number(r.pending_declarations) > 0 && <span className="block text-xs text-vault-muted">{formatTaka(Number(r.pending_declarations))} cash waiting check</span>}
                          {Number(r.pending_adjustments) > 0 && <span className="block text-xs text-vault-muted">{formatTaka(Number(r.pending_adjustments))} credit note waiting</span>}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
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
