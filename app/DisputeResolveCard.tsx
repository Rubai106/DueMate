"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { whatsappUrl } from "../lib/phones.ts";
import { disputeWhatsAppText } from "./CallPanel";

const inputCls =
  "w-full min-w-0 rounded-lg bg-vault-navy3 border border-[rgba(169,178,204,0.28)] px-3 py-2 text-sm text-vault-ink placeholder:text-vault-muted/60 focus:outline-none focus:border-vault-gold";
const goldBtn =
  "rounded-lg bg-vault-gold px-5 py-2.5 text-sm font-bold text-[#231600] transition-colors hover:bg-vault-goldsoft disabled:cursor-not-allowed disabled:bg-white/10 disabled:text-white/40";
const ghostBtn =
  "rounded-lg border border-[rgba(169,178,204,0.28)] px-4 py-2 text-sm font-semibold text-vault-ink/80 transition-colors hover:border-vault-gold hover:text-vault-ink disabled:cursor-not-allowed disabled:border-white/10 disabled:text-white/40";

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
  const router = useRouter();
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [resolved, setResolved] = useState<{ note: string | null } | null>(null);
  const waHref = whatsappUrl(phone, disputeWhatsAppText(shopName, number));

  async function resolveDispute() {
    if (busy) return;
    setBusy(true);
    setMsg(null);
    let res: Response | null = null;
    try {
      res = await fetch("/api/disputes/resolve", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ invoiceId, note: note.trim() }),
      });
    } catch {
      setMsg("Couldn't reach the server — nothing was resolved. Try again.");
      setBusy(false);
      return;
    }
    const data = await res.json().catch(() => ({}));
    setBusy(false);
    if (!res.ok) {
      setMsg(data?.error ?? "The dispute could not be resolved.");
      return;
    }
    setResolved({ note: note.trim() || null });
    setNote("");
    setMsg(data?.message ?? "Dispute resolved by a person. The invoice is open again.");
    router.refresh();
  }

  if (resolved) {
    return (
      <div className="rounded-xl border border-emerald-400/40 bg-emerald-400/10 px-4 py-3">
        <p className="text-sm leading-relaxed text-emerald-200">
          ✓ Resolved by a person — invoice open again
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
      <p className="text-sm font-bold text-red-200">Dispute open — no payment ask</p>
      <p className="mt-2 break-words text-sm leading-relaxed text-vault-ink/85">
        <b>{shopName}</b> · {number} · {amount}
      </p>
      {reason && (
        <p className="mt-1 break-words text-sm leading-relaxed text-red-200">“{reason}”</p>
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
            No usable phone saved for this shop — ask for their WhatsApp number.
          </p>
        </>
      )}
      <p className="mt-1.5 text-xs leading-relaxed text-vault-muted">
        A person-to-person chat about the dispute — never a payment ask.
      </p>
      <label className="mt-4 block text-xs font-semibold uppercase tracking-wider text-vault-muted">
        What we agreed
      </label>
      <input
        className={`${inputCls} mt-2`}
        placeholder="e.g. 2 cartons damaged — deduct ৳400"
        value={note}
        onChange={(e) => setNote(e.target.value)}
      />
      <button onClick={resolveDispute} disabled={busy} className={`${goldBtn} mt-3 w-full`}>
        {busy ? "Resolving…" : "Resolve & reopen"}
      </button>
      {msg && <p className="mt-3 text-sm text-vault-ink/70">{msg}</p>}
    </div>
  );
}
