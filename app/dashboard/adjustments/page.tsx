import { getAdjustmentPolicy, listAdjustments } from "@/lib/db";
import { cardCls, Kicker, TopBar } from "../ui";
import { dashboardSession } from "../tenant";
import { formatTaka } from "@/lib/format";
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
  const waiting = view.filter((a) => a.status === "submitted");
  const approved = view.filter((a) => a.status === "approved");
  const approvedTotal = approved.reduce((s, a) => s + a.amount, 0);
  const drafts = view.filter((a) => a.status === "draft").length;
  const rejected = view.filter((a) => a.status === "rejected").length;
  return (
    <>
      <TopBar section="credit notes" />
      <div className="px-5 pb-24 pt-6 min-[901px]:px-7 min-[901px]:pt-[26px]">
        <section className={cardCls} aria-label="Credit notes summary">
          <Kicker>Credit notes and adjustments</Kicker>
          <h2 className="mt-2 font-vault text-[1.15rem] font-semibold">Returns, damage, expiry, schemes and discounts</h2>
          <p className="mt-2 max-w-3xl text-sm text-vault-muted">
            A credit note lowers what the shop owes on one invoice. It is <strong className="text-vault-ink">not a payment</strong>:
            the invoice keeps its original amount, collections are not increased, and nothing changes until the note is approved.
            {policy.adjustment_approval === "owner_only" ? " Only the owner approves." : " The owner or an accountant approves."}
            {" "}Nobody approves their own note{policy.owner_self_approval ? ", except the owner when self-approval is switched on" : ""}.
          </p>
          <dl className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-3 [&>div]:rounded-lg [&>div]:border [&>div]:border-hairline [&>div]:bg-[#f7f9f8] [&>div]:px-3 [&>div]:py-2.5">
            <div><dt className="text-xs text-vault-muted">Waiting for approval (shown first below)</dt><dd className="mt-1 font-mono text-xl font-semibold tabular-nums">{waiting.length} · {formatTaka(waiting.reduce((s, a) => s + a.amount, 0))}</dd></div>
            <div><dt className="text-xs text-vault-muted">Approved — choose “Approved” in the list below to see them</dt><dd className="mt-1 font-mono text-xl font-semibold tabular-nums">{approved.length} · {formatTaka(approvedTotal)}</dd></div>
            <div><dt className="text-xs text-vault-muted">Drafts · Rejected</dt><dd className="mt-1 font-mono text-xl font-semibold tabular-nums">{drafts} · {rejected}</dd></div>
          </dl>
        </section>
        <AdjustmentsPanel
          rows={view}
          meUsername={username}
          canPrepare={canPrepareAdjustment(role)}
          canApprove={canApproveAdjustment(role, policy.adjustment_approval)}
          isOwner={role === "admin"}
          policy={{ adjustmentApproval: policy.adjustment_approval, ownerSelfApproval: policy.owner_self_approval }}
        />
      </div>
    </>
  );
}
