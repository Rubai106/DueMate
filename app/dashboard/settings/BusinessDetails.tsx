"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { csrfHeaders } from "@/lib/csrf-client";
import { inputCls, goldBtn } from "@/lib/ui";

export default function BusinessDetails({ name, ownerName }: { name: string; ownerName: string }) {
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState(false);
  const router = useRouter();
  return (
    <form className="grid gap-4" onChange={() => { setDirty(true); setMsg(null); }} onSubmit={async (e) => {
      e.preventDefault(); if (busy) return; setBusy(true); setMsg(null);
      const f = new FormData(e.currentTarget);
      try {
        const r = await fetch("/api/workspace/details", { method: "POST", headers: { ...csrfHeaders(), "Content-Type": "application/json" },
          body: JSON.stringify({ name: f.get("name"), ownerName: String(f.get("ownerName") ?? "").trim() || undefined }) });
        const b = await r.json().catch(() => ({}));
        setMsg(r.ok ? { ok: true, text: "Saved." } : { ok: false, text: b.error || "Not saved." });
        if (r.ok) { setDirty(false); router.refresh(); }
      } catch { setMsg({ ok: false, text: "Not saved — check the connection." }); } finally { setBusy(false); }
    }}>
      <label className="grid gap-1 text-sm font-medium">Business name — retailers see this on their bill page
        <input name="name" defaultValue={name} minLength={2} maxLength={120} required className={inputCls} /></label>
      <label className="grid gap-1 text-sm font-medium">Owner&apos;s name (optional)
        <input name="ownerName" defaultValue={ownerName} minLength={2} maxLength={120} className={inputCls} /></label>
      <div className="flex flex-wrap items-center gap-3">
        <button className={`${goldBtn} min-h-11`} disabled={busy || !dirty}>{busy ? "Saving…" : "Save"}</button>
        <span role="status" className={`text-sm ${msg ? (msg.ok ? "text-accent" : "text-[#a1261b]") : "text-vault-muted"}`}>{msg ? `${msg.ok ? "✓" : "✕"} ${msg.text}` : dirty ? "Unsaved changes" : ""}</span>
      </div>
    </form>
  );
}
