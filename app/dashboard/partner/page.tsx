import { cardCls, Kicker, TopBar } from "../ui";
import { dashboardSession } from "../tenant";
import { listPartnerKeys, listWebhookEndpoints, listDeliveries } from "@/lib/partner";
import { webhookDeliveryCounts } from "@/lib/webhook-sender";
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
  if (!isOwner(role)) return (<><TopBar section="partner" /><p className="m-7 rounded-md border border-hairline bg-vault-panel px-4 py-3 text-sm">Only the owner can open Partner API.</p></>);
  const [keys, endpoints, deliveries, backlog] = await Promise.all([
    listPartnerKeys(distributorId), listWebhookEndpoints(distributorId), listDeliveries(distributorId, 20),
    webhookDeliveryCounts(distributorId).catch(() => ({ pending: 0, failed: 0, delivered: 0 })),
  ]);
  const rows = (items: any[], render: (r: any) => string) => (
    items.length === 0
      ? null
      : <ul className="mt-3 space-y-1 break-words border-t border-hairline pt-3 text-sm">{items.map((r: any) => <li key={r.id}>{render(r)}</li>)}</ul>
  );
  const activeKeys = (keys as any[]).filter((k) => !k.revoked_at).length;
  const activeEndpoints = (endpoints as any[]).filter((e) => e.active).length;
  const cards = [
    {
      label: "API keys",
      status: keys.length === 0
        ? "No keys issued yet"
        : `${activeKeys} active key${activeKeys === 1 ? "" : "s"}`,
      empty: "No partner API keys issued.",
      next: "Keys are issued by the platform admin — there is no self-serve key. Ask your admin to enable partner access for this workspace; the raw key is shown once, at issue time.",
      list: rows(keys as any[], (k) => `${k.label} · ${k.key_prefix}… · ${(k.scopes ?? []).join(", ")}${k.revoked_at ? " · revoked" : ""}`),
    },
    {
      label: "Webhook endpoints",
      status: endpoints.length === 0
        ? "None registered"
        : `${activeEndpoints} active endpoint${activeEndpoints === 1 ? "" : "s"}`,
      empty: "No webhook endpoints registered.",
      next: "The workspace owner registers an HTTPS endpoint (POST /api/partner/v1/webhooks) to receive signed events when invoices are paid or disputed. The signing secret is shown once.",
      list: rows(endpoints as any[], (e) => `${e.url} · ${(e.events ?? []).join(", ")} · ${e.active ? "active" : "disabled"}`),
    },
    {
      label: "Recent deliveries",
      status: deliveries.length === 0
        ? "No deliveries yet"
        : `${deliveries.length} recent deliver${deliveries.length === 1 ? "y" : "ies"}`,
      empty: "No webhook deliveries yet.",
      next: `Backlog: ${backlog.pending} pending · ${backlog.failed} exhausted (failed) · ${backlog.delivered} delivered. Retries run on the scheduled tick ping; on the free host they wait while the instance sleeps.`,
      list: rows(deliveries as any[], (d) => `${d.event_type} · ${d.status} · attempts ${d.attempts}${d.response_status ? ` · HTTP ${d.response_status}` : ""}`),
    },
  ];
  return (
    <>
      <TopBar section="partner" />
      <div className="px-5 pb-24 pt-6 min-[901px]:px-7 min-[901px]:pt-[26px]">
        <Kicker>Partner integrations</Kicker>
        <h2 className="mt-2 font-vault text-[1.5rem] font-semibold leading-tight tracking-[-0.01em] text-vault-ink">Partner API &amp; webhooks</h2>
        <p className="mt-2 max-w-3xl text-sm leading-relaxed text-vault-muted">Read-only status for this workspace. Keys are shown by prefix only; webhook deliveries are signed and retried, and can never create or settle a ledger entry.</p>
        <div className="mt-6 grid gap-4 lg:grid-cols-3 lg:items-start">
          {cards.map((c) => (
            <section key={c.label} className={cardCls} aria-label={c.label}>
              <h3 className="font-mono text-[11px] font-semibold uppercase tracking-[0.25em] text-vault-gold">{c.label}</h3>
              <p className="mt-2 font-vault text-[1.15rem] font-semibold">{c.status}</p>
              {c.list ?? <p className="mt-1 text-sm text-vault-muted">{c.empty}</p>}
              <p className="mt-3 text-sm leading-relaxed text-vault-muted">{c.next}</p>
            </section>
          ))}
        </div>
        <section className={cardCls + " mt-4"} aria-label="What partners can and cannot do">
          <h3 className="font-vault text-[1.05rem] font-semibold">What partners can and cannot do</h3>
          <p className="mt-1 text-sm leading-relaxed text-vault-muted">
            Partner access is read-only: it can read invoices and receive events, and can never
            create or settle a ledger entry. Full guide:{" "}
            <a href={DOCS_URL} target="_blank" rel="noreferrer" className="font-semibold text-vault-gold hover:text-vault-goldsoft">
              Partner API documentation →
            </a>
          </p>
        </section>
      </div>
    </>
  );
}
