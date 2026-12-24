import { dashboardSession } from "../tenant";
import { Card, Chip, Icon, Notice, Page, PageHeader, Section, secondaryBtn } from "../kit";
import { Meter } from "../charts";
import { TopBar } from "../ui";
import { currentPlan, workspaceUsage } from "@/lib/intelligence-db";
import { entitlement } from "@/lib/intelligence";
import { effectivePlan } from "@/lib/plans";
import { formatCount } from "@/lib/format";
import { isOwner } from "@/lib/roles";
import Calculator from "./Calculator";
export const dynamic = "force-dynamic"; export const runtime = "nodejs";
// Settings · Plan: what is used against the real limits, a break-even
// calculator (assumptions, labelled), and the full export. No invented price
// or savings.
export default async function BusinessPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const sp = await searchParams; const { distributorId, role } = await dashboardSession();
  if (!isOwner(role)) return (<><TopBar section="business" hideTitle /><Page><PageHeader title="Plan" /><div className="mt-5 max-w-2xl"><Notice tone="info">Only the owner can open Plan & business.</Notice></div></Page></>);
  const [assigned, usage, now] = await Promise.all([currentPlan(distributorId), workspaceUsage(distributorId), effectivePlan(distributorId)]);
  // An assigned plan has its own end date. Without one the limits are those of
  // the workspace's status (the ones the server enforces), and only a trial ends.
  const plan = assigned ?? now.plan;
  const ent = entitlement({ ...plan, features: plan.features ?? {} }, { shops: usage.shops, invoices: usage.invoices, staff: usage.staff, ai: usage.ai }, assigned ? assigned.trial_ends_at : now.status === "trial" ? now.trialEndsAt : null);
  // An explicit 0% must stay 0; only a missing or non-numeric value falls back.
  const reductionPct = sp.reduction !== undefined && sp.reduction !== "" && Number.isFinite(Number(sp.reduction)) ? Number(sp.reduction) : 25;
  const start = { staff: String(Number(sp.staff) || 2), hours: String(Number(sp.hours) || 40), rate: String(Number(sp.rate) || 200), reduction: String(reductionPct), price: sp.price ?? "", other: String(Number(sp.other) || 0) };
  // AI figures appear once AI has been used, or where the plan limits them.
  const rows = ent.rows.filter((x) => x.key !== "ai" || x.used > 0 || x.max !== null);
  const small = [usage.imports > 0 && `${formatCount(usage.imports)} file${usage.imports === 1 ? "" : "s"} imported`, usage.aiRequests > 0 && `${formatCount(usage.aiRequests)} AI requests in all`,
    usage.audioUnknownEvents > 0 ? "AI audio time unknown" : usage.audioSeconds !== null && `${Math.round(usage.audioSeconds)} seconds of AI audio`].filter(Boolean).join(" · ");
  return (
    <>
      <TopBar section="business" hideTitle />
      <Page>
        <PageHeader title="Plan" />
        <section aria-label="Your plan" className="mt-5 grid gap-x-12 gap-y-6 rounded-2xl border border-hairline p-5 sm:p-6 lg:grid-cols-[17rem_minmax(0,1fr)]">
          <div className="lg:border-r lg:border-hairline lg:pr-8">
            <p className="text-[1.35rem] font-bold leading-tight tracking-[-0.02em]">{plan.name.replace(/ \(pricing not set\)$/, "")}</p>
            <p className="mt-1 text-[0.95rem] text-vault-muted">{ent.priceLabel === "Pricing not yet set" ? "No charge today" : ent.priceLabel}</p>
            <p className="mt-3"><Chip tone={ent.phase === "active" ? "ok" : "warn"}>{ent.phase === "active" ? "Active" : ent.phase === "grace" ? "Grace period" : "Ended, records kept"}</Chip></p>
          </div>
          <div id="usage">
            <h2 className="sr-only">Usage</h2>
            <div className={`grid gap-x-10 gap-y-6 sm:grid-cols-3 ${rows.every((x) => x.max === null) ? "grid-cols-3 max-sm:gap-x-4" : ""}`}>
              {rows.map((x) => x.max === null
                ? <div key={x.key}><p className="font-mono text-[1.9rem] font-bold leading-tight tracking-[-0.03em] tabular-nums">{formatCount(x.used)}</p><p className="font-semibold">{USAGE_LABEL[x.key] ?? x.key}</p><p className="text-sm text-vault-muted">No limit</p></div>
                : <div key={x.key}><Meter label={USAGE_LABEL[x.key] ?? x.key} value={x.used} max={x.max} />{x.state === "reached" ? <p className="mt-2"><Chip tone="warn">Limit reached</Chip></p> : x.state === "warning" ? <p className="mt-2"><Chip tone="warn">Near the limit</Chip></p> : null}</div>)}
            </div>
            <p className="mt-5 text-sm text-vault-muted">{small && <>{small}. </>}Your records are never deleted when a plan ends or changes.</p>
          </div>
        </section>

        <Section id="simulator" title="Is it worth it?" className="mt-10" actions={<Chip tone="muted">Your assumptions, not results</Chip>}>
          <div className="pt-5"><Calculator start={start} /></div>
        </Section>

        <Card id="export" className="mt-10">
          <div className="flex flex-wrap items-center justify-between gap-x-8 gap-y-4 py-2 sm:px-2">
            <div className="flex min-w-0 items-start gap-3"><Icon name="download" className="mt-0.5 h-6 w-6 shrink-0 text-vault-gold" /><div>
              <h2 className="text-[1.1rem] font-bold">Your data is yours</h2>
              <p className="text-[0.95rem] text-vault-muted">Every record in one file, with a list to check that nothing is missing.</p></div></div>
            <a className={secondaryBtn + " py-2 text-center max-sm:w-full"} href="/api/export/workspace">Download complete workspace export</a>
          </div>
        </Card>
        <a href="/dashboard/impact" className="mt-4 inline-flex min-h-11 items-center text-[0.95rem] font-semibold text-vault-gold hover:text-vault-goldsoft">What your own records show: Impact →</a>
      </Page>
    </>
  );
}

const USAGE_LABEL: Record<string, string> = { shops: "Retailers", invoices: "Bills", staff: "Team accounts", ai: "AI requests this month" };
