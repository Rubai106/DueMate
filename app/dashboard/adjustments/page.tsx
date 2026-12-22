import { getAdjustmentPolicy, listAdjustments } from "@/lib/db";
import { TopBar } from "../ui";
import { Page, PageHeader } from "../kit";
import { dashboardSession } from "../tenant";
import { canApproveAdjustment, canPrepareAdjustment } from "@/lib/roles";
import AdjustmentsPanel, { type AdjustmentView } from "../../AdjustmentsPanel";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

// v0.22.0 — credit notes and adjustments (returns, damaged or expired
// goods, schemes, trade discounts, commercial settlements). A note changes
// nothing until approved; approval lowers what the shop owes without
// changing the invoice's face value and is never counted as money received.
export default async function AdjustmentsPage() {
  const { distributorId, role, username } = await dashboardSession();
  const [rows, policy] = await Promise.all([listAdjustments(distributorId, { limit: 300 }), getAdjustmentPolicy(distributorId)]);
  const view: AdjustmentView[] = rows.map((a) => ({
    id: a.id, reference: a.reference, category: a.category, description: a.description, quantity: a.quantity,
    amount: Number(a.amount), reason: a.reason, supportingRef: a.supporting_ref, status: a.status,
    invoiceNumber: a.invoice_number ?? "", shopName: a.shop_name ?? "", createdBy: a.created_by_name ?? "",
    decidedBy: a.decided_by_name ?? null, decisionNote: a.decision_note,
    createdAt: String(a.created_at), decidedAt: a.decided_at ? String(a.decided_at) : null,
  }));
  return (
    <>
      <TopBar section="credit notes" hideTitle />
      {/* v0.28.0: the counts and totals are on the list itself (its heading and
          its filter), so the three summary boxes that repeated them are gone. */}
      <Page>
        <PageHeader title="Credit notes" sub={<>A credit note lowers what a shop owes on one bill. It is <strong className="font-semibold text-vault-ink">not a payment</strong>, and nothing changes until it is approved.</>} />
        <AdjustmentsPanel
          rows={view}
          meUsername={username}
          canPrepare={canPrepareAdjustment(role)}
          canApprove={canApproveAdjustment(role, policy.adjustment_approval)}
          isOwner={role === "admin"}
          policy={{ adjustmentApproval: policy.adjustment_approval, ownerSelfApproval: policy.owner_self_approval }}
        />
      </Page>
    </>
  );
}
