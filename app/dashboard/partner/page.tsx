import type { ReactNode } from "react";
import { Chip, Disclosure, Icon, Notice, Page, PageHeader, secondaryBtn } from "../kit";
import { TopBar } from "../ui";
import { dashboardSession } from "../tenant";
import { listPartnerKeys, listWebhookEndpoints, listDeliveries } from "@/lib/partner";
import { webhookDeliveryCounts } from "@/lib/webhook-sender";
import { supportContact } from "@/lib/support";
import { dhakaTodayISO, formatDateBD } from "@/lib/dates";
import { isOwner } from "@/lib/roles";
import { CopyBlock, DeliveryStrip, type Delivery } from "./PartnerTools";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

// Partner API, read-only: what leaves DueMate, what can never come in, and the
// three steps to connect with their real state (keys by prefix only, never the
// secret). Issuing and registering stay on the owner's API routes; this page
// never writes and can never move money.
const DOCS_URL = "https://github.com/Rubai106/DueMate/blob/main/docs/PARTNER-INTEGRATION.md";
const REQUEST = `POST /api/partner/v1/webhooks
Content-Type: application/json

{ "url": "https://your-system.example/duemate",
  "events": ["invoice.created"] }`;

/** One line between two boxes: an arrow that goes through, or one that is stopped. */
function Flow({ text, blocked }: { text: string; blocked?: boolean }) {
  return (
    <div className={`flex items-center gap-3 text-[0.95rem] ${blocked ? "text-[#8e2318]" : "text-[#0a6646]"}`}>
      <span className="min-w-0 font-semibold md:order-2 md:hidden">{text}</span>
      <span className="hidden w-full md:block"><span className="block text-center font-semibold leading-snug">{text}</span>
        <span aria-hidden="true" className={`mt-1.5 flex items-center ${blocked ? "flex-row-reverse" : ""}`}><span className={`h-0 flex-1 border-t-2 ${blocked ? "border-dashed border-[#d9604f]" : "border-[#0b7a54]"}`} />{blocked ? <><Icon name="x" className="h-5 w-5" /><span className="h-0 w-1/3 border-t-2 border-dashed border-[#d9604f]" /></> : <Icon name="arrow" className="-ml-2 h-5 w-5" />}</span></span>
      <Icon name={blocked ? "x" : "check"} className="order-first h-5 w-5 shrink-0 md:hidden" />
    </div>
  );
}
const Box = ({ icon, title, children }: { icon: "receipt" | "link"; title: string; children: ReactNode }) => (
  <div className="flex flex-col justify-center rounded-2xl border border-hairline bg-surface px-5 py-5"><Icon name={icon} className="h-6 w-6 text-vault-gold" /><p className="mt-2 text-[1.1rem] font-bold">{title}</p><p className="text-[0.95rem] text-vault-muted">{children}</p></div>
);

