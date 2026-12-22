"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { csrfHeaders } from "@/lib/csrf-client";
import { formatTaka } from "@/lib/format";
import { ghostBtn } from "@/lib/ui";
import type { StrandedHold } from "@/lib/escalations";

// v0.28.0: bills still on hold although their case is closed (an earlier
// version left them there). Releasing decides nothing and records no money;
// the server refuses if anything still holds the bill.
export default function StrandedHolds({ holds }: { holds: StrandedHold[] }) {
  const router = useRouter();
  const [busy, setBusy] = useState<number | null>(null);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  async function release(h: StrandedHold) {
    setBusy(h.invoiceId); setMsg(null);
    try {
      const res = await fetch(h.escalationId ? "/api/escalations/resolve" : "/api/disputes/resolve", {
        method: "POST", headers: { ...csrfHeaders(), "Content-Type": "application/json" },
        body: JSON.stringify(h.escalationId ? { escalationId: h.escalationId } : { invoiceId: h.invoiceId }),
      });
      const data = await res.json().catch(() => ({}));
      setMsg({ ok: res.ok, text: res.ok ? (data.message ?? "Hold released.") : (data.error ?? "Not released.") });
      if (res.ok) router.refresh();
    } catch { setMsg({ ok: false, text: "Couldn't reach the server — check the connection and try again." }); }
    finally { setBusy(null); }
  }
  return (<>
    <ul className="divide-y divide-hairline">
      {holds.map((h) => (
        <li key={h.invoiceId} className="flex flex-wrap items-center justify-between gap-3 py-2.5 text-sm">
          <span><b className="font-semibold">{h.shopName}</b> · {h.number} · {formatTaka(h.owed)} still owed</span>
          <button type="button" disabled={busy !== null} onClick={() => void release(h)} className={ghostBtn + " min-h-11"}>{busy === h.invoiceId ? "Releasing…" : "Release hold"}</button>
        </li>))}
    </ul>
    {msg && <p role={msg.ok ? "status" : "alert"} className={`pb-2 text-sm font-medium ${msg.ok ? "text-accent" : "text-[#b3261e]"}`}>{msg.text}</p>}
  </>);
}
