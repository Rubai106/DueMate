"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { csrfHeaders } from "@/lib/csrf-client";

// Lock the next instalment of a saved plan (v0.14.0, Batch 3, audit
// J-P1-02): posts the plan row's own amount + date to /api/promises,
// so locking a later instalment goes through the exact same Lock
// check as the first one — cap, outstanding balance, one active
// promise per invoice. The server links the new promise to the plan
// row inside the same transaction.
export default function InstalmentPlanLock({
  invoiceId,
  amount,
  dueDate,
}: {
  invoiceId: number;
  amount: number;
  dueDate: string;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  async function lock() {
    setBusy(true);
    setMsg(null);
    try {
      const res = await fetch("/api/promises", {
        method: "POST",
        headers: { ...csrfHeaders(), "Content-Type": "application/json" },
        body: JSON.stringify({ invoiceId, amount, promisedDate: dueDate }),
      });
      const data = await res.json().catch(() => ({}));
      setMsg(
        res.ok
          ? "✓ Proposal recorded — the retailer confirms this instalment on their bill link, or staff record their answer in person with the retailer present."
          : `✕ Blocked — ${data.error ?? "the Lock refused this instalment"}.`
      );
    } catch {
      setMsg("✕ Couldn't reach the server — check the connection and try again.");
    } finally {
      setBusy(false);
    }
    router.refresh();
  }
  return (
    <span className="inline-flex flex-wrap items-center gap-2">
      <button
        onClick={lock}
        disabled={busy}
        className="rounded-lg bg-vault-gold px-3 py-1.5 text-xs font-bold text-white transition-colors hover:bg-vault-goldsoft disabled:cursor-not-allowed disabled:bg-black/[0.06] disabled:text-vault-muted/60"
      >
        {busy ? "Checking the Lock…" : "Propose this instalment"}
      </button>
      {msg && <span className="text-xs leading-relaxed text-vault-ink/75">{msg}</span>}
    </span>
  );
}
