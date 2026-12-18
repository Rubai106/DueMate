import {
  listShops, listInvoices, listPayments, listPromises,
  getWorkspace,
} from "@/lib/db";
import { trialDaysLeft, workspaceStatus } from "@/lib/workspace";
import OnboardingChecklist from "./OnboardingChecklist";
import {addDaysISO} from "@/lib/rules";
import { dhakaTodayISO } from "@/lib/dates";
import { computeMoneyStrip } from "@/lib/money-strip";
import { dashboardDistributorId, dashboardSession } from "./tenant";
import { onboardingProgress } from "@/lib/intelligence-db";
import RetailerLinkPanel from "../RetailerLinkPanel";
import { cardCls, Kicker, TopBar, VBarChart } from "./ui";
import { formatTaka } from "@/lib/format";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

// Overview (v0.11.11): the one combined page — header, live stats, and
// charts built from the REAL rows only. The stacked sections moved to
// their own routes; this page shows stats + charts, not the sections.
// Every chart labels its source honestly; a chart with no data says so
// instead of showing an invented figure.
export default async function Dashboard() {
  // v0.11.16, tenant isolation (review P0): every row on this page
  // is the signed-in user's distributor's only — see tenant.ts.
  const distributorId = await dashboardDistributorId();
  const shops = await listShops(distributorId);
  const invoices = await listInvoices(distributorId);
  const payments = await listPayments(distributorId);
  const promises = await listPromises(distributorId);

  // v0.21.0, onboarding checklist: a self-registered workspace
  // (owner_mobile set at signup) sees it until every item is done
  // or the owner dismisses it. Items read real counts; the
  // grandfathered/demo workspaces never see it. While it shows,
  // the older First-step card below is suppressed — one ask, once.
  const workspace = distributorId > 0 ? await getWorkspace(distributorId) : null;
  const { role } = await dashboardSession();
  // Guided onboarding (§12): the same real-record steps as
  // /dashboard/onboarding — workspace, shops/import, review,
  // opening balances, staff/routes, first retailer link, first
  // confirmed payment. Sample data never counts as progress.
  const onboarding = distributorId > 0
    ? await onboardingProgress(distributorId)
    : { steps: [], warnings: [], demoData: false, doneCount: 0 };
  const checklistItems = onboarding.steps.map((step) => ({
    label: step.label,
    hint: step.done ? step.evidence : step.hint,
    href: step.href,
    done: step.done,
  }));
  const showChecklist =
    !!workspace?.owner_mobile &&
    !workspace.onboarding_dismissed_at &&
    checklistItems.some((i) => !i.done);
  const checklistStatusLine =
    workspaceStatus(workspace) === "trial"
      ? trialDaysLeft(workspace) > 0
        ? `Trial: ${trialDaysLeft(workspace)} day(s) left. AI negotiation and bKash links unlock after approval.`
        : "Trial ended. AI negotiation and bKash links unlock after approval."
      : "Approved — AI negotiation and bKash links are unlocked.";
  // v0.12.0, §16 item 5: "today" is the Dhaka date.

  const todayISO = dhakaTodayISO();

  // v0.15.0, Batch 4, audit J-P1-01 — THE MONEY STRIP. One centred
  // strip, each figure defined once in lib/money-strip.ts from the
  // same rows this page lists: Outstanding (to chase — disputed
  // money is shown separately, never inside it), Overdue, Disputed
  // (no ask), Promised (LOCKED total + earliest date), Collected
  // (matched only), Attention (overdue, no promise, no dispute).
  // No figure repeats anywhere else on the page — the old
  // owed-against-received bar repeated two strip figures, and
  // the by-source chart and the collections-over-time chart are gone
  // with it. One chart only: open invoices by due date.
  const strip = computeMoneyStrip(invoices, payments, promises, todayISO);
  // Pilot evidence (v0.11.16) is OUT of the Overview from v0.15.0
  // (J-P1-01): the honest "no pilot yet" line belongs in the
  // submission summary, not on the working dashboard.
  // The mockup's static "Tuesday" becomes the real Dhaka day/date.
  const dayLabel = new Date().toLocaleDateString("en-GB", {
    weekday: "long", day: "numeric", month: "short", year: "numeric", timeZone: "Asia/Dhaka",
  });

  const earliestPromised =
    strip.promisedEarliest === null
      ? "No locked promise yet"
      : `Earliest ${new Date(`${strip.promisedEarliest}T00:00:00+06:00`).toLocaleDateString("en-GB", {
          day: "numeric", month: "short", year: "numeric", timeZone: "Asia/Dhaka",
        })}`;
  const stats: { value: string; label: string; href:string; sub?: string }[] = [
    { value: formatTaka(strip.outstanding), label: "Outstanding", href:"/dashboard/ledger" },
    { value: formatTaka(strip.overdue), label: "Overdue", href:"/dashboard/queue" },
    { value: formatTaka(strip.disputed), label: "Disputed — no ask", href:"/dashboard/disputes" },
    { value: formatTaka(strip.promised), label: "Promised", href:"/dashboard/promises", sub: earliestPromised },
    { value: formatTaka(strip.collected), label: "Collected", href:"/dashboard/settlement" },
    { value: String(strip.attention), label: "Needing attention", href:"/dashboard/queue" },
    {value:formatTaka(invoices.filter(i=>i.historical_hold).reduce((n,i)=>n+Number(i.accounting_remainder??0),0)),label:"Historical review",href:"/dashboard/settlement",sub:"Accounting remainder paused for review"},
  ];

  // --- The one chart: open invoices by due date -----------------------
  // What is still left to collect, in buckets relative to today. Zero
  // buckets stay visible — they are real zeros.
  const buckets = [
    { label: "Overdue", href:"/dashboard/queue", sub: "past due", test: (due: string) => due < todayISO },
    { label: "Due this week", sub: "within 7 days", test: (due: string) => due >= todayISO && due <= addDaysISO(todayISO, 7) },
    { label: "Due next week", sub: "8–14 days", test: (due: string) => due > addDaysISO(todayISO, 7) && due <= addDaysISO(todayISO, 14) },
    { label: "Due later", sub: "after 14 days", test: (due: string) => due > addDaysISO(todayISO, 14) },
  ];
  const aging = await Promise.all(buckets.map(async (b) => {
    const invs = invoices.filter((i) => i.status === "OPEN" && b.test(i.due_date));
    const value = (
      invs.map(i=>Number(i.collectible??0))
    ).reduce((s, v) => s + v, 0);
    return { label: b.label, sub: `${invs.length} invoice${invs.length === 1 ? "" : "s"}`, value, display: formatTaka(value) };
  }));

  return (
    <>
      <TopBar section="overview" />

      <div className="px-5 pb-24 pt-6 min-[901px]:px-7 min-[901px]:pt-[26px]">
        {/* Header */}
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <p className="font-mono text-[0.62rem] uppercase tracking-[0.18em] text-vault-muted">
              {dayLabel}
            </p>
            <h1 className="mt-1 font-vault text-[1.85rem] font-semibold leading-tight tracking-[-0.01em]">
              Overview
            </h1>
          </div>
          <a
            href="/dashboard/add-records"
            className="inline-flex min-h-[42px] items-center rounded-[10px] bg-vault-gold px-4 py-2.5 text-[0.85rem] font-bold text-white transition-colors hover:bg-vault-goldsoft"
          >
            + Add Records
          </a>
        </div>

        {/* First step (v0.11.16, review item 8; v0.12.0, §16 item 11;
            v0.16.0, P2 batch, audit J-P2-10): the full card shows ONLY
            while the distributor has no invoices — a working
            distributor does not need a permanent import card in the
            middle of the operational view. Once invoices exist it
            collapses to one line, the link to add records. */}
        {showChecklist && workspace ? (
        <OnboardingChecklist
          businessName={workspace.name}
          statusLine={checklistStatusLine}
          items={checklistItems}
          canDismiss={role === "admin"}
        />
        ) : invoices.length === 0 ? (
        <div className="mt-5 grid gap-3.5 lg:grid-cols-2">
        <section aria-label="First step" className="rounded-[14px] border border-vault-gold/40 bg-vault-gold/10 p-5">
          <Kicker>First step</Kicker>
          <h2 className="mt-2 font-vault text-[1.25rem] font-semibold">Import a khata</h2>
          <p className="mt-1 max-w-xl text-[0.9rem] leading-relaxed text-vault-muted">
            Photograph a khata or upload a spreadsheet. You confirm every entry.
          </p>
          <p className="mt-4 flex flex-wrap gap-2.5">
            <a
              href="/dashboard/add-records"
              className="inline-flex min-h-[44px] items-center rounded-[10px] bg-vault-gold px-5 py-2.5 text-[0.9rem] font-bold text-white transition-colors hover:bg-vault-goldsoft"
            >
              Import a khata →
            </a>
            <a
              href="/dashboard/add-records"
              className="inline-flex min-h-[44px] items-center rounded-[10px] border border-vault-gold/50 px-5 py-2.5 text-[0.9rem] font-semibold text-vault-ink transition-colors hover:border-vault-gold"
            >
              Add one invoice
            </a>
          </p>
        </section>
        {/* Getting Started preview (design audit item 6): the same
            real onboarding steps as /dashboard/onboarding, compact.
            When the full checklist above is showing this preview is
            not rendered — one ask, once. */}
        {checklistItems.length > 0 && (
        <section aria-label="Getting started" className={cardCls}>
          <Kicker>
            Getting started · {checklistItems.filter((i) => i.done).length} of {checklistItems.length} done
          </Kicker>
          <ul className="mt-3 divide-y divide-vault-gold/15">
            {checklistItems.slice(0, 5).map((item) => (
              <li key={item.label} className="flex items-center justify-between gap-3 py-2.5 text-sm">
                <span>
                  <span aria-hidden className={item.done ? "text-vault-gold" : "text-vault-muted"}>
                    {item.done ? "✓ " : "○ "}
                  </span>
                  <span className={item.done ? "text-vault-muted line-through" : "font-medium"}>{item.label}</span>
                </span>
                {!item.done && (
                  <a href={item.href} className="shrink-0 font-semibold text-vault-gold hover:text-vault-goldsoft">
                    Do it →
                  </a>
                )}
              </li>
            ))}
          </ul>
          <p className="mt-3 text-sm">
            <a href="/dashboard/onboarding" className="font-semibold text-vault-gold hover:text-vault-goldsoft">
              See all steps →
            </a>
          </p>
        </section>
        )}
        </div>
        ) : (
        <p className="mt-3 text-sm text-vault-muted">
          <a href="/dashboard/add-records" className="font-semibold text-vault-gold hover:text-vault-goldsoft">
            Import a khata →
          </a>
        </p>
        )}

        {/* The money strip (v0.15.0, Batch 4, audit J-P1-01): six
            operational figures, each defined once in
            lib/money-strip.ts. Promised carries its earliest date. */}
        {/* v0.21.2 (final audit B15): two tiles a row even on phones — the
            seven figures used to take ~900 px of scrolling one per row. */}
        {invoices.length > 0 && (<>
        <nav aria-label="Daily tasks" className="mt-4 flex flex-wrap gap-2 text-sm font-semibold">
          {invoices.some(i=>i.status==="DISPUTED") && <a className="inline-flex min-h-11 items-center rounded-lg border border-hairline px-3" href="/dashboard/disputes">Resolve disputed bills</a>}
          <a className="inline-flex min-h-11 items-center rounded-lg border border-hairline px-3" href="/dashboard/settlement">Check payments</a>
          <a className="inline-flex min-h-11 items-center rounded-lg border border-hairline px-3" href="/dashboard/queue">Review follow-ups</a>
        </nav>
        <div className="mt-[22px] grid grid-cols-2 gap-2.5 min-[481px]:gap-3 min-[901px]:grid-cols-3">
          {stats.map((s) => (
            <a href={s.href}
              key={s.label}
              className={`min-w-0 rounded-[14px] border border-hairline bg-vault-panel p-3 min-[481px]:p-4 ${s.label==="Historical review" ? "col-span-2 min-[901px]:col-span-3" : ""}`}
            >
              <b className="block break-words font-vault text-[1.3rem] font-semibold leading-none text-vault-goldsoft min-[481px]:text-[1.7rem]">{s.value}</b>
              <span className="mt-1 block font-mono text-[0.68rem] uppercase tracking-[0.12em] text-vault-muted">{s.label}</span>
              {s.sub && (
                <span className="mt-1 block text-[0.8rem] text-vault-muted">{s.sub}</span>
              )}
            </a>
          ))}
        </div>

        {/* The one chart (v0.15.0, J-P1-01): open invoices by due
            date. The collections-over-time, outstanding-vs-collected
            and by-source charts are gone — they repeated strip
            figures or cut the same money a second way. */}
        <div className="mt-3.5">
          <section aria-label="Open invoices by due date" className={cardCls}>
            <Kicker>Open invoices by due date</Kicker>
            <h2 className="mt-2 font-vault text-[1.18rem] font-semibold">What is left to collect</h2>
            <div className="mt-5">
              <VBarChart bars={aging} />
            </div>
          </section>
        </div>
        </>)}

        {/* RETAILER LINKS — with a visible button to the retailer
            view (v0.11.11, review item 24): the link used to sit only
            in the footer at the very bottom of the page. The footer
            is gone (v0.11.16): this button is the way to the retailer
            view now. */}
        <section id="retailer-links" className={`mt-3.5 ${cardCls}`}>
          <div className="text-left">
            <Kicker>Retailer links</Kicker>
          </div>
          <RetailerLinkPanel shops={shops.map((s) => ({ id: s.id, name: s.name, phone: s.phone }))} />
          <p className="mt-5">
            <a
              href="/retailer"
              className="inline-block rounded-lg border border-vault-gold/60 px-5 py-2.5 text-sm font-bold text-vault-gold transition-colors hover:border-vault-gold hover:text-vault-goldsoft"
            >
              Retailer view →
            </a>
          </p>
        </section>

      </div>
    </>
  );
}
