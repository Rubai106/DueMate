"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { csrfHeaders } from "@/lib/csrf-client";
import { formatDateBD } from "@/lib/dates";
import { formatTaka } from "@/lib/format";
import { displayUsername, ghostBtn } from "@/lib/ui";

// v0.24.0 — proposals awaiting the retailer, with the one action staff
// have: withdraw. Confirmation belongs to the retailer alone.
// v0.28.0 — compact rows: terms first, then who said what; the button waits
// for the server and an error stays next to the list.
export interface ProposalView { id: number; shopId: number; shopName: string; invoiceNumber: string; amount: number; date: string;
  proposedBy: string; retailerSaidYes: boolean; channel: string; recordedBy: string; createdAt: string }
const CH: Record<string, string> = { phone: "phone call", in_person: "in person", visit: "shop visit", dashboard: "dashboard" };
const dhakaDay = (iso: string) => new Date(iso).toLocaleDateString("en-CA", { timeZone: "Asia/Dhaka" });

export default function ProposalList({ rows }: { rows: ProposalView[] }) {
  const router = useRouter();
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState<number | null>(null);
  async function withdraw(id: number) {
    setBusy(id); setMsg(null);
    try {
      const r = await fetch(`/api/proposals/${id}`, { method: "POST", headers: { ...csrfHeaders(), "Content-Type": "application/json" }, body: JSON.stringify({ action: "withdraw" }) });
      const b = await r.json().catch(() => ({}));
      setMsg(r.ok ? { ok: true, text: "Proposal withdrawn." } : { ok: false, text: b.error ?? "Not withdrawn." });
      router.refresh();
    } catch { setMsg({ ok: false, text: "No answer from the server. Refresh to check before trying again." }); }
    finally { setBusy(null); }
  }
  return (
    <div>
      {rows.length === 0 && <p className="text-sm text-vault-muted">No proposals are waiting for a retailer.</p>}
      <ul className="divide-y divide-hairline">{rows.map((p) => (
        <li key={p.id} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 py-3.5 text-[0.95rem]">
          <div className="min-w-0 flex-1 basis-64">
            <p><a className="font-semibold text-vault-gold hover:text-vault-goldsoft" href={`/dashboard/shops/${p.shopId}`}>{p.shopName}</a> · {p.invoiceNumber}</p>
            <p className="text-xs text-vault-muted">{p.proposedBy === "retailer" ? "Retailer's proposal" : "Our proposal"} · {CH[p.channel] ?? p.channel}
              {p.retailerSaidYes ? " · said yes in conversation — not yet confirmed" : ""} · recorded by {displayUsername(p.recordedBy)} · {formatDateBD(dhakaDay(p.createdAt))}</p>
          </div>
          <p className="tabular-nums"><b className="font-semibold">{formatTaka(p.amount)}</b> by {formatDateBD(p.date)}</p>
          <button type="button" className={`${ghostBtn} min-h-11`} disabled={busy !== null} onClick={() => void withdraw(p.id)}>{busy === p.id ? "Withdrawing…" : "Withdraw"}</button>
        </li>))}</ul>
      {msg && <p role={msg.ok ? "status" : "alert"} className={`mt-2 text-sm font-medium ${msg.ok ? "text-accent" : "text-[#b3261e]"}`}>{msg.text}</p>}
    </div>
  );
}
