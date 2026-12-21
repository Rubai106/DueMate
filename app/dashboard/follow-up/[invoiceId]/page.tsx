import { notFound } from "next/navigation";
import { getWorkspace, isDisposableDemo } from "@/lib/db";
import { loadFollowUpCase } from "@/lib/follow-up-case";
import { contactStatusForShops } from "@/lib/contact-status";
import { outcomeLabel } from "@/lib/follow-up";
import { dhakaTodayISO, formatDateBD } from "@/lib/dates";
import { formatTaka } from "@/lib/format";
import FollowUpWorkflow from "../../../FollowUpWorkflow";
import { TopBar } from "../../ui";
import { dashboardSession } from "../../tenant";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

// v0.25.0 — follow up one bill with one retailer: a compact brief, the
// reasons contact is not allowed (each named, with what to do instead), and
// the workflow (app/FollowUpWorkflow.tsx).
const CONSENT_TEXT: Record<string, string> = {
  retailer: "Allowed — the retailer said yes on their bill link",
  attested: "Allowed — the retailer agreed in person or on a call they started (recorded by staff)",
  demo: "Sample data — practice only",
  withdrawn: "Withdrawn — the retailer asked not to be contacted",
"switched-off": "Off — switched off by staff",
  never: "Not given yet",
  incomplete: "Not given by the retailer (staff-only record)",
};
const PREF: Record<string, string> = { phone: "Phone call", in_person: "In person / SR visit", retailer_link: "Bill link", whatsapp: "WhatsApp message" };

export default async function FollowUpPage({ params, searchParams }: { params: Promise<{ invoiceId: string }>; searchParams?: Promise<{ mode?: string }> }) {
  const session = await dashboardSession();
  const invoiceId = Number((await params).invoiceId);
  const mode = (await searchParams)?.mode;
  const todayISO = dhakaTodayISO();
  if (!Number.isSafeInteger(invoiceId) || invoiceId <= 0 || session.distributorId < 0) notFound();
  const demo = await isDisposableDemo();
  const [c, workspace] = await Promise.all([
    loadFollowUpCase(session.distributorId, invoiceId, todayISO, demo),
    getWorkspace(session.distributorId),
  ]);
  if (!c) notFound();
  const contact = (await contactStatusForShops(session.distributorId, [c.shop.id])).get(c.shop.id);
  const outsideHours = contact && !contact.insideHours ? contact.blocks.find((b) => b.key === "outside_hours")?.detail ?? null : null;
  const permissionMissing = c.blocks.some((b) => b.key === "no_permission");
  const brief: [string, React.ReactNode][] = [
    ["Phone", c.shop.usablePhone ?? <span className="text-[#7a5500]">No usable number</span>],
    ["Call permission", CONSENT_TEXT[c.consent]],
    ...(c.shop.preferredContact ? [["Prefers", PREF[c.shop.preferredContact] ?? c.shop.preferredContact] as [string, React.ReactNode]] : []),
    ["This bill", <>{c.invoice.number} · <b>{formatTaka(c.invoice.remaining)}</b> open · due {formatDateBD(c.invoice.dueDate)}{c.invoice.daysOverdue > 0 ? ` · ${c.invoice.daysOverdue} day${c.invoice.daysOverdue === 1 ? "" : "s"} overdue` : ""}</>],
    ["All bills", <>{formatTaka(c.shopOwed)} owed in total</>],
    ["Last commitment", c.lastCommitment ? `${formatTaka(c.lastCommitment.amount)} by ${formatDateBD(c.lastCommitment.date)} · ${c.lastCommitment.status === "LOCKED" ? "confirmed by the retailer" : c.lastCommitment.status.toLowerCase()}` : "None"],
    ["Last follow-up", c.lastFollowUp ? `${outcomeLabel(c.lastFollowUp.result)} · ${formatDateBD(c.lastFollowUp.day)}${c.lastFollowUp.reviewOn ? ` · next on ${formatDateBD(c.lastFollowUp.reviewOn)}` : ""}` : "None recorded"],
  ];
  return (
    <>
      <TopBar section="follow-up" hideTitle />
      <div className="mx-auto max-w-[920px] px-5 pb-24 pt-5 min-[901px]:px-7">
        <p className="text-sm"><a href="/dashboard/queue" className="text-vault-gold hover:text-vault-goldsoft">← Who to contact</a></p>
        <div className="mt-2 flex flex-wrap items-end justify-between gap-3">
          <h1 className="text-2xl font-semibold">
            <a href={`/dashboard/shops/${c.shop.id}`} className="hover:text-vault-goldsoft">{c.shop.name}</a>
          </h1>
          <p className="text-right"><span className="block text-xs text-vault-muted">{c.invoice.number} open</span><span className="font-mono text-xl font-semibold tabular-nums">{formatTaka(c.invoice.remaining)}</span></p>
        </div>
        {/* v0.27.0: the brief as label/value tiles (same facts, same order). */}
        <section aria-label="Before you contact them" className="mt-3 rounded-xl border border-hairline bg-vault-panel p-4 shadow-card">
          <h2 className="text-xs font-semibold text-vault-muted">For you — do not read this out before you know who you are speaking with</h2>
          <dl className="mt-3 grid gap-2 text-sm sm:grid-cols-2">
            {brief.map(([k, v]) => <div key={k} className="min-w-0 rounded-lg bg-[#f7f9f8] px-3 py-2"><dt className="text-xs text-vault-muted">{k}</dt><dd className="mt-0.5 min-w-0 break-words">{v}</dd></div>)}
          </dl>
        </section>
        {c.blocks.length > 0 && (
          <section aria-label="Before you contact them — check" className="mt-3 grid gap-2">
            {c.blocks.map((b) => (
              <div key={b.key} role="note" className={`rounded-lg border px-4 py-3 text-sm ${["withdrawn", "disputed"].includes(b.key) ? "border-[#f0c1ba] bg-[#fdf1ef] text-[#7c1f15]" : b.blocksCall || b.blocksCollection ? "border-[#e6c770] bg-[#fbf1d3] text-[#4a3500]" : "border-hairline bg-vault-panel"}`}>
                <p className="font-semibold">{b.title}</p>
                <p>{b.detail}</p>
                {b.action && <p className="mt-1">{b.action.href ? <a href={b.action.href} className="font-semibold ">{b.action.text}</a> : b.action.text}</p>}
              </div>
            ))}
          </section>
        )}
        <div className="mt-5">
          <FollowUpWorkflow
            mode={mode === "visit" ? "visit" : mode === "inbound" ? "inbound" : "call"}
            c={{
              shopId: c.shop.id, shopName: c.shop.name, phone: c.shop.usablePhone, invoiceId: c.invoice.id, number: c.invoice.number,
              remaining: c.invoice.remaining, dueDate: c.invoice.dueDate, dueLabel: formatDateBD(c.invoice.dueDate), version: c.invoice.version, canCall: c.canCall, canCollect: c.canCollect,
              permissionMissing, withdrawn: c.consent === "withdrawn", outsideHours, distributorName: workspace?.name ?? "your distributor",
              staffName: session.username, today: todayISO, openProposal: c.openProposal ? { id: c.openProposal.id, amount: c.openProposal.amount, date: c.openProposal.date } : null,
            }}
          />
        </div>
      </div>
    </>
  );
}
