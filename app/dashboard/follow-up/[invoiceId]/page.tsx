import { notFound } from "next/navigation";
import { getPool, getWorkspace, isDisposableDemo } from "@/lib/db";
import { loadFollowUpCase } from "@/lib/follow-up-case";
import { contactStatusForShops } from "@/lib/contact-status";
import { outcomeLabel } from "@/lib/follow-up";
import { dhakaTodayISO, formatDateBD } from "@/lib/dates";
import { formatTaka } from "@/lib/format";
import { isLive } from "@/lib/ai-call/labels";
import FollowUpWorkflow from "../../../FollowUpWorkflow";
import { AiCallPanel } from "../../../AiCalls";
import { aiCallBlock, aiCallsForInvoice, aiCallsOn, cashToCheck, spokenNames, stationState } from "@/lib/ai-call/calls";
import { Chip, Disclosure, Page, PageHeader } from "../../kit";
import { TopBar } from "../../ui";
import { dashboardSession } from "../../tenant";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

// v0.25.0 — follow up one bill with one retailer: a compact brief, the
// reasons contact is not allowed (each named, with what to do instead), and
// the workflow (app/FollowUpWorkflow.tsx).
// Each fact is said once: the dates stand on one line in order, a missing
// permission is named in its own box and not again in the brief.
const CONSENT_TEXT: Record<string, string> = {
  retailer: "Allowed — the retailer said yes on their bill link",
  attested: "Allowed — the retailer agreed in person or on a call they started (recorded by staff)",
  demo: "For practice only",
  withdrawn: "Withdrawn — the retailer asked not to be contacted",
"switched-off": "Off — switched off by staff",
  never: "Not given yet",
  incomplete: "Not given by the retailer (staff-only record)",
};
/** Dates inside a reason (lib/follow-up-case.ts) are stored ISO; staff read 22 Dec 2026. */
const readable = (t: string) => t.replace(/\b\d{4}-\d{2}-\d{2}\b/g, (d) => formatDateBD(d));
const PREF: Record<string, string> = { phone: "Phone call", in_person: "In person / SR visit", retailer_link: "Bill link", whatsapp: "WhatsApp message" };

const SOFT = ["no_permission", "no_phone"];
/** The recording steps, folded away while an AI answer waits above them. */
const Below = ({ when, children }: { when: boolean; children: React.ReactNode }) =>
  <div className="order-3 min-w-0">{when ? <Disclosure summary="Record a call, a visit or a message instead"><div className="pt-3 text-vault-ink">{children}</div></Disclosure> : children}</div>;

