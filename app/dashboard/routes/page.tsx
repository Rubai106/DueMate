import { listFieldVisits, listRoutes, listUsers, routeSummaries } from "@/lib/db";
import { cardCls, Kicker, TopBar } from "../ui";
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
  return (
    <>
      <TopBar section="routes" />
      <div className="px-5 pb-24 pt-6 min-[901px]:px-7 min-[901px]:pt-[26px]">
        <section className={cardCls + " overflow-x-auto"} aria-label="Route summary">
          <Kicker>Routes and SRs · {asOf}</Kicker>
          <h2 className="mt-2 font-vault text-[1.15rem] font-semibold">Who is collecting where</h2>
          <table data-numeric="true" className="mt-3 w-full min-w-[820px] text-sm">
            <thead className="text-left text-xs text-vault-muted"><tr><th className="py-2">Route</th><th>SR</th><th>Shops</th><th>Overdue invoices</th><th>Overdue amount</th><th>Disputed / human review</th><th>Active commitments</th><th>Verified (30 days)</th><th>Visits today</th><th>Visits to review</th></tr></thead>
            <tbody>
              {summaries.filter((s) => s.route_id !== null || s.shops > 0).map((s) => (
                <tr key={s.route_id ?? "none"} className="border-t border-hairline">
                  <th scope="row" className="py-2 text-left font-medium"><a className="font-semibold text-vault-gold hover:text-vault-goldsoft" href={`/dashboard/ageing?route=${s.route_id ?? "none"}`}>{s.route_name}</a></th>
                  <td>{s.sr_username ?? (s.route_id === null ? "—" : "Not assigned")}</td><td>{s.shops}</td><td>{s.overdue_invoices}</td>
                  <td className="font-mono">{formatTaka(Number(s.overdue_amount))}</td><td>{s.disputed_invoices}</td><td>{s.active_commitments}</td>
                  <td className="font-mono">{formatTaka(Number(s.verified_last_30))}</td><td>{s.visits_today}</td><td>{s.visits_unreviewed}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {srs.length === 0 && <p className="mt-3 text-sm text-vault-muted">No SR accounts yet. Invite one from Admin → Invite staff with the role “SR (field)”.</p>}
        </section>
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
      </div>
    </>
  );
}
