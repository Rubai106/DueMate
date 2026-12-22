import { listFieldVisits, listRoutes, listUsers, routeSummaries } from "@/lib/db";
import { TopBar } from "../ui";
import { Card, Empty, Page, PageHeader, moneyCls, tableCls, tdCls, thCls } from "../kit";
import { formatDateBD } from "@/lib/dates";
import { dashboardSession } from "../tenant";
import { formatTaka } from "@/lib/format";
import { dhakaToday } from "@/lib/api-helpers";
import { canReviewFieldVisits } from "@/lib/roles";
import RoutesPanel from "../../RoutesPanel";
import { getPool } from "@/lib/db";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

// v0.22.0 — routes and SR performance, shop assignment, credit limits and
// the review of field visits. Visit notes are staff-entered: they are
// never shown as a retailer's own confirmation.
export default async function RoutesPage() {
  const { distributorId, role, username } = await dashboardSession();
  const asOf = dhakaToday();
  const [summaries, routes, users, visits, shops] = await Promise.all([
    routeSummaries(distributorId, asOf),
    listRoutes(distributorId),
    listUsers(distributorId),
    listFieldVisits(distributorId, { limit: 100 }),
    getPool().query<{ id: number; name: string; route_id: number | null; credit_limit: string | null }>(
      "SELECT id, name, route_id, credit_limit FROM shops WHERE distributor_id = $1 ORDER BY name", [distributorId]).then((r) => r.rows),
  ]);
  const srs = users.filter((u) => u.role === "sr" && u.active === 1).map((u) => ({ id: u.id, username: u.username }));
  const rows = summaries.filter((s) => s.route_id !== null || s.shops > 0);
  const num = `${tdCls} text-right tabular-nums`;
  const numTh = `${thCls} text-right`;
  return (
    <>
      <TopBar section="routes" hideTitle />
      <Page>
        <PageHeader title="Routes and field visits" sub={`Who is collecting where, as of ${formatDateBD(asOf)}`} />
        <Card id="route-summary" title="Route summary" className="mt-5">
          {rows.length === 0 ? <Empty>No routes yet.</Empty> : (<>
            {/* v0.28.0: columns that can be compared from 1024px; stacked facts below that. */}
            <div className="-mx-4 -my-3 hidden overflow-x-auto rounded-b-xl lg:block">
              <table className={tableCls}>
                <thead><tr><th scope="col" className={`${thCls} pl-4`}>Route</th><th scope="col" className={thCls}>SR</th><th scope="col" className={numTh}>Shops</th><th scope="col" className={numTh}>Overdue bills</th><th scope="col" className={numTh}>Overdue amount</th><th scope="col" className={numTh}>Disputed or in review</th><th scope="col" className={numTh}>Active commitments</th><th scope="col" className={numTh}>Verified, 30 days</th><th scope="col" className={numTh}>Visits today</th><th scope="col" className={`${numTh} pr-4`}>Visits to review</th></tr></thead>
                <tbody>
                  {rows.map((s) => (
                    <tr key={s.route_id ?? "none"} className="[&:last-child>*]:border-b-0">
                      <th scope="row" className={`${tdCls} pl-4 text-left font-medium`}><a className="font-semibold text-vault-gold hover:text-vault-goldsoft" href={`/dashboard/ageing?route=${s.route_id ?? "none"}`}>{s.route_name}</a></th>
                      <td className={tdCls}>{s.sr_username ?? (s.route_id === null ? "—" : "Not assigned")}</td><td className={num}>{s.shops}</td><td className={num}>{s.overdue_invoices}</td>
                      <td className={`${tdCls} ${moneyCls}`}>{formatTaka(Number(s.overdue_amount))}</td><td className={num}>{s.disputed_invoices}</td><td className={num}>{s.active_commitments}</td>
                      <td className={`${tdCls} ${moneyCls}`}>{formatTaka(Number(s.verified_last_30))}</td><td className={num}>{s.visits_today}</td><td className={`${num} pr-4`}>{s.visits_unreviewed}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <ul className="-my-3 divide-y divide-hairline lg:hidden">
              {rows.map((s) => (
                <li key={s.route_id ?? "none"} className="py-3 text-sm">
                  <div className="flex items-baseline justify-between gap-3">
                    <a className="font-semibold text-vault-gold" href={`/dashboard/ageing?route=${s.route_id ?? "none"}`}>{s.route_name}</a>
                    <span className={`${moneyCls} font-semibold`}>{formatTaka(Number(s.overdue_amount))}<span className="block text-xs font-normal text-vault-muted">overdue, {s.overdue_invoices} bills</span></span>
                  </div>
                  <dl className="mt-2 grid grid-cols-2 gap-x-6 gap-y-1 text-xs sm:grid-cols-3">
                    {([["SR", s.sr_username ?? (s.route_id === null ? "—" : "Not assigned")], ["Shops", s.shops], ["Disputed or in review", s.disputed_invoices], ["Active commitments", s.active_commitments],
                      ["Verified, 30 days", formatTaka(Number(s.verified_last_30))], ["Visits today", s.visits_today], ["Visits to review", s.visits_unreviewed]] as [string, React.ReactNode][]).map(([k, v]) => (
                      <div key={k} className="flex min-w-0 justify-between gap-2"><dt className="text-vault-muted">{k}</dt><dd className={`min-w-0 text-right tabular-nums ${k === "SR" ? "[overflow-wrap:anywhere]" : "whitespace-nowrap"}`}>{v}</dd></div>
                    ))}
                  </dl>
                </li>
              ))}
            </ul>
          </>)}
        </Card>
        {srs.length === 0 && <p className="mt-3 text-sm text-vault-muted">No SR accounts yet. Invite one from Admin → Invite staff with the role “SR (field)”.</p>}
        <RoutesPanel
          isOwner={role === "admin"}
          canReview={canReviewFieldVisits(role)}
          routes={routes.map((r) => ({ id: r.id, name: r.name, srUserId: r.sr_user_id, srUsername: r.sr_username, shopCount: r.shop_count }))}
          srs={srs}
          shops={shops.map((s) => ({ id: s.id, name: s.name, routeId: s.route_id, creditLimit: s.credit_limit === null ? null : Number(s.credit_limit) }))}
          visits={visits.map((v) => ({
            id: v.id, shopName: v.shop_name, invoiceNumber: v.invoice_number, recordedBy: v.recorded_by_name, outcome: v.outcome,
            proposedAmount: v.proposed_amount === null ? null : Number(v.proposed_amount), proposedDate: v.proposed_date ? String(v.proposed_date).slice(0, 10) : null,
            note: v.note, createdAt: String(v.created_at), reviewedBy: v.reviewed_by_name, reviewNote: v.review_note,
          }))}
        />
      </Page>
    </>
  );
}