export default async function FollowUpPage({ params, searchParams }: { params: Promise<{ invoiceId: string }>; searchParams?: Promise<{ mode?: string; cash?: string }> }) {
  const session = await dashboardSession();
  const invoiceId = Number((await params).invoiceId);
  const { mode, cash: asked } = (await searchParams) ?? {};
  const todayISO = dhakaTodayISO();
  if (!Number.isSafeInteger(invoiceId) || invoiceId <= 0 || session.distributorId < 0) notFound();
  const demo = await isDisposableDemo();
  const [c, workspace, khata] = await Promise.all([
    loadFollowUpCase(session.distributorId, invoiceId, todayISO, demo),
    getWorkspace(session.distributorId),
    // What the khata page, or the person who typed the bill, wrote about it.
    getPool().query("SELECT e.details->>'note' AS note, e.kind FROM invoice_events e JOIN invoices i ON i.id=e.invoice_id JOIN shops s ON s.id=i.shop_id WHERE e.invoice_id=$1 AND s.distributor_id=$2 AND e.kind IN ('copied from khata','bill note') AND e.details->>'note' IS NOT NULL ORDER BY e.id LIMIT 1", [invoiceId, session.distributorId]),
  ]);
  if (!c) notFound();
  const khataNote = khata.rows[0]?.note ? String(khata.rows[0].note) : null;
  // An AI call may be impossible now but fine tomorrow at 11:00 (contact hours).
  const aiOn = await aiCallsOn(session.distributorId), owner = session.role === "admin";
  // Cash waits for the owner: then the call asks about that cash, not about money.
  const entries = aiOn && owner && c.invoice.pendingCash > 0 ? await cashToCheck(session.distributorId, invoiceId) : [];
  const cash = entries.find((p) => String(p.id) === asked) ?? entries[0] ?? null;
  const ai = aiOn ? await Promise.all([
    aiCallsForInvoice(session.distributorId, invoiceId), spokenNames(session.distributorId, c.shop.id, c.shop.name),
    aiCallBlock(session.distributorId, c, new Date(), 0, !!cash), aiCallBlock(session.distributorId, c, new Date(Date.parse(`${todayISO}T11:00:00+06:00`) + 864e5), 0, !!cash),
  ]) : null;
  const contact = (await contactStatusForShops(session.distributorId, [c.shop.id])).get(c.shop.id);
  const outsideHours = contact && !contact.insideHours ? contact.blocks.find((b) => b.key === "outside_hours")?.detail ?? null : null;
  const permissionMissing = c.blocks.some((b) => b.key === "no_permission");
  const has = (...keys: string[]) => c.blocks.some((b) => keys.includes(b.key));
  const promised = c.lastCommitment, last = c.lastFollowUp;
  // An answer the AI brought back is decided first; everything else waits below.
  const review = ai?.[0][0]?.review === "open" ? ai[0][0] : null, offer = review?.outcome === "proposal" && review.date ? review : null;
  // The dates that matter, oldest first. The promise is the shop's last one, on any of its bills.
  const dates = [
    { day: c.invoice.dueDate, dot: "bg-[#e0a21b]", label: "Bill was due", more: null as string | null, stop: false },
    ...(promised ? [{ day: promised.date, dot: promised.status === "BROKEN" ? "bg-[#d9604f]" : promised.status === "KEPT" ? "bg-[#0b7a54]" : "bg-[#5b86d0]", label: "Last promise, any bill", stop: promised.status === "BROKEN",
      more: `${formatTaka(promised.amount)}, ${promised.status === "LOCKED" ? "confirmed by the retailer" : promised.status === "BROKEN" ? "not kept" : promised.status.toLowerCase()}` }] : []),
    ...(last ? [{ day: last.day, dot: "bg-[#b7c3bd]", label: "Last follow-up", more: outcomeLabel(last.result), stop: false }] : []),
    { day: todayISO, dot: "bg-accent-deep", label: "Today", more: null, stop: false },
    ...(offer ? [{ day: offer.date!, dot: "border-2 border-[#5b86d0] bg-surface", label: "They offered", more: `${formatTaka(offer.amount ?? 0)}, not agreed yet`, stop: false }] : []),
  ].map((d) => d.label === "Bill was due" && d.day >= todayISO ? { ...d, label: "Bill is due", dot: "bg-[#b7c3bd]" } : d).sort((a, b) => a.day.localeCompare(b.day));
  const brief: [string, React.ReactNode][] = [
    ...(has("no_permission", "withdrawn") ? [] : [["Call permission", CONSENT_TEXT[c.consent]]] as [string, React.ReactNode][]),
    ...(c.shop.usablePhone && !c.canCall ? [["Phone", c.shop.usablePhone]] as [string, React.ReactNode][] : []),
    ...(c.shop.preferredContact ? [["Prefers", PREF[c.shop.preferredContact] ?? c.shop.preferredContact] as [string, React.ReactNode]] : []),
    ...(c.shopOwed > c.invoice.remaining ? [["All bills", <>{formatTaka(c.shopOwed)} owed in total</>]] as [string, React.ReactNode][] : []),
    ...(promised ? [] : [["Last promise", "None"]] as [string, React.ReactNode][]),
    ...(last ? [] : [["Last follow-up", "None recorded"]] as [string, React.ReactNode][]),
    ...(khataNote ? [[khata.rows[0].kind === "bill note" ? "Goods or note" : "Written in the khata", <>{khataNote} <span className="font-normal text-vault-muted">(only a note, nothing is agreed yet)</span></>]] as [string, React.ReactNode][] : []),
  ];
  // Start on the first way that is allowed: call, else visit, else only what
  // the shop itself starts (nobody asks for money on a paused bill).
  const canVisit = c.canCollect && !outsideHours && c.consent !== "withdrawn";
  const start = mode === "visit" || mode === "inbound" || mode === "call" ? mode : c.canCall && c.shop.usablePhone ? "call" : canVisit ? "visit" : "inbound";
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
          sub={`Bill ${c.invoice.number}`} />
        <section aria-label="Before you contact them" className="mt-4 rounded-2xl border border-hairline px-5 py-5 sm:px-6">
          <div className="grid gap-x-10 gap-y-5 lg:grid-cols-[auto_minmax(0,1fr)] lg:items-center">
            <p><b className="block whitespace-nowrap font-mono text-[2.3rem] font-bold leading-tight tracking-[-0.04em] tabular-nums">{formatTaka(c.invoice.remaining)}</b>
              {c.invoice.daysOverdue > 0 ? <Chip tone="warn">{c.invoice.daysOverdue} day{c.invoice.daysOverdue === 1 ? "" : "s"} overdue</Chip> : <span className="text-sm text-vault-muted">Not due yet</span>}</p>
            <ol aria-label="Dates, oldest first" className="grid gap-y-3 sm:auto-cols-fr sm:grid-flow-col">
              {dates.map((d, k) => (
                <li key={d.label} className={`${d.label === "Today" ? "max-sm:hidden" : ""} relative pl-6 text-[0.92rem] leading-snug sm:pl-0 sm:pr-3 sm:pt-6`}>
                  {k < dates.length - 1 && <span aria-hidden="true" className="absolute bg-hairline max-sm:bottom-[-1.1rem] max-sm:left-[5px] max-sm:top-4 max-sm:w-0.5 sm:left-3 sm:right-0 sm:top-[5px] sm:h-0.5" />}
                  <span aria-hidden="true" className={`absolute left-0 top-1 h-3 w-3 rounded-full sm:top-0 ${d.dot}`} />
                  <span className="text-vault-muted max-sm:mr-1.5 sm:block">{d.label}</span><span className="font-semibold sm:block">{formatDateBD(d.day)}</span>
                  {d.more && <span className={`block text-sm ${d.stop ? "font-semibold text-[#a1261b]" : "text-vault-muted"}`}>{d.more}</span>}
                </li>
              ))}
            </ol>
          </div>
          {brief.length > 0 && <dl className="mt-4 flex flex-wrap gap-x-8 gap-y-1.5 border-t border-hairline pt-3.5 text-[0.92rem]">
            {brief.map(([k, v]) => <div key={k} className="flex min-w-0 flex-wrap gap-x-2"><dt className="text-vault-muted">{k}</dt><dd className="min-w-0 break-words font-medium">{v}</dd></div>)}
          </dl>}
          <p className="mt-2 text-[0.82rem] text-vault-muted">{last?.reviewOn && last.reviewOn <= todayISO ? `Next follow-up was planned for ${formatDateBD(last.reviewOn)}. ` : ""}For you only. Do not read this out before you know who you are speaking with.</p>
        </section>

        <div className="mt-5 grid grid-cols-[minmax(0,1fr)] gap-5">
          {c.blocks.length > 0 && (
            <section role="note" aria-label="Before you contact them — check" className={`rounded-xl border px-4 py-3 text-[0.95rem] ${tone} ${review ? "order-2" : ""}`}>
              <ul className="grid gap-3">
                {c.blocks.map((b) => {
                  const what = <><p>{readable(b.detail)}</p>{b.action && <p className="mt-1">{b.action.href ? <a href={b.action.href} className="font-semibold">{readable(b.action.text)} →</a> : readable(b.action.text)}</p>}</>;
                  // A visit is still possible: the title is enough, the way to fix it opens.
                  return <li key={b.key}>{SOFT.includes(b.key) && c.canCollect
                    ? <details className="group"><summary className="flex min-h-11 cursor-pointer list-none flex-wrap items-center justify-between gap-x-4 [&::-webkit-details-marker]:hidden"><span className="font-semibold">{readable(b.title)}</span><span className="text-sm font-semibold text-vault-gold">What to do <span aria-hidden="true" className="inline-block transition-transform group-open:rotate-90">›</span></span></summary><div className="pb-1">{what}</div></details>
                    : <><p className="font-semibold">{readable(b.title)}</p>{what}</>}</li>;
                })}
              </ul>
            </section>
          )}
          {ai && <div className={`min-w-0 empty:hidden [&>*]:!mb-0 ${review ? "order-1" : (ai[0][0] && isLive(ai[0][0].status)) || !(ai[2] && ai[3]) ? "" : "order-4"}`}>
            <AiCallPanel invoiceId={invoiceId} first={ai[0]} names={ai[1]} notNow={ai[2]} blocked={ai[2] && ai[3]} explained={c.blocks.length > 0 && !cash} cash={cash} owner={owner} station={stationState()} today={todayISO} />
            {offer && <p className="mt-2 text-sm text-vault-muted">After you approve, the shop still has to agree. This is not a payment.</p>}
          </div>}
          {/* While the AI is calling, nobody should ring the same person by hand. */}
          {!(ai?.[0][0] && isLive(ai[0][0].status)) && <Below when={!!review && !mode}><FollowUpWorkflow
            mode={start}
            c={{
              shopId: c.shop.id, shopName: c.shop.name, phone: c.shop.usablePhone, invoiceId: c.invoice.id, number: c.invoice.number,
              remaining: c.invoice.remaining, dueDate: c.invoice.dueDate, dueLabel: formatDateBD(c.invoice.dueDate), version: c.invoice.version, canCall: c.canCall, canCollect: c.canCollect,
              permissionMissing, withdrawn: c.consent === "withdrawn", outsideHours, distributorName: workspace?.name ?? "your distributor",
              staffName: session.username, today: todayISO, openProposal: c.openProposal ? { id: c.openProposal.id, amount: c.openProposal.amount, date: c.openProposal.date } : null,
            }}
          /></Below>}
        </div>
      </Page>
    </>
  );
}
