import { cardCls, Kicker, TopBar } from "../ui";
import { dashboardSession } from "../tenant";
import { listPartnerKeys, listWebhookEndpoints, listDeliveries } from "@/lib/partner";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

// Partner integrations, read-only status: API keys (prefix only, never
// the secret), webhook endpoints, and recent deliveries for this
// workspace. Issuing/revoking stays on the owner API routes; this page
// never writes and can never move money.
export default async function PartnerPage() {
  const { distributorId } = await dashboardSession();
  const [keys, endpoints, deliveries] = await Promise.all([
    listPartnerKeys(distributorId), listWebhookEndpoints(distributorId), listDeliveries(distributorId, 20),
  ]);
  const rows = (items: any[], empty: string, render: (r: any) => string) => (
    items.length === 0
      ? <p className="text-sm text-vault-muted">{empty}</p>
      : <ul className="space-y-1 text-sm break-words">{items.map((r: any) => <li key={r.id}>{render(r)}</li>)}</ul>
  );
  return (
    <>
      <TopBar section="partner" />
      <main className="mx-auto max-w-5xl space-y-4 p-4">
        <div>
          <Kicker>Partner integrations</Kicker>
          <h1 className="text-2xl font-semibold">Partner API &amp; webhooks</h1>
          <p className="text-sm text-vault-muted">Read-only status for this workspace. Keys are shown by prefix only; webhook deliveries are signed and retried, and can never create or settle a ledger entry.</p>
        </div>
        <section className={cardCls}><h2 className="font-semibold">API keys</h2>
          {rows(keys as any[], "No partner API keys issued.", (k) => `${k.label} · ${k.key_prefix}… · ${(k.scopes ?? []).join(", ")}${k.revoked_at ? " · revoked" : ""}`)}
        </section>
        <section className={cardCls}><h2 className="font-semibold">Webhook endpoints</h2>
          {rows(endpoints as any[], "No webhook endpoints registered.", (e) => `${e.url} · ${(e.events ?? []).join(", ")} · ${e.active ? "active" : "disabled"}`)}
        </section>
        <section className={cardCls}><h2 className="font-semibold">Recent deliveries</h2>
          {rows(deliveries as any[], "No webhook deliveries yet.", (d) => `${d.event_type} · ${d.status} · attempts ${d.attempts}${d.response_status ? ` · HTTP ${d.response_status}` : ""}`)}
        </section>
      </main>
    </>
  );
}
