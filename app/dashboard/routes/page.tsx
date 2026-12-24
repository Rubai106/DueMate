import { listFieldVisits, listRoutes, listUsers, routeSummaries } from "@/lib/db";
import { TopBar } from "../ui";
import { Page, PageHeader } from "../kit";
import { formatDateBD } from "@/lib/dates";
import { dashboardSession } from "../tenant";
import { dhakaToday } from "@/lib/api-helpers";
import { canReviewFieldVisits } from "@/lib/roles";
import RoutesPanel from "../../RoutesPanel";
import { getPool } from "@/lib/db";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

// Routes: who visits which shops, moving shops between routes, credit limits
// and the review of field visits. Visit notes are staff-entered: they are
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
  // "No route" is a column only while it holds shops.
  const board = summaries.filter((s) => s.route_id !== null || s.shops > 0).map((s) => ({
    id: s.route_id, name: s.route_name, sr: s.sr_username, shops: s.shops, lateBills: s.overdue_invoices, late: Number(s.overdue_amount), problems: s.disputed_invoices,
    agreed: s.active_commitments, verified30: Number(s.verified_last_30), visitsToday: s.visits_today, toReview: s.visits_unreviewed,
  }));
  return (
    <>
      <TopBar section="routes" hideTitle />
      <Page>
        <PageHeader title="Routes and field visits" sub={`Who visits which shops, as of ${formatDateBD(asOf)}`} />
        <RoutesPanel
          isOwner={role === "admin"}
          canReview={canReviewFieldVisits(role)}
          board={board}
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
