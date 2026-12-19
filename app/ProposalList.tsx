"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { csrfHeaders } from "@/lib/csrf-client";
import { formatTaka } from "@/lib/format";

// v0.24.0 — proposals awaiting the retailer, with the one action staff
// have: withdraw. Confirmation belongs to the retailer alone.
export interface ProposalView { id: number; shopId: number; shopName: string; invoiceNumber: string; amount: number; date: string;
  proposedBy: string; retailerSaidYes: boolean; channel: string; recordedBy: string; createdAt: string }
const CH: Record<string, string> = { phone: "phone call", in_person: "in person", visit: "shop visit", dashboard: "dashboard" };

export default function ProposalList({ rows }: { rows: ProposalView[] }) {
  const router = useRouter();
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  if (rows.length === 0) return <p className="mt-2 text-sm text-vault-muted">No proposals are waiting for a retailer.</p>;
  return (
    <div className="mt-2">
      {msg && <p role="status" className="text-sm">{msg}</p>}
      <ul className="divide-y divide-hairline">{rows.map((p) => (
        <li key={p.id} className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm">
          <span><a className="font-semibold text-vault-gold" href={`/dashboard/shops/${p.shopId}`}>{p.shopName}</a> · {p.invoiceNumber} · {formatTaka(p.amount)} by {p.date}
            <span className="block text-xs text-vault-muted">{p.proposedBy === "retailer" ? "Retailer's proposal" : "Our proposal"} · {CH[p.channel] ?? p.channel}
              {p.retailerSaidYes ? " · said yes in conversation — not yet confirmed" : ""} · recorded by {p.recordedBy} · {p.createdAt.slice(0, 10)}</span></span>
          <button className="min-h-11 rounded-lg border border-hairline px-3 font-semibold" disabled={busy} onClick={async () => {
            setBusy(true);
            const r = await fetch(`/api/proposals/${p.id}`, { method: "POST", headers: { ...csrfHeaders(), "Content-Type": "application/json" }, body: JSON.stringify({ action: "withdraw" }) });
            const b = await r.json().catch(() => ({}));
            setBusy(false); setMsg(r.ok ? "Proposal withdrawn." : b.error ?? "Not withdrawn."); router.refresh();
          }}>Withdraw</button>
        </li>))}</ul>
    </div>
  );
}
