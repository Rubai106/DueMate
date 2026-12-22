import { Card, Chip, Facts, Notice, Page, PageHeader, WithRail, tableCls, tdCls, thCls, type Tone } from "../kit";
import { TopBar } from "../ui";
import { dashboardSession } from "../tenant";
import { listPartnerKeys, listWebhookEndpoints, listDeliveries } from "@/lib/partner";
import { webhookDeliveryCounts } from "@/lib/webhook-sender";
import { dhakaTodayISO, formatDateBD } from "@/lib/dates";
import { isOwner } from "@/lib/roles";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

// Partner integrations, read-only status: API keys (prefix only, never
// the secret), webhook endpoints, and recent deliveries for this
// workspace. Issuing/revoking stays on the owner API routes; this page
// never writes and can never move money. Each card states where things
// stand and what to do next, so an empty workspace still reads as a
// next step rather than a dead end.
const DOCS_URL = "https://github.com/Rubai106/DueMate/blob/main/docs/PARTNER-INTEGRATION.md";

export default async function PartnerPage() {
  const { distributorId, role } = await dashboardSession();
  if (!isOwner(role)) return (<><TopBar section="partner" hideTitle /><Page><PageHeader title="Partner API" /><div className="mt-5 max-w-2xl"><Notice tone="info">Only the owner can open Partner API.</Notice></div></Page></>);
  const [keys, endpoints, deliveries, backlog] = await Promise.all([
    listPartnerKeys(distributorId), listWebhookEndpoints(distributorId), listDeliveries(distributorId, 20),
    webhookDeliveryCounts(distributorId).catch(() => ({ pending: 0, failed: 0, delivered: 0 })),
  ]);
  const activeKeys = (keys as any[]).filter((k) => !k.revoked_at).length;
  const activeEndpoints = (endpoints as any[]).filter((e) => e.active).length;
  const day = (v: unknown) => (v ? formatDateBD(dhakaTodayISO(new Date(v as string))) : "—");
  const chip = (n: number) => <Chip tone={n ? "ok" : "muted"}>{n ? `${n} active` : "None"}</Chip>;
  // v0.28.0: a table where there are rows, one line on how to start where
  // there are none, and the limits of partner access beside them.
  return (
    <>
      <TopBar section="partner" hideTitle />
      <Page>
        <PageHeader title={<>Partner API &amp; webhooks</>} sub="Let another system read your invoices and hear when they change." />
        <WithRail className="mt-5" rail={
          <Card id="limits" title="What partners can and cannot do">
            <Facts rows={[["Read invoices", "Yes"], ["Receive events", "Yes"], ["Create or change a ledger entry", "Never"], ["Record or settle a payment", "Never"], ["See shop names or phone numbers", "Never"]]} />
            <a href={DOCS_URL} target="_blank" rel="noreferrer" className="mt-3 inline-flex min-h-11 items-center text-sm font-semibold text-vault-gold hover:text-vault-goldsoft">Partner API documentation →</a>
          </Card>
        }>
          <Card id="keys" title="API keys" chip={chip(activeKeys)}>
            {keys.length > 0 ? (
              <Table head={["Name", "Key", "Can", "Last used", ""]} rows={(keys as any[]).map((k) => [k.label, <code key="k" className="font-mono">{k.key_prefix}…</code>, (k.scopes ?? []).join(", "), day(k.last_used_at), k.revoked_at ? <Chip key="s" tone="muted">Revoked</Chip> : <Chip key="s" tone="ok">Active</Chip>])} />
            ) : <p className="text-sm">No keys issued yet. The DueMate team issues them — ask to enable partner access for this workspace.</p>}
            <p className="mt-2 text-xs text-vault-muted">The full key is shown once, when it is issued. After that you see only its first characters.</p>
          </Card>

          <Card id="endpoints" title="Webhook endpoints" chip={chip(activeEndpoints)}>
            {endpoints.length > 0 ? (
              <Table head={["Address", "Events", ""]} rows={(endpoints as any[]).map((e) => [e.url, (e.events ?? []).join(", "), e.active ? <Chip key="s" tone="ok">Active</Chip> : <Chip key="s" tone="muted">Disabled</Chip>])} />
            ) : <p className="text-sm">None registered. The owner registers an HTTPS address with <code className="font-mono text-[0.8rem] [overflow-wrap:anywhere]">POST /api/partner/v1/webhooks</code>.</p>}
            <p className="mt-2 text-xs text-vault-muted">Every event is signed. The signing secret is shown once.</p>
          </Card>

          <Card id="deliveries" title="Recent deliveries" chip={backlog.failed ? <Chip tone="stop">{backlog.failed} failed</Chip> : backlog.pending ? <Chip tone="warn">{backlog.pending} waiting</Chip> : undefined}
            footer="Retries run on the scheduled tick ping; on the free host they wait while the instance sleeps.">
            {deliveries.length > 0 ? (
              <Table head={["Event", "When", "Attempts", "Answer", ""]} rows={(deliveries as any[]).map((d) => [d.event_type, day(d.created_at), d.attempts, d.response_status ? `HTTP ${d.response_status}` : "—", <Chip key="s" tone={(DELIVERY[d.status] ?? "muted") as Tone}>{d.status}</Chip>])} />
            ) : <p className="text-sm">No deliveries yet.</p>}
            <p className="mt-2 text-xs text-vault-muted">All time: {backlog.delivered} delivered · {backlog.pending} waiting · {backlog.failed} failed after every retry.</p>
          </Card>
        </WithRail>
      </Page>
    </>
  );
}

const DELIVERY: Record<string, string> = { delivered: "ok", pending: "warn", failed: "stop" };

function Table({ head, rows }: { head: string[]; rows: React.ReactNode[][] }) {
  return (
    <div className="-mx-1 overflow-x-auto">
      <table className={tableCls}>
        <thead><tr>{head.map((h, i) => <th key={i} scope="col" className={thCls}>{h || <span className="sr-only">Status</span>}</th>)}</tr></thead>
        <tbody>{rows.map((cells, i) => <tr key={i}>{cells.map((c, j) => <td key={j} className={tdCls + " [overflow-wrap:anywhere]"}>{c}</td>)}</tr>)}</tbody>
      </table>
    </div>
  );
}
