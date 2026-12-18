"use client";
import { useId, useState } from "react";
import { useRouter } from "next/navigation";
import { whatsappUrl } from "../lib/phones.ts";
import { disputeWhatsAppText } from "./CallPanel";
// v0.16.0, P2 batch, audit J-P2-02: the input + button atoms
// live in the shared module now — this file used to carry its
// own copies.
import { inputCls, goldBtn, ghostBtn } from "@/lib/ui";
import { csrfHeaders } from "@/lib/csrf-client";


// Dispute resolution, in one place (v0.11.16, review item 8): the
// reason, the human action, the resolution note and the resulting
// invoice state all live on the Disputes page — no navigation to the
// Call Queue to resolve. This is a thin card over the SAME resolve
// handler the queue's dispute card uses (POST /api/disputes/resolve,
// whose logic lives in the route + lib/db.ts resolveDispute): no
// duplicated resolve logic. The WhatsApp text is the same helper
// CallPanel uses, so the person-to-person message is identical.
// CallPanel itself is untouched: the queue keeps its (demoted) card,
// this page carries its own.
export default function DisputeResolveCard({
  invoiceId,
  shopName,
  number,
  amount,
  reason,
  phone,
}: {
  invoiceId: number;
  shopName: string;
  number: string;
  amount: string;
  reason: string | null;
  phone: string | null;
}) {
  const noteId=useId();
  const router = useRouter();
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [resolved, setResolved] = useState<{ note: string | null; status:string } | null>(null);
  const waHref = whatsappUrl(phone, disputeWhatsAppText(shopName, number));

  async function resolveDispute() {
    if (busy) return;
    setBusy(true);
    setMsg(null);
    let res: Response | null = null;
    try {
      res = await fetch("/api/disputes/resolve", {
        method: "POST",
        headers: { ...csrfHeaders(), "Content-Type": "application/json" },
        body: JSON.stringify({ invoiceId, note: note.trim() }),
      });
    } catch {
      setMsg("Connection interrupted. Refresh to check the decision before retrying.");
      setBusy(false);
      return;
    }
    const data = await res.json().catch(() => ({}));
    setBusy(false);
    if (!res.ok) {
      setMsg(data?.error ?? "The dispute could not be resolved.");
      return;
    }
    setResolved({ status:data.status, note: note.trim() || null });
    setNote("");
    setMsg(data?.message ?? "Dispute resolved by a person. The invoice is open again.");
    router.refresh();
  }

  if (resolved) {
    return (
      <div className="rounded-xl border border-emerald-400/40 bg-emerald-400/10 px-4 py-3">
        <p className="text-sm leading-relaxed text-accent">
          ✓ {resolved.status==="OPEN" ? "Resolved by a person — invoice open again" : "Decision recorded"}
          {resolved.note ? (
            <span className="mt-1 block text-vault-ink/80">Agreed: “{resolved.note}”</span>
          ) : null}
        </p>
        {msg && <p className="mt-2 text-sm leading-relaxed text-vault-ink/70">{msg}</p>}
      </div>
    );
  }

  return (
    <div className="rounded-xl border border-red-400/40 bg-red-400/10 px-4 py-3">
      <p className="text-sm font-bold text-[#b3261e]">Dispute open — no payment ask</p>
      <p className="mt-2 break-words text-sm leading-relaxed text-vault-ink/85">
        <b>{shopName}</b> · {number} · {amount}
      </p>
      {reason && (
        <p className="mt-1 break-words text-sm leading-relaxed text-[#b3261e]">“{reason}”</p>
      )}
      {waHref ? (
        <a
          href={waHref}
          target="_blank"
          rel="noreferrer"
          className={`${ghostBtn} mt-3 block w-full text-center`}
        >
          💬 Talk to them on WhatsApp
        </a>
      ) : (
        <>
          <button disabled className={`${ghostBtn} mt-3 w-full`}>
            💬 Talk to them on WhatsApp
          </button>
          <p className="mt-2 text-xs leading-relaxed text-vault-muted">
            Contact unavailable. Check permission before any outreach.
          </p>
        </>
      )}
      <p className="mt-1.5 text-xs leading-relaxed text-vault-muted">
        A person-to-person chat about the dispute — never a payment ask.
      </p>
      <label htmlFor={noteId} className="mt-4 block text-xs font-semibold uppercase tracking-wider text-vault-muted">
        What we agreed
      </label>
      <input
        className={`${inputCls} mt-2`}
        id={noteId} maxLength={500} placeholder="Decision and evidence reference"
        value={note}
        onChange={(e) => setNote(e.target.value)}
      />
      <p className="mt-2 text-sm">Record what you checked. This note is visible to the retailer and does not change the balance. Use a credit note for an adjustment before resolving.</p>
      <button onClick={resolveDispute} disabled={busy || !note.trim()} className={`${goldBtn} mt-3 w-full`}>
        {busy ? "Resolving…" : "Resolve & reopen if clear"}
      </button>
      {msg && <p className="mt-3 text-sm text-vault-ink/70">{msg}</p>}
    </div>
  );
}
