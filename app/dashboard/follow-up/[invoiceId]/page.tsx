import { notFound } from "next/navigation";
import { getWorkspace, isDisposableDemo } from "@/lib/db";
import { loadFollowUpCase } from "@/lib/follow-up-case";
import { contactStatusForShops } from "@/lib/contact-status";
import { outcomeLabel } from "@/lib/follow-up";
import { dhakaTodayISO, formatDateBD } from "@/lib/dates";
import { formatTaka } from "@/lib/format";
import { isLive } from "@/lib/ai-call/labels";
import FollowUpWorkflow from "../../../FollowUpWorkflow";
import { AiCallPanel } from "../../../AiCalls";
import { aiCallBlock, aiCallsForInvoice, aiCallsOn, spokenNames, stationConnected } from "@/lib/ai-call/calls";
import { Page, PageHeader } from "../../kit";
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
/** Dates inside a reason (lib/follow-up-case.ts) are stored ISO; staff read 22 Dec 2026. */
const readable = (t: string) => t.replace(/\b\d{4}-\d{2}-\d{2}\b/g, (d) => formatDateBD(d));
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
  // An AI call may be impossible now but fine tomorrow at 11:00 (contact hours).
  const ai = await aiCallsOn(session.distributorId) ? await Promise.all([
    aiCallsForInvoice(session.distributorId, invoiceId), spokenNames(session.distributorId, c.shop.id, c.shop.name),
    aiCallBlock(session.distributorId, c, new Date()), aiCallBlock(session.distributorId, c, new Date(Date.parse(`${todayISO}T11:00:00+06:00`) + 864e5)),
  ]) : null;
  const contact = (await contactStatusForShops(session.distributorId, [c.shop.id])).get(c.shop.id);
  const outsideHours = contact && !contact.insideHours ? contact.blocks.find((b) => b.key === "outside_hours")?.detail ?? null : null;
  const permissionMissing = c.blocks.some((b) => b.key === "no_permission");
  const brief: [string, React.ReactNode][] = [
    ["This bill", <><b className="font-mono text-lg font-semibold tabular-nums">{formatTaka(c.invoice.remaining)}</b> open<span className="block text-xs text-vault-muted">Due {formatDateBD(c.invoice.dueDate)}</span></>],
    ["Phone", c.shop.usablePhone ?? <span className="text-[#7a5500]">No usable number</span>],
    ["Call permission", CONSENT_TEXT[c.consent]],
    ...(c.shop.preferredContact ? [["Prefers", PREF[c.shop.preferredContact] ?? c.shop.preferredContact] as [string, React.ReactNode]] : []),
    ["All bills", <>{formatTaka(c.shopOwed)} owed in total</>],
    ["Last commitment", c.lastCommitment ? `${formatTaka(c.lastCommitment.amount)} by ${formatDateBD(c.lastCommitment.date)} · ${c.lastCommitment.status === "LOCKED" ? "confirmed by the retailer" : c.lastCommitment.status.toLowerCase()}` : "None"],
    ["Last follow-up", c.lastFollowUp ? `${outcomeLabel(c.lastFollowUp.result)} · ${formatDateBD(c.lastFollowUp.day)}${c.lastFollowUp.reviewOn ? ` · next on ${formatDateBD(c.lastFollowUp.reviewOn)}` : ""}` : "None recorded"],
  ];
  // v0.28.0: one restriction message. Every reason is a line in it; the
  // workflow beside it only says what can still be recorded.
  const hard = c.blocks.some((b) => ["withdrawn", "disputed"].includes(b.key));
  const stops = c.blocks.some((b) => b.blocksCall || b.blocksCollection);
  const tone = hard ? "border-[#f0c1ba] bg-[#fdf1ef] text-[#7c1f15]" : stops ? "border-[#ecd894] bg-[#fdf6e2] text-[#5c4200]" : "border-[#c9d6e6] bg-[#f1f5fa] text-[#24466b]";
  return (
    <>
      <TopBar section="follow-up" hideTitle />
      <Page>
        <p className="text-sm"><a href="/dashboard/queue" className="inline-flex min-h-9 items-center text-vault-gold hover:text-vault-goldsoft">← Who to contact</a></p>
        <PageHeader title={<a href={`/dashboard/shops/${c.shop.id}`} className="hover:text-vault-goldsoft">{c.shop.name}</a>}
          sub={`Bill ${c.invoice.number}${c.invoice.daysOverdue > 0 ? ` · ${c.invoice.daysOverdue} day${c.invoice.daysOverdue === 1 ? "" : "s"} overdue` : ""}`} />
        {/* v0.28.0: the brief and the restrictions come first on a phone and
            stay in view beside the steps on a wide screen. */}
        <div className="mt-4 grid grid-cols-[minmax(0,1fr)] items-start gap-5 xl:grid-cols-[minmax(0,1fr)_380px]">
          <aside className="grid min-w-0 items-start gap-4 md:grid-cols-2 xl:sticky xl:top-4 xl:col-start-2 xl:row-start-1 xl:grid-cols-1">
            {c.blocks.length > 0 && (
              <section role="note" aria-label="Before you contact them — check" className={`rounded-xl border px-4 py-3 text-sm ${tone}`}>
                <ul className="grid gap-3">
                  {c.blocks.map((b) => (
                    <li key={b.key}>
                      <p className="font-semibold">{readable(b.title)}</p>
                      <p>{readable(b.detail)}</p>
                      {b.action && <p className="mt-1">{b.action.href ? <a href={b.action.href} className="font-semibold">{readable(b.action.text)} →</a> : readable(b.action.text)}</p>}
                    </li>
                  ))}
                </ul>
              </section>
            )}
            <section aria-label="Before you contact them" className="rounded-xl border border-hairline bg-surface shadow-card">
              <h2 className="border-b border-hairline px-4 py-3 text-[0.95rem] font-semibold">Before you contact them</h2>
              <dl className="grid grid-cols-[8.25rem_minmax(0,1fr)] gap-x-3 gap-y-2.5 px-4 py-3 text-sm">
                {brief.map(([k, v]) => <div key={k} className="contents"><dt className="text-vault-muted">{k}</dt><dd className="min-w-0 break-words">{v}</dd></div>)}
              </dl>
              <p className="border-t border-hairline px-4 py-2.5 text-xs text-vault-muted">For you — do not read this out before you know who you are speaking with.</p>
            </section>
          </aside>
          <div className="min-w-0 xl:col-start-1 xl:row-start-1">
            {ai && <AiCallPanel invoiceId={invoiceId} first={ai[0]} names={ai[1]} notNow={ai[2]} blocked={ai[2] && ai[3]} station={stationConnected()} today={todayISO} />}
            {/* While the AI is calling, nobody should ring the same person by hand. */}
            {!(ai?.[0][0] && isLive(ai[0][0].status)) && <FollowUpWorkflow
              mode={mode === "visit" ? "visit" : mode === "inbound" ? "inbound" : "call"}
              c={{
                shopId: c.shop.id, shopName: c.shop.name, phone: c.shop.usablePhone, invoiceId: c.invoice.id, number: c.invoice.number,
                remaining: c.invoice.remaining, dueDate: c.invoice.dueDate, dueLabel: formatDateBD(c.invoice.dueDate), version: c.invoice.version, canCall: c.canCall, canCollect: c.canCollect,
                permissionMissing, withdrawn: c.consent === "withdrawn", outsideHours, distributorName: workspace?.name ?? "your distributor",
                staffName: session.username, today: todayISO, openProposal: c.openProposal ? { id: c.openProposal.id, amount: c.openProposal.amount, date: c.openProposal.date } : null,
              }}
            />}
          </div>
        </div>
      </Page>
    </>
  );
}
