"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { csrfHeaders } from "@/lib/csrf-client";
import { inputCls, goldBtn } from "@/lib/ui";

export default function BusinessDetails({ name, ownerName }: { name: string; ownerName: string }) {
  const [msg, setMsg] = useState("");
  const [busy, setBusy] = useState(false);
  const router = useRouter();
  return (
    <form className="grid gap-3 sm:max-w-lg" onSubmit={async (e) => {
      e.preventDefault(); setBusy(true); setMsg("");
      const f = new FormData(e.currentTarget);
      try {
        const r = await fetch("/api/workspace/details", { method: "POST", headers: { ...csrfHeaders(), "Content-Type": "application/json" },
          body: JSON.stringify({ name: f.get("name"), ownerName: String(f.get("ownerName") ?? "").trim() || undefined }) });
        const b = await r.json().catch(() => ({}));
        setMsg(r.ok ? "Saved." : b.error || "Not saved.");
        if (r.ok) router.refresh();
      } catch { setMsg("Not saved — check the connection."); } finally { setBusy(false); }
    }}>
      <label className="text-sm">Business name — retailers see this on their bill page
        <input name="name" defaultValue={name} minLength={2} maxLength={120} required className={inputCls} /></label>
      <label className="text-sm">Owner&apos;s name (optional)
        <input name="ownerName" defaultValue={ownerName} minLength={2} maxLength={120} className={inputCls} /></label>
      <div className="flex items-center gap-3"><button className={goldBtn} disabled={busy}>{busy ? "Saving…" : "Save"}</button>{msg && <span role="status" className="text-sm">{msg}</span>}</div>
    </form>
  );
}
