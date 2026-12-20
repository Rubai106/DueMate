"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { csrfHeaders } from "@/lib/csrf-client";
import { inputCls, goldBtn } from "@/lib/ui";

// v0.26.0 — Settings → Contact rules. The owner sets the hours staff may
// call, visit or send bill links (Bangladesh time). Saved to the same row
// the server checks, so the buttons and the server can never disagree.
const OPEN = [6, 7, 8, 9, 10, 11, 12];
const CLOSE = [18, 19, 20, 21, 22, 23];
const hh = (h: number) => `${String(h).padStart(2, "0")}:00`;

export default function ContactRulesForm({ openHour, closeHour }: { openHour: number; closeHour: number }) {
  const [open, setOpen] = useState(String(openHour));
  const [close, setClose] = useState(String(closeHour));
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const router = useRouter();
  const changed = Number(open) !== openHour || Number(close) !== closeHour;
  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (busy) return;
    setBusy(true); setMsg(null);
    try {
      const r = await fetch("/api/workspace/contact-rules", {
        method: "POST", headers: { ...csrfHeaders(), "Content-Type": "application/json" },
        body: JSON.stringify({ openHour: Number(open), closeHour: Number(close) }),
      });
      const b = await r.json().catch(() => ({}));
      setMsg(r.ok ? { ok: true, text: `Saved. Contact hours are now ${b.window}.` } : { ok: false, text: b.error ?? "Not saved." });
      if (r.ok) router.refresh();
    } catch {
      setMsg({ ok: false, text: "Not saved — check your connection and try again." });
    } finally { setBusy(false); }
  }
  return (
    <form onSubmit={save} className="grid gap-3">
      <div className="grid grid-cols-2 gap-3 sm:max-w-sm">
        <label className="grid gap-1 text-sm">From
          <select className={inputCls} value={open} onChange={(e) => setOpen(e.target.value)}>{OPEN.map((h) => <option key={h} value={h}>{hh(h)}</option>)}</select>
        </label>
        <label className="grid gap-1 text-sm">Until
          <select className={inputCls} value={close} onChange={(e) => setClose(e.target.value)}>{CLOSE.map((h) => <option key={h} value={h}>{hh(h)}</option>)}</select>
        </label>
      </div>
      <div className="flex flex-wrap items-center gap-3">
        <button className={`${goldBtn} min-h-11`} disabled={busy || !changed}>{busy ? "Saving…" : "Save contact hours"}</button>
        {msg && <span role="status" className={`text-sm ${msg.ok ? "text-accent" : "text-[#a1261b]"}`}>{msg.ok ? "✓ " : "✕ "}{msg.text}</span>}
      </div>
    </form>
  );
}
