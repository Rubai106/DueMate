"use client";
import { useEffect, useState } from "react";
import { csrfHeaders } from "@/lib/csrf-client";
import { dhakaTodayISO } from "@/lib/dates";
import { ghostBtn, inputCls } from "@/lib/ui";
import DateInput from "../DateInput";
import { Card, Chip } from "../dashboard/kit";
import { FormMessage } from "../login/AuthShell";

interface Settings { enabled: boolean; startsAt: string | null; endsAt: string | null; updatedBy: string | null; }

// Platform-admin control for the public /docs page: on/off + optional
// schedule window. Default ON, no window (public during judging).
// v0.28.0: the window is entered and shown in Bangladesh time (+06:00, no
// daylight saving). The old datetime-local field showed the stored UTC hour but
// saved what it showed as local time, so every save moved the window.
interface Point { date: string; time: string }
const toPoint = (iso: string | null, time: string): Point => iso
  ? { date: dhakaTodayISO(new Date(iso)), time: new Date(iso).toLocaleTimeString("en-GB", { timeZone: "Asia/Dhaka", hour: "2-digit", minute: "2-digit" }) }
  : { date: "", time };
const toIso = (p: Point): string | null => {
  if (!p.date) return null;
  const d = new Date(`${p.date}T${p.time || "00:00"}:00+06:00`);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
};

export default function DocsSettingsPanel() {
  const [s, setS] = useState<Settings | null>(null);
  const [visibleNow, setVisibleNow] = useState<boolean | null>(null);
  const [msg, setMsg] = useState("");
  const [from, setFrom] = useState<Point>({ date: "", time: "00:00" });
  const [until, setUntil] = useState<Point>({ date: "", time: "23:59" });
  const [busy, setBusy] = useState(false);

  const show = (n: Settings) => { setS(n); setFrom(toPoint(n.startsAt, "00:00")); setUntil(toPoint(n.endsAt, "23:59")); };
  useEffect(() => {
    fetch("/api/platform/docs-settings").then((r) => r.json()).then((d) => {
      if (d.settings) { show(d.settings); setVisibleNow(d.visibleNow); }
    }).catch(() => setMsg("✕ Could not load the settings."));
  }, []);

  if (!s) return <Card id="docs" title="Public /docs page">{msg ? <FormMessage msg={msg} /> : <p className="text-sm text-vault-muted">Loading…</p>}</Card>;

  async function save(next: Settings) {
    setBusy(true); setMsg("");
    try {
      const r = await fetch("/api/platform/docs-settings", {
        method: "PUT",
        headers: { "content-type": "application/json", ...csrfHeaders() },
        body: JSON.stringify(next),
      });
      const d = await r.json();
      if (!r.ok) throw new Error(d.error || "save failed");
      show(d.settings); setVisibleNow(d.visibleNow);
      setMsg(d.visibleNow ? "✓ Saved — /docs is public now." : "✓ Saved — /docs is hidden now.");
    } catch (e) { setMsg(`✕ ${e instanceof Error ? e.message : "save failed"}`); }
    setBusy(false);
  }

  const time = (label: string, p: Point, set: (p: Point) => void) => (
    <label className="text-sm font-medium">{label}<input type="time" className={inputCls + " mt-1.5 font-normal"} value={p.time} disabled={!p.date} onChange={(e) => set({ ...p, time: e.target.value })} /></label>
  );

  return (
    <Card id="docs" title="Public /docs page" chip={<Chip tone={visibleNow ? "ok" : "muted"}>{visibleNow ? "Public" : "Hidden"}</Chip>}
      actions={<a className="text-sm font-semibold text-vault-gold hover:text-vault-goldsoft" href="/docs">Open /docs</a>}>
      <form className="grid gap-4" onSubmit={(e) => { e.preventDefault(); if (!busy) void save({ ...s, startsAt: toIso(from), endsAt: toIso(until) }); }}>
        <label className="flex min-h-11 cursor-pointer items-center gap-2.5 text-sm font-medium">
          <input type="checkbox" className="h-[18px] w-[18px] accent-vault-gold" checked={s.enabled} onChange={(e) => setS({ ...s, enabled: e.target.checked })} />
          Show the page to everyone
        </label>
        <div className="grid grid-cols-[minmax(0,1fr)_7.5rem] gap-3">
          <div className="text-sm font-medium">From (optional)
            <div className="mt-1.5"><DateInput className={inputCls} ariaLabel="Visible from (optional)" value={from.date} max={until.date || undefined} quiet onChange={(date) => setFrom({ ...from, date })} /></div></div>
          {time("Start time", from, setFrom)}
          <div className="text-sm font-medium">Until (optional)
            <div className="mt-1.5"><DateInput className={inputCls} ariaLabel="Visible until (optional)" value={until.date} min={from.date || undefined} quiet onChange={(date) => setUntil({ ...until, date })} /></div></div>
          {time("End time", until, setUntil)}
        </div>
        <p className="-mt-1 text-xs text-vault-muted">Bangladesh time.{s.updatedBy ? ` Last changed by ${s.updatedBy}.` : ""}</p>
        <FormMessage msg={msg || null} />
        <div><button type="submit" disabled={busy} className={`${ghostBtn} min-h-11`}>{busy ? "Saving…" : "Save /docs visibility"}</button></div>
      </form>
    </Card>
  );
}
