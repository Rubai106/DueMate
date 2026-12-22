"use client";
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
// v0.16.0, P2 batch, audit J-P2-02: the input + button atoms
// live in the shared module now — this file used to carry its
// own copies.
import { inputCls, goldBtn, ghostBtn } from "@/lib/ui";
import { formatTaka } from "@/lib/format";
import { csrfHeaders } from "@/lib/csrf-client";
import { formatDateBD, dhakaDateOf } from "@/lib/dates";


export interface ReconciliationItem {
  id: number;
  invoiceNumber: string;
  shopName?: string;
  /** What is still outstanding on the invoice right now. */
  outstanding?: number;
  amount: number;
  trxId: string | null;
  reason: string;
}

export interface BkashAttemptItem {
  id: number;
  invoiceNumber: string;
  shopName?: string;
  /** What is still outstanding on the invoice right now. */
  outstanding?: number;
  amount: number;
  status: string; // pending_verification | failed
  invoiceStatus?: string;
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
  // As in SettlementBlocks: refresh is async, so keep every button
  // disabled until the new props land, and drop a settled attempt /
  // resolved item from the list the moment the server confirms it —
  // the stale card must not stay clickable (double re-check).
  const [refreshing, startRefresh] = useTransition();
  const refresh = () => startRefresh(() => router.refresh());
  const [doneAttempts, setDoneAttempts] = useState<ReadonlySet<number>>(new Set());
  const [doneItems, setDoneItems] = useState<ReadonlySet<number>>(new Set());
  const visibleAttempts = attempts.filter((a) => !doneAttempts.has(a.id));
  const visibleItems = items.filter((i) => !doneItems.has(i.id));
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
    if (data?.ok || data?.unmatched) setDoneAttempts((prev) => new Set(prev).add(attempt.id));
    const where = `${attempt.shopName ? attempt.shopName + " · " : ""}${attempt.invoiceNumber}`;
    if (data?.ok && data?.alreadyVerified) {
      setMsg(`✓ ${formatTaka(attempt.amount)} on ${where} was already recorded.`);
    } else if (data?.ok) {
      setMsg(
        `✓ bKash confirms ${formatTaka(attempt.amount)} on ${where}` +
          (data?.settled ? " — invoice settled." : ` — ${formatTaka(Number(data?.remaining ?? 0))} still outstanding.`)
      );
    } else if (data?.unmatched) {
      setMsg(
        `bKash confirms ${formatTaka(attempt.amount)} on ${where}, but it is more than the invoice balance — it is now an open reconciliation item below. No money was lost.`
      );
    } else if (data?.retryable) {
      setMsg(`bKash still has not confirmed ${formatTaka(attempt.amount)} on ${where} — it keeps auto-rechecking in the background, or press re-check again. Nothing was recorded yet. If it is still unconfirmed after two hours it is marked failed (still re-checkable here for a week), so it does not sit as "waiting" forever.`);
    } else {
      setMsg(data?.error ?? "bKash could not confirm that payment — nothing was recorded.");
    }
    refresh();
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
    setDoneItems((prev) => new Set(prev).add(item.id));
    const where = `${item.shopName ? item.shopName + " · " : ""}${item.invoiceNumber}`;
    setMsg(
      resolution === "apply"
        ? `✓ Applied ${formatTaka(item.amount)} to ${where}${data?.settled ? " — invoice settled." : "."}`
        : `✓ Closed with a note — ${where}.`
    );
    refresh();
  }

  // v0.28.0: rows in one list instead of cards inside the card; the long
  // rule about re-checking is said once, in the group's heading line.
  const result = <div aria-live="polite">{msg && <p role="status" className="mb-3 rounded-lg border border-hairline bg-[#f7f9f8] px-3 py-2 text-sm leading-relaxed">{msg}</p>}</div>;
  if (visibleItems.length === 0 && visibleAttempts.length === 0) {
    return (
      <div>
        {result}
        <p className="text-sm text-vault-muted">
          No open reconciliations — every verified bKash payment is applied.
        </p>
      </div>
    );
  }

  return (
    <div>
      {result}
      <div className="grid gap-5">
      {visibleAttempts.length > 0 && (
        <section aria-label="Payments to re-check">
          <h3 className="text-sm font-semibold">Payments to re-check with bKash ({visibleAttempts.length})</h3>
          <p className="mt-0.5 text-xs leading-relaxed text-vault-muted">Not counted. If money left the retailer&apos;s wallet, re-check: it is recorded only if bKash now confirms it.</p>
          <ul className="mt-2 divide-y divide-hairline border-t border-hairline">
          {visibleAttempts.map((attempt) => (
            <li key={attempt.id} className="flex flex-wrap items-center gap-x-4 gap-y-2 py-2.5">
              <div className="min-w-0 flex-1 basis-60 text-sm">
                <span id={`bk-${attempt.id}`} className="[overflow-wrap:anywhere]"><b className="font-semibold">{formatTaka(attempt.amount)}</b> · {attempt.shopName ? `${attempt.shopName} · ` : ""}{attempt.invoiceNumber}</span>
                <span className="block text-xs text-vault-muted">
                  {attempt.invoiceStatus === "SETTLED"
                    ? "Bill already settled — a confirmed payment becomes a reconciliation item, never a second settlement"
                    : attempt.status === "failed"
                    ? "Marked failed"
                    : "Awaiting bKash confirmation"}
                  {" "}· {formatDateBD(dhakaDateOf(attempt.createdAt))}
                  {attempt.outstanding !== undefined && <> · {formatTaka(attempt.outstanding)} still outstanding on this invoice</>}
                </span>
              </div>
              <button
                aria-describedby={`bk-${attempt.id}`}
                onClick={() => void recheck(attempt)}
                disabled={busyAttemptId !== null || refreshing}
                className={ghostBtn + " min-h-11 w-full sm:w-auto"}
              >
                {busyAttemptId === attempt.id ? "Checking with bKash…" : "Re-check with bKash"}
              </button>
            </li>
          ))}
          </ul>
        </section>
      )}
      {visibleItems.length > 0 && (
        <section aria-label="Open reconciliation items">
          <h3 className="text-sm font-semibold">Open reconciliation items ({visibleItems.length})</h3>
          <p className="mt-0.5 text-xs leading-relaxed text-vault-muted">Verified bKash money not yet applied to a bill.</p>
          <ul className="mt-2 divide-y divide-hairline border-t border-hairline">
          {visibleItems.map((item) => (
            <li key={item.id} className="flex flex-wrap items-end gap-x-4 gap-y-2 py-3">
              <div className="min-w-0 flex-1 basis-72 text-sm">
                <span className="[overflow-wrap:anywhere]"><b className="font-semibold">{formatTaka(item.amount)}</b> · {item.shopName ? `${item.shopName} · ` : ""}{item.invoiceNumber}
                {item.trxId ? <span className="text-xs text-vault-muted"> · {item.trxId}</span> : null}</span>
                {item.outstanding !== undefined && <span className="block text-xs text-vault-muted">{formatTaka(item.outstanding)} still outstanding on this invoice</span>}
                <span className="block text-xs leading-relaxed text-vault-muted">{item.reason}</span>
              </div>
              <button onClick={() => void act(item, "apply")} disabled={busyId !== null || refreshing} className={goldBtn + " min-h-11 w-full sm:w-auto"}>
                {busyId === item.id ? "Working…" : "Apply to invoice"}
              </button>
              <div className="flex w-full flex-wrap items-end gap-2">
                <label className="min-w-0 flex-1 basis-60 text-xs font-medium">Or say how the money was handled
                  <input
                    className={inputCls + " mt-1"}
                    value={notes[item.id] ?? ""}
                    onChange={(e) => setNotes((n) => ({ ...n, [item.id]: e.target.value }))}
                    placeholder="e.g. refunded to the retailer offline"
                    aria-label={`Resolution note for ${item.invoiceNumber}`}
                  />
                </label>
                <button onClick={() => void act(item, "note")} disabled={busyId !== null || refreshing} className={ghostBtn + " min-h-11 w-full sm:w-auto"}>
                  Close with note
                </button>
              </div>
            </li>
          ))}
          </ul>
        </section>
      )}
      </div>
    </div>
  );
}
