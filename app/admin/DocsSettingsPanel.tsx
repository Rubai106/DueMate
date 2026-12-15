"use client";
import { useEffect, useState } from "react";
import { csrfHeaders } from "@/lib/csrf-client";
import { cardCls, goldBtn, inputCls } from "@/lib/ui";

interface Settings { enabled: boolean; startsAt: string | null; endsAt: string | null; updatedBy: string | null; }

// Platform-admin control for the public /docs page: on/off + optional
// schedule window. Default ON, no window (public during judging).
export default function DocsSettingsPanel() {
  const [s, setS] = useState<Settings | null>(null);
  const [visibleNow, setVisibleNow] = useState<boolean | null>(null);
  const [msg, setMsg] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    fetch("/api/platform/docs-settings").then((r) => r.json()).then((d) => {
      if (d.settings) { setS(d.settings); setVisibleNow(d.visibleNow); }
    }).catch(() => setMsg("Could not load /docs settings."));
  }, []);

  if (!s) return <div className={`${cardCls} text-left text-sm`}>Loading /docs settings… {msg}</div>;

  const local = (iso: string | null) => (iso ? iso.slice(0, 16) : "");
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
      setS(d.settings); setVisibleNow(d.visibleNow);
      setMsg(d.visibleNow ? "/docs is public now." : "/docs is hidden now.");
    } catch (e) { setMsg(e instanceof Error ? e.message : "save failed"); }
    setBusy(false);
  }

  return (
    <div className={`${cardCls} text-left`}>
      <h2 className="font-display text-lg font-black">Live /docs page</h2>
      <p className="mt-1 text-sm text-vault-muted">
        Public pitch + technical documentation at <a className="font-semibold text-[#17603c]" href="/docs">/docs</a>.
        Currently <b>{visibleNow ? "public" : "hidden"}</b>.
        {s.updatedBy ? ` Last changed by ${s.updatedBy}.` : ""}
      </p>
      <label className="mt-4 flex items-center gap-2 text-sm font-semibold">
        <input type="checkbox" className="accent-vault-gold" checked={s.enabled}
          onChange={(e) => setS({ ...s, enabled: e.target.checked })} />
        Enabled
      </label>
      <div className="mt-3 grid gap-3 sm:grid-cols-2">
        <label className="text-sm">Visible from (optional)
          <input type="datetime-local" className={`${inputCls} mt-1 w-full`}
            value={local(s.startsAt)}
            onChange={(e) => setS({ ...s, startsAt: e.target.value ? new Date(e.target.value).toISOString() : null })} />
        </label>
        <label className="text-sm">Visible until (optional)
          <input type="datetime-local" className={`${inputCls} mt-1 w-full`}
            value={local(s.endsAt)}
            onChange={(e) => setS({ ...s, endsAt: e.target.value ? new Date(e.target.value).toISOString() : null })} />
        </label>
      </div>
      <button disabled={busy} onClick={() => save(s)} className={`${goldBtn} mt-4`}>
        {busy ? "Saving…" : "Save /docs visibility"}
      </button>
      {msg && <p className="mt-2 text-sm">{msg}</p>}
    </div>
  );
}
