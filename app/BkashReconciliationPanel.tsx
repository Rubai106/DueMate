"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
// v0.16.0, P2 batch, audit J-P2-02: the input + button atoms
// live in the shared module now — this file used to carry its
// own copies.
import { inputCls, goldBtn, ghostBtn } from "@/lib/ui";
import { formatTaka } from "@/lib/format";
import { csrfHeaders } from "@/lib/csrf-client";


export interface ReconciliationItem {
  id: number;
  invoiceNumber: string;
  amount: number;
  trxId: string | null;
  reason: string;
}

export interface BkashAttemptItem {
  id: number;
  invoiceNumber: string;
  amount: number;
  status: string; // pending_verification | failed
  createdAt: string;
}


/** bKash reconciliation UI (v0.12.0, §16 item 16). The backend
 *  (POST /api/payments/bkash/reconcile, owner-only) existed; there
 *  was no interface for it, so the workflow could not be completed by
 *  a user. Each open item offers its two real outcomes: APPLY — the
 *  unmatched payment becomes matched on the same invoice (only when
 *  room has opened; otherwise the item stays OPEN with the reason
 *  shown), or CLOSE WITH A NOTE — how the money was handled, e.g.
 *  refunded offline. Nothing here settles without verification: the
 *  money was already query-verified against bKash before the item
 *  existed.
 *
 *  Attempts to re-check: payments bKash has not definitively
 *  answered for yet (pending_verification), and recent failed
 *  attempts — a failed verdict can be wrong when the status query
 *  raced the execute (2033 "Transaction not found" on a payment
 *  that Completed), which once stranded completed money with no
 *  way back. RE-CHECK runs the same execute + query verification
 *  as the callback and settles only on a fresh Completed answer. */
export default function BkashReconciliationPanel({
  items,
  attempts = [],
}: {
  items: ReconciliationItem[];
  attempts?: BkashAttemptItem[];
}) {
  const router = useRouter();
  const [busyId, setBusyId] = useState<number | null>(null);
  const [busyAttemptId, setBusyAttemptId] = useState<number | null>(null);
  const [notes, setNotes] = useState<Record<number, string>>({});
  const [msg, setMsg] = useState<string | null>(null);

  async function recheck(attempt: BkashAttemptItem) {
    setBusyAttemptId(attempt.id);
    setMsg(null);
    let res: Response;
    try {
      res = await fetch("/api/payments/bkash/reconcile", {
        method: "POST",
        headers: { ...csrfHeaders(), "Content-Type": "application/json" },
        body: JSON.stringify({ action: "reverify", attemptId: attempt.id }),
      });
    } catch {
      setBusyAttemptId(null);
      setMsg("Could not reach the server — check the connection and try again. Nothing changed.");
      return;
    }
    const data = await res.json().catch(() => null);
    setBusyAttemptId(null);
    if (data?.ok && data?.alreadyVerified) {
      setMsg(`✓ ${formatTaka(attempt.amount)} on ${attempt.invoiceNumber} was already recorded.`);
    } else if (data?.ok) {
      setMsg(
        `✓ bKash confirms ${formatTaka(attempt.amount)} on ${attempt.invoiceNumber}` +
          (data?.settled ? " — invoice settled." : ` — ${formatTaka(Number(data?.remaining ?? 0))} still outstanding.`)
      );
    } else if (data?.unmatched) {
      setMsg(
        `bKash confirms ${formatTaka(attempt.amount)} on ${attempt.invoiceNumber}, but it is more than the invoice balance — it is now an open reconciliation item below. No money was lost.`
      );
    } else if (data?.retryable) {
      setMsg(`bKash still has not confirmed ${formatTaka(attempt.amount)} on ${attempt.invoiceNumber} — try the re-check again in a few minutes. Nothing was recorded yet.`);
    } else {
      setMsg(data?.error ?? "bKash could not confirm that payment — nothing was recorded.");
    }
    router.refresh();
  }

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
        headers: { ...csrfHeaders(), "Content-Type": "application/json" },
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
        ? `✓ Applied ${formatTaka(item.amount)} to ${item.invoiceNumber}${data?.settled ? " — invoice settled." : "."}`
        : `✓ Closed with a note — ${item.invoiceNumber}.`
    );
    router.refresh();
  }

  if (items.length === 0 && attempts.length === 0) {
    return (
      <p className="mt-3 text-sm leading-relaxed text-vault-muted">
        No open reconciliations — every verified bKash payment is applied.
      </p>
    );
  }

  return (
    <div className="mt-3 space-y-3">
      {attempts.length > 0 && (
        <div className="space-y-3">
          <p className="text-xs leading-relaxed text-vault-muted">
            Payments to re-check with bKash — bKash has not confirmed these yet, or marked
            them failed. If money left the retailer&apos;s wallet, re-check: it records the
            payment only if bKash now confirms it completed.
          </p>
          {attempts.map((attempt) => (
            <div key={attempt.id} className="rounded-xl border border-hairline bg-vault-panel p-4">
              <p className="text-sm text-vault-ink">
                <b>{formatTaka(attempt.amount)}</b> · {attempt.invoiceNumber}
                <span className="text-xs text-vault-muted">
                  {" "}· {attempt.status === "failed"
                    ? "marked failed — re-check if money left the wallet"
                    : "awaiting bKash confirmation"}
                  {" "}· {attempt.createdAt.slice(0, 10)}
                </span>
              </p>
              <div className="mt-3 flex flex-wrap gap-2">
                <button
                  onClick={() => void recheck(attempt)}
                  disabled={busyAttemptId !== null}
                  className={goldBtn}
                >
                  {busyAttemptId === attempt.id ? "Checking with bKash…" : "Re-check with bKash"}
                </button>
              </div>
            </div>
          ))}
        </div>
      )}
      {items.map((item) => (
        <div key={item.id} className="rounded-xl border border-hairline bg-vault-panel p-4">
          <p className="text-sm text-vault-ink">
            <b>{formatTaka(item.amount)}</b> · {item.invoiceNumber}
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
