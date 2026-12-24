"use client";
import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { csrfHeaders } from "@/lib/csrf-client";
import { secondaryBtn } from "../kit";
import { toast } from "../Toasts";

/** Take back a planned AI call, or end the one in progress. */
export function CancelCall({ id, shop, live }: { id: number; shop: string; live: boolean }) {
  const [busy, setBusy] = useState(false), router = useRouter();
  const cancel = async () => {
    setBusy(true);
    try {
      const r = await fetch(`/api/ai-calls/${id}`, { method: "POST", headers: { ...csrfHeaders(), "Content-Type": "application/json" }, body: JSON.stringify({ decision: "cancel" }) });
      const b = await r.json().catch(() => ({}));
      if (r.ok) toast(live ? `Hanging up on ${shop}.` : `Cancelled. ${shop} will not be called.`); else toast(b.error || "Not cancelled. Try again.", { tone: "stop" });
    } catch { toast("No answer from the server. Try again.", { tone: "stop" }); }
    setBusy(false); router.refresh();
  };
  const label = live ? "Hang up" : "Cancel";
  return <button type="button" disabled={busy} onClick={cancel} aria-label={`${label}: AI call to ${shop}`} className={secondaryBtn}>{busy ? "Cancelling…" : label}</button>;
}

/** While an AI call is in progress the list follows it by itself. */
export function FollowLive() {
  const router = useRouter();
  useEffect(() => { const t = setInterval(() => { if (!document.hidden) router.refresh(); }, 5000); return () => clearInterval(t); }, [router]);
  return null;
}
