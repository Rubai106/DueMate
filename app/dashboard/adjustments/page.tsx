import { getAdjustmentPolicy, listAdjustments } from "@/lib/db";
import { TopBar } from "../ui";
import { billsOwe } from "@/lib/credit-view";
import { Page, PageHeader, primaryBtn } from "../kit";
import { OpenSheet } from "../SideSheet";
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
  // What the bill owes now, for the notes that have not changed it yet.
  const owes = await billsOwe(distributorId, rows.filter((a) => a.status === "submitted" || a.status === "draft").map((a) => a.invoice_id));
  const canPrepare = canPrepareAdjustment(role);
  const view: AdjustmentView[] = rows.map((a) => ({
    id: a.id, reference: a.reference, category: a.category, description: a.description, quantity: a.quantity,
    amount: Number(a.amount), reason: a.reason, supportingRef: a.supporting_ref, status: a.status,
    invoiceNumber: a.invoice_number ?? "", shopName: a.shop_name ?? "", createdBy: a.created_by_name ?? "",
    decidedBy: a.decided_by_name ?? null, decisionNote: a.decision_note,
    owes: owes.get(a.invoice_id) ?? null, createdAt: String(a.created_at), decidedAt: a.decided_at ? String(a.decided_at) : null,
  }));
  return (
    <>
      <TopBar section="credit notes" hideTitle />
      <Page>
        <PageHeader title="Credit notes" sub={<>Lowers what a shop owes on one bill. It is <strong className="font-semibold text-vault-ink">not a payment</strong>.</>}
          actions={canPrepare && rows.length > 0 && <OpenSheet event="duemate:new-note" className={primaryBtn}>New credit note</OpenSheet>} />
        <AdjustmentsPanel
          rows={view}
          meUsername={username}
          canPrepare={canPrepare}
          canApprove={canApproveAdjustment(role, policy.adjustment_approval)}
          isOwner={role === "admin"}
          policy={{ adjustmentApproval: policy.adjustment_approval, ownerSelfApproval: policy.owner_self_approval }}
        />
      </Page>
    </>
  );
}
