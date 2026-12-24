"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { csrfHeaders } from "@/lib/csrf-client";
import { dhakaTodayISO, formatDateBD } from "@/lib/dates";
import { displayUsername } from "@/lib/ui";
import { toast } from "./dashboard/Toasts";
import { PromiseRow, PromiseTable, rowBtn } from "./PromiseTable";

// v0.24.0 — proposals awaiting the retailer, with the one action staff
// have: withdraw. Confirmation belongs to the retailer alone.
// v0.28.0 — compact rows: terms first, then who said what; the button waits
// for the server and an error stays next to the list.
export interface ProposalView { id: number; shopId: number; shopName: string; invoiceNumber: string; amount: number; date: string;
  proposedBy: string; retailerSaidYes: boolean; channel: string; recordedBy: string; createdAt: string; outstanding: number | null }
const CH: Record<string, string> = { phone: "phone call", in_person: "in person", visit: "shop visit", dashboard: "dashboard" };
const dhakaDay = (iso: string) => new Date(iso).toLocaleDateString("en-CA", { timeZone: "Asia/Dhaka" });

export default function ProposalList({ rows }: { rows: ProposalView[] }) {
  const router = useRouter(), today = dhakaTodayISO();
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState<number | null>(null);
  async function withdraw(id: number) {
    setBusy(id); setMsg(null);
    try {
      const r = await fetch(`/api/proposals/${id}`, { method: "POST", headers: { ...csrfHeaders(), "Content-Type": "application/json" }, body: JSON.stringify({ action: "withdraw" }) });
      const b = await r.json().catch(() => ({}));
      // Its row goes away, so the answer is a toast; a refusal stays by the list.
      if (r.ok) toast("Proposal withdrawn."); else setMsg({ ok: false, text: b.error ?? "Not withdrawn." });
      router.refresh();
    } catch { setMsg({ ok: false, text: "No answer from the server. Refresh to check before trying again." }); }
    finally { setBusy(null); }
  }
  return (
    <div>
      {rows.length > 0 && <PromiseTable caption="Waiting for the shop’s yes">{rows.map((p) => (
        <PromiseRow key={p.id} p={{ ...p, promisedDate: p.date }} today={today} kind="waiting"
          notes={<span className="block text-[0.85rem] text-vault-muted">{p.proposedBy === "retailer" ? "Retailer's proposal" : "Our proposal"} · {CH[p.channel] ?? p.channel}
            {p.retailerSaidYes ? " · said yes in conversation — not yet confirmed" : ""} · recorded by {displayUsername(p.recordedBy)}, {formatDateBD(dhakaDay(p.createdAt))}</span>}>
          <button type="button" className={rowBtn} disabled={busy !== null} aria-label={`Withdraw ${p.shopName} ${p.invoiceNumber}`} onClick={() => void withdraw(p.id)}>{busy === p.id ? "Withdrawing…" : "Withdraw"}</button>
        </PromiseRow>))}</PromiseTable>}
      {msg && <p role={msg.ok ? "status" : "alert"} className={`mt-2 text-sm font-medium ${msg.ok ? "text-accent" : "text-[#b3261e]"}`}>{msg.text}</p>}
    </div>
  );
}
