"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";

export interface ReconciliationItem {
  id: number;
  invoiceNumber: string;
  amount: number;
  trxId: string | null;
  reason: string;
}

const fmt = (n: number) => "৳" + n.toLocaleString("en-IN");
const inputCls =
  "w-full min-w-0 rounded-lg bg-vault-navy3 border border-[rgba(169,178,204,0.28)] px-3 py-2 text-sm text-vault-ink placeholder:text-vault-muted/60 focus:outline-none focus:border-vault-gold";
const goldBtn =
  "rounded-lg bg-vault-gold px-4 py-2 text-sm font-bold text-[#231600] transition-colors hover:bg-vault-goldsoft disabled:cursor-not-allowed disabled:bg-white/10 disabled:text-white/40";
const ghostBtn =
  "rounded-lg border border-[rgba(169,178,204,0.28)] px-4 py-2 text-sm font-semibold text-vault-ink/80 transition-colors hover:border-vault-gold hover:text-vault-ink disabled:cursor-not-allowed disabled:border-white/10 disabled:text-white/40";

/** bKash reconciliation UI (v0.12.0, §16 item 16). The backend
 *  (POST /api/payments/bkash/reconcile, owner-only) existed; there
 *  was no interface for it, so the workflow could not be completed by
 *  a user. Each open item offers its two real outcomes: APPLY — the
 *  unmatched payment becomes matched on the same invoice (only when
 *  room has opened; otherwise the item stays OPEN with the reason
 *  shown), or CLOSE WITH A NOTE — how the money was handled, e.g.
 *  refunded offline. Nothing here settles without verification: the
 *  money was already query-verified against bKash before the item
 *  existed. */
export default function BkashReconciliationPanel({ items }: { items: ReconciliationItem[] }) {
  const router = useRouter();
  const [busyId, setBusyId] = useState<number | null>(null);
  const [notes, setNotes] = useState<Record<number, string>>({});
  const [msg, setMsg] = useState<string | null>(null);

  async function act(item: ReconciliationItem, resolution: "apply" | "note") {
    if (resolution === "note" && !notes[item.id]?.trim()) {
      setMsg("Write a note first — say how the money was handled.");
      return;
    }
    setBusyId(item.id);
    setMsg(null);
    let res: Response;
    try {
      res = await fetch("/api/payments/bkash/reconcile", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "resolve",
          reconciliationId: item.id,
          resolution,
          note: notes[item.id]?.trim(),
        }),
      });
    } catch {
      setBusyId(null);
      setMsg("Could not reach the server — check the connection and try again. Nothing changed.");
      return;
    }
    const data = await res.json().catch(() => null);
    setBusyId(null);
    if (!res.ok) {
      setMsg(data?.error ?? "Could not resolve that item — nothing changed.");
      return;
    }
    setMsg(
      resolution === "apply"
        ? `✓ Applied ${fmt(item.amount)} to ${item.invoiceNumber}${data?.settled ? " — invoice settled." : "."}`
        : `✓ Closed with a note — ${item.invoiceNumber}.`
    );
    router.refresh();
  }

  if (items.length === 0) {
    return (
      <p className="mt-3 text-sm leading-relaxed text-vault-muted">
        No open reconciliations — every verified bKash payment is applied.
      </p>
    );
  }

  return (
    <div className="mt-3 space-y-3">
      {items.map((item) => (
        <div key={item.id} className="rounded-xl border border-[rgba(169,178,204,0.18)] bg-vault-panel p-4">
          <p className="text-sm text-vault-ink">
            <b>{fmt(item.amount)}</b> · {item.invoiceNumber}
            {item.trxId ? <span className="font-mono text-xs text-vault-muted"> · {item.trxId}</span> : null}
          </p>
          <p className="mt-1 text-xs leading-relaxed text-vault-muted">{item.reason}</p>
          <div className="mt-3 flex flex-wrap gap-2">
            <button onClick={() => void act(item, "apply")} disabled={busyId !== null} className={goldBtn}>
              {busyId === item.id ? "Working…" : "Apply to invoice"}
            </button>
            <input
              className={inputCls + " min-w-[200px] flex-1"}
              value={notes[item.id] ?? ""}
              onChange={(e) => setNotes((n) => ({ ...n, [item.id]: e.target.value }))}
              placeholder="Note — e.g. refunded to the retailer offline"
              aria-label={`Resolution note for ${item.invoiceNumber}`}
            />
            <button onClick={() => void act(item, "note")} disabled={busyId !== null} className={ghostBtn}>
              Close with note
            </button>
          </div>
        </div>
      ))}
      {msg && <p className="text-sm leading-relaxed text-vault-ink/75">{msg}</p>}
    </div>
  );
}
