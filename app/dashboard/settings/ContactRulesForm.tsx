"use client";
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { csrfHeaders } from "@/lib/csrf-client";
import { inputCls, goldBtn } from "@/lib/ui";
import HoursBar from "./HoursBar";

// v0.26.0 — Settings → Contact rules. The owner sets the hours staff may
// call, visit or send bill links (Bangladesh time). Saved to the same row
// the server checks, so the buttons and the server can never disagree.
const OPEN = [6, 7, 8, 9, 10, 11, 12];
const CLOSE = [18, 19, 20, 21, 22, 23];
const hh = (h: number) => `${String(h).padStart(2, "0")}:00`;

export default function ContactRulesForm({ openHour, closeHour, now }: { openHour: number | null; closeHour: number | null; /** Minute of the day now, Bangladesh time. */ now: number }) {
  // v0.28.0: hours this list does not offer (no restriction, or a server
  // default such as 05:00) start as "Choose". The select used to show 06:00
  // and 18:00 as if they were saved, with Save disabled for good.
  const start = (h: number | null, list: number[]) => (h !== null && list.includes(h) ? String(h) : "");
  const [open, setOpen] = useState(start(openHour, OPEN));
  const [close, setClose] = useState(start(closeHour, CLOSE));
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const router = useRouter(), [refreshing, startRefresh] = useTransition();
  const changed = open !== "" && close !== "" && (Number(open) !== openHour || Number(close) !== closeHour);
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
      if (r.ok) startRefresh(() => router.refresh());
    } catch {
      setMsg({ ok: false, text: "Not saved — check your connection and try again." });
    } finally { setBusy(false); }
  }
  return (
    <form onSubmit={save} className="grid gap-4">
      {/* The bar follows the two choices below, before anything is saved. */}
      {open !== "" && close !== "" && <div><HoursBar open={Number(open) * 60} close={Number(close) * 60} now={now} onHour={(h) => { setMsg(null); if (OPEN.includes(h)) setOpen(String(h)); else if (CLOSE.includes(h)) setClose(String(h)); }} /></div>}
      <div className="grid grid-cols-2 gap-3 sm:max-w-md">
        <label className="grid gap-1 text-sm font-medium">From
          <select className={inputCls} value={open} onChange={(e) => { setOpen(e.target.value); setMsg(null); }}>{open === "" && <option value="">Choose</option>}{OPEN.map((h) => <option key={h} value={h}>{hh(h)}</option>)}</select>
        </label>
        <label className="grid gap-1 text-sm font-medium">Until
          <select className={inputCls} value={close} onChange={(e) => { setClose(e.target.value); setMsg(null); }}>{close === "" && <option value="">Choose</option>}{CLOSE.map((h) => <option key={h} value={h}>{hh(h)}</option>)}</select>
        </label>
      </div>
      <div className="flex flex-wrap items-center gap-3">
        <button className={`${goldBtn} min-h-11`} disabled={busy || refreshing || !changed}>{busy || refreshing ? "Saving…" : "Save contact hours"}</button>
        {msg && !refreshing && <span role="status" className={`text-sm ${msg.ok ? "text-accent" : "text-[#a1261b]"}`}>{msg.ok ? "✓ " : "✕ "}{msg.text}</span>}
        {!msg && !busy && changed && <span className="text-sm text-vault-muted">Not saved yet</span>}
      </div>
    </form>
  );
}