export default async function PartnerPage() {
  const { distributorId, role } = await dashboardSession();
  if (!isOwner(role)) return (<><TopBar section="partner" hideTitle /><Page><PageHeader title="Partner API" /><div className="mt-5 max-w-2xl"><Notice tone="info">Only the owner can open Partner API.</Notice></div></Page></>);
  const [keys, endpoints, deliveries, backlog] = await Promise.all([
    listPartnerKeys(distributorId), listWebhookEndpoints(distributorId), listDeliveries(distributorId, 20),
    webhookDeliveryCounts(distributorId).catch(() => ({ pending: 0, failed: 0, delivered: 0 })),
  ]);
  const live = (k: any) => !k.revoked_at && !(k.expires_at && new Date(k.expires_at) <= new Date());
  const activeKeys = (keys as any[]).filter(live).length;
  const activeEndpoints = (endpoints as any[]).filter((e) => e.active).length;
  const day = (v: unknown) => (v ? formatDateBD(dhakaTodayISO(new Date(v as string))) : "never");
  const strip = (deliveries as any[]).map((d): Delivery => ({ id: Number(d.id), event: d.event_type, when: day(d.created_at), attempts: Number(d.attempts), answer: d.response_status ? `HTTP ${d.response_status}` : "none yet", status: d.status === "delivered" || d.status === "failed" ? d.status : "pending" })).reverse();
  const done = [activeKeys > 0, activeEndpoints > 0, backlog.delivered > 0], next = done.indexOf(false), support = supportContact();
  const muted = "text-[0.95rem] text-vault-muted";
  const steps: [id: string, title: string, chip: ReactNode, body: ReactNode][] = [
    ["keys", "API keys", activeKeys ? <Chip tone="ok">{activeKeys} active</Chip> : <Chip>None yet</Chip>, <>
      {keys.length > 0 ? <ul className="divide-y divide-hairline">{(keys as any[]).map((k) => (
        <li key={k.id ?? k.key_prefix} className="flex flex-wrap items-center gap-x-5 gap-y-1 py-2.5 text-[0.95rem]"><b className="font-semibold">{k.label}</b><code>{k.key_prefix}…</code><span className="text-vault-muted">Last used: {day(k.last_used_at)}</span><span className="ml-auto">{live(k) ? <Chip tone="ok">Active</Chip> : <Chip>{k.revoked_at ? "Revoked" : "Expired"}</Chip>}</span></li>))}</ul>
        : <div className="flex flex-wrap items-center gap-x-5 gap-y-3"><p className={muted}>The DueMate team issues the first key for your workspace.</p>
          <a href={support ? support.href : "/help#contact"} className={secondaryBtn}>Ask for access</a></div>}
      <p className="mt-2 text-sm text-vault-muted">The full key is shown once. After that you see only its first letters.</p></>],
    ["endpoints", "Webhook endpoints", activeEndpoints ? <Chip tone="ok">{activeEndpoints} active</Chip> : <Chip>None yet</Chip>, <>
      {endpoints.length > 0 ? <ul className="divide-y divide-hairline">{(endpoints as any[]).map((e) => (
        <li key={e.id ?? e.url} className="flex flex-wrap items-center gap-x-5 gap-y-1 py-2.5 text-[0.95rem]"><b className="min-w-0 font-semibold [overflow-wrap:anywhere]">{e.url}</b><span className="text-vault-muted">{(e.events ?? []).join(", ")}</span><span className="ml-auto">{e.active ? <Chip tone="ok">Active</Chip> : <Chip>Off</Chip>}</span></li>))}</ul>
        : <p className={muted}>The secure (https) address where your other system listens.</p>}
      <Disclosure summary="For your developer" className="mt-1"><p className="mb-2">Send this while signed in as the owner. Every event is signed; the signing secret is shown once, in the answer.</p><CopyBlock text={REQUEST} />
        <a href={DOCS_URL} target="_blank" rel="noreferrer" className="inline-flex min-h-11 items-center font-semibold text-vault-gold hover:text-vault-goldsoft">Partner API documentation →</a></Disclosure></>],
    ["deliveries", "Recent deliveries", backlog.failed ? <Chip tone="stop">{backlog.failed} failed</Chip> : backlog.pending ? <Chip tone="warn">{backlog.pending} waiting</Chip> : backlog.delivered ? <Chip tone="ok">{backlog.delivered} delivered</Chip> : <Chip>None yet</Chip>, <>
      {strip.length > 0 ? <DeliveryStrip list={strip} /> : <p className={muted}>Each new bill is sent to that address, and shown here.</p>}
      {strip.length > 0 && <p className="mt-3 text-sm text-vault-muted">All time: {backlog.delivered} delivered · {backlog.pending} waiting · {backlog.failed} failed. A failed delivery is tried again automatically.</p>}</>],
  ];
  return (
    <>
      <TopBar section="partner" hideTitle />
      <Page>
        <PageHeader title={<>Partner API &amp; webhooks</>} sub="Let another system read your bills and hear about new ones. Most businesses do not need this." />
        <section aria-label="What partners can and cannot do" className="mt-6 grid gap-4 rounded-2xl bg-[#f3f7f5] p-4 sm:p-6 md:grid-cols-[minmax(0,1fr)_minmax(0,1.15fr)_minmax(0,1fr)] md:gap-6">
          <Box icon="receipt" title="DueMate">Your bills and payments</Box>
          <div className="grid content-center gap-4 max-md:px-1 md:gap-5">
            <Flow text="Bill number, amount, due date" />
            <Flow text="A message for each new bill" />
            <Flow text="Cannot change a bill or record a payment" blocked />
          </div>
          <Box icon="link" title="Your other system">Accounting, stock or reports</Box>
          <p className="flex items-center gap-2 text-[0.95rem] md:col-span-3"><Icon name="shield" className="h-5 w-5 shrink-0 text-vault-gold" />Partners never see shop names or phone numbers.</p>
        </section>

        <ol className="mt-8">
          {steps.map(([id, title, chip, body], k) => (
            <li key={id} id={id} className="grid scroll-mt-6 grid-cols-[2.5rem_minmax(0,1fr)] gap-x-3 sm:gap-x-4">
              <span aria-hidden="true" className="flex flex-col items-center"><span className={`grid h-10 w-10 place-items-center rounded-full font-bold ${done[k] ? "bg-accent text-white" : k === next ? "bg-[#fbeec2] text-[#6b4a00]" : "border-2 border-hairline text-vault-muted"}`}>{done[k] ? "✓" : k + 1}</span>{k < 2 && <span className="w-0.5 flex-1 bg-hairline" />}</span>
              <div className="min-w-0 pb-8"><div className="flex min-h-10 flex-wrap items-center gap-x-3 gap-y-1"><h2 className="text-[1.1rem] font-bold">{title}</h2>{chip}</div><div className="mt-1.5">{body}</div></div>
            </li>
          ))}
        </ol>
      </Page>
    </>
  );
}
