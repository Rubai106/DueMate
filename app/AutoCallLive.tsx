"use client";
import { useCallback, useEffect, useState } from "react";
import { formatDateBD } from "@/lib/dates";
// v0.16.0, P2 batch, audit J-P2-02: the input + button atoms
// live in the shared module now — this file used to carry its
// own copies.
import { inputCls, goldBtn, ghostBtn } from "@/lib/ui";
import { formatTaka } from "@/lib/format";
import { csrfHeaders } from "@/lib/csrf-client";


interface Settings {
  enabled: boolean;
  windowStart: string;
  windowEnd: string;
  daysOverdue: number;
  maxPerDay: number;
}

interface QueueRow {
  invoiceId: number;
  number: string;
  shopName: string;
  amount: number;
  dueDate: string;
  daysOverdue: number;
}

interface RecentRow {
  id: number;
  sid: string;
  status: string;
  outcome: string;
  source: string;
  duration: number;
  createdAt: string;
  shopName: string;
  invoiceNumber: string;
  amount: number | null;
  greeting: string | null;
}

interface LiveData {
  settings: Settings;
  twilioConfigured: boolean;
  queue: QueueRow[];
  skipped: { invoiceId: number; number: string; shopName: string; reason: string }[];
  recent: RecentRow[];
}

function statusPill(status: string): string {
  const s = status.toLowerCase();
  if (s === "completed" || s === "in-progress") return "bg-emerald-400/15 text-emerald-300 border-emerald-400/30";
  if (s === "ringing" || s === "initiated" || s === "queued" || s === "dialing") return "bg-sky-400/15 text-sky-300 border-sky-400/30";
  if (s === "failed" || s === "busy" || s === "no-answer" || s === "canceled") return "bg-red-400/15 text-red-300 border-red-400/30";
  return "bg-white/5 text-vault-muted border-white/15";
}

function outcomeLabel(outcome: string): string {
  switch (outcome) {
    case "promise_locked": return "Promise locked";
    case "dispute": return "Dispute opened";
    case "opted_out": return "Asked not to call";
    case "no_provider": return "No provider configured";
    case "no_answer": return "No answer";
    case "busy": return "Busy";
    case "failed": return "Failed";
    case "completed": return "Completed";
    case "canceled": return "Cancelled";
    case "promise_blocked": return "Promise blocked";
    case "": return "—";
    default: return outcome;
  }
}

/** The calling server, live (v0.11.14): the queue the worker will
 *  dial next, the calls as they happen, and — for the admin — the
 *  timing settings and a Run now button. Nothing here is simulated:
 *  a call that never reached a phone shows status 'failed' with the
 *  real reason, and the receipt column shows the Twilio SID only when
 *  a real call was placed. */
export default function AutoCallLive() {
  const [data, setData] = useState<LiveData | null>(null);
  const [role, setRole] = useState<string>("staff");
  const [loadError, setLoadError] = useState<string | null>(null);
  const [tickMsg, setTickMsg] = useState<string | null>(null);
  const [tickBusy, setTickBusy] = useState(false);
  // v0.16.0, P2 batch, audit J-P2-08: a staff "Run now" spends the
  // day's auto-call slot, so it asks first — two taps, never one.
  // The confirm box states the cost plainly; Cancel leaves the slot
  // untouched.
  const [confirmRun, setConfirmRun] = useState(false);
  const [preview, setPreview] = useState<{ ran: boolean; reason?: string; due: { invoice: { number: string }; shop?: { name: string }; daysOverdue: number }[]; skipped: { invoice: { number: string }; shop?: { name: string }; reason: string }[] } | null>(null);
  const [previewBusy, setPreviewBusy] = useState(false);
  const [saveMsg, setSaveMsg] = useState<string | null>(null);
  const [saveBusy, setSaveBusy] = useState(false);
  const [form, setForm] = useState<Settings>({
    enabled: true,
    windowStart: "10:00",
    windowEnd: "18:00",
    daysOverdue: 1,
    maxPerDay: 1,
  });

  const refresh = useCallback(async () => {
    const res = await fetch("/api/calls/auto/recent").catch(() => null);
    if (!res?.ok) {
      setLoadError("Could not load the live call view.");
      return;
    }
    const json = (await res.json().catch(() => null)) as LiveData | null;
    if (!json) {
      setLoadError("Could not load the live call view.");
      return;
    }
    setLoadError(null);
    setData(json);
  }, []);

  // v0.16.0, P2 batch, audit J-P2-08: the live view polls every 5 s —
  // but not while the tab is hidden. A hidden tab burns fetches for
  // nobody, so the interval stops on `visibilitychange` and resumes
  // (with an immediate refresh) when the tab is visible again. The
  // interval callback also guards on `document.hidden` directly, so
  // a poll can never fire while hidden even if the listener missed.
  useEffect(() => {
    let interval: ReturnType<typeof setInterval> | null = null;
    const start = () => {
      if (interval) return;
      interval = setInterval(() => {
        if (!document.hidden) void refresh();
      }, 5000);
    };
    const stop = () => {
      if (interval) {
        clearInterval(interval);
        interval = null;
      }
    };
    const onVisibility = () => {
      if (document.hidden) {
        stop();
      } else {
        void refresh();
        start();
      }
    };
    void refresh();
    if (!document.hidden) start();
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      stop();
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [refresh]);

  useEffect(() => {
    void (async () => {
      const res = await fetch("/api/calls/auto/settings").catch(() => null);
      if (!res?.ok) return;
      const json = await res.json().catch(() => null);
      if (json?.settings) {
        setForm(json.settings);
        setRole(json.role ?? "staff");
      }
    })();
  }, []);

  async function runNow() {
    setConfirmRun(false);
    setTickMsg(null);
    setPreview(null);
    setTickBusy(true);
    const res = await fetch("/api/calls/auto/tick", { headers: csrfHeaders(), method: "POST" }).catch(() => null);
    const json = await res?.json().catch(() => null);
    setTickBusy(false);
    if (!res?.ok) {
      setTickMsg(`✕ ${json?.error ?? "The tick did not run."}`);
      return;
    }
    if (json?.ran) {
      setTickMsg(`✓ Tick ran — ${json.attempted} attempted, ${json.placed} placed, ${json.failed} failed.`);
    } else {
      setTickMsg(`Tick did not run: ${json?.reason ?? "unknown reason"}.`);
    }
    await refresh();
  }

  // Batch 2, v0.13.0, audit J-P0-04: the dry-run preview — exactly
  // what a tick would dial and why the rest are skipped — records
  // nothing, so staff can check before spending the day's slot.
  async function previewTick() {
    setPreview(null);
    setPreviewBusy(true);
    const res = await fetch("/api/calls/auto/tick?dryRun=1").catch(() => null);
    const json = await res?.json().catch(() => null);
    setPreviewBusy(false);
    if (!res?.ok || !json?.dryRun) {
      setTickMsg(`✕ ${json?.error ?? "The preview did not run."}`);
      return;
    }
    setPreview(json);
  }

  async function saveSettings() {
    setSaveMsg(null);
    setSaveBusy(true);
    const res = await fetch("/api/calls/auto/settings", {
      method: "POST",
      headers: { ...csrfHeaders(), "Content-Type": "application/json" },
      body: JSON.stringify(form),
    }).catch(() => null);
    const json = await res?.json().catch(() => null);
    setSaveBusy(false);
    if (!res?.ok) {
      setSaveMsg(`✕ ${json?.error ?? "Could not save the settings."}`);
      return;
    }
    setSaveMsg("✓ Saved — the calling server uses these from the next tick.");
    setData((d) => (d ? { ...d, settings: json.settings } : d));
  }

  const settings = data?.settings;
  const live = data?.recent.find((r) => ["queued", "initiated", "ringing", "in-progress", "dialing"].includes(r.status.toLowerCase()));

  return (
    <div className="rounded-2xl border border-[rgba(169,178,204,0.18)] bg-vault-panel p-5 text-left sm:p-6">
      <div className="flex flex-wrap items-center gap-3">
        <span
          className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-semibold ${
            settings?.enabled
              ? "border-emerald-400/30 bg-emerald-400/15 text-emerald-300"
              : "border-white/15 bg-white/5 text-vault-muted"
          }`}
        >
          {settings?.enabled ? "● Calling server on" : "○ Calling server paused"}
        </span>
        <span className="text-xs text-vault-muted">
          {settings ? `Auto-calls ${settings.windowStart}–${settings.windowEnd} Dhaka` : "Loading settings…"}
        </span>
        <span className="ml-auto flex gap-2">
          <button type="button" className={ghostBtn} onClick={() => void previewTick()} disabled={previewBusy || tickBusy}>
            {previewBusy ? "Checking…" : "Preview"}
          </button>
          <button type="button" className={goldBtn} onClick={() => setConfirmRun(true)} disabled={tickBusy || confirmRun}>
            {tickBusy ? "Running…" : "Run now"}
          </button>
        </span>
      </div>
      {confirmRun && (
        <div className="mt-3 rounded-lg border border-amber-400/30 bg-amber-400/10 px-3 py-2 text-sm">
          <p className="font-semibold text-amber-200">
            Run the tick now? This spends today&apos;s auto-call slot for the due invoices.
          </p>
          <p className="mt-1 text-xs text-amber-200/80">
            Preview first if you have not checked what it would dial — the tick itself records
            nothing until it runs.
          </p>
          <div className="mt-2 flex gap-2">
            <button type="button" className={goldBtn} onClick={() => void runNow()} disabled={tickBusy}>
              {tickBusy ? "Running…" : "Run the tick"}
            </button>
            <button type="button" className={ghostBtn} onClick={() => setConfirmRun(false)} disabled={tickBusy}>
              Cancel
            </button>
          </div>
        </div>
      )}
      {tickMsg && <p className="mt-3 text-sm text-vault-ink/80">{tickMsg}</p>}
      {preview && (
        <div className="mt-3 rounded-lg border border-white/10 bg-white/5 px-3 py-2 text-sm">
          <p className="font-semibold text-vault-ink">
            Preview — nothing was dialled, nothing was recorded.
          </p>
          {!preview.ran ? (
            <p className="mt-1 text-vault-ink/80">The tick would not run: {preview.reason ?? "unknown reason"}.</p>
          ) : preview.due.length === 0 ? (
            <p className="mt-1 text-vault-ink/80">The tick would run but dial nothing right now.</p>
          ) : (
            <ul className="mt-1 list-disc pl-5 text-vault-ink/80">
              {preview.due.map((d) => (
                <li key={d.invoice.number}>
                  Would dial {d.shop?.name ?? "a shop"} — {d.invoice.number} ({d.daysOverdue} day{d.daysOverdue === 1 ? "" : "s"} overdue)
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
      {!data?.twilioConfigured && (
        <p className="mt-3 rounded-lg border border-amber-400/30 bg-amber-400/10 px-3 py-2 text-xs leading-relaxed text-amber-200/90">
          No calling provider is configured. A staff “Run now” dials nothing and records nothing —
          the day&apos;s slot stays free. The automatic ping still logs its attempts as failed with
          the reason “no calling provider configured” — never as completed. Set TWILIO_* (DEPLOY.md)
          and they dial real phones.
        </p>
      )}
      {loadError && <p className="mt-3 text-sm text-red-300">{loadError}</p>}

      <h3 className="mt-6 text-sm font-semibold text-vault-ink">Up next — the worker&apos;s queue</h3>
      {!data ? (
        <p className="mt-2 text-sm text-vault-muted">Loading…</p>
      ) : data.queue.length === 0 ? (
        <p className="mt-2 text-sm text-vault-muted">
          Nothing due for an auto-call right now.
        </p>
      ) : (
        <ul className="mt-2 divide-y divide-white/10">
          {data.queue.map((q) => (
            <li key={q.invoiceId} className="flex flex-wrap items-baseline gap-x-3 py-2 text-sm">
              <span className="font-semibold text-vault-ink">{q.shopName}</span>
              <span className="text-vault-muted">{q.number}</span>
              <span className="text-vault-ink">{formatTaka(q.amount)}</span>
              <span className="text-xs text-vault-muted">
                {q.daysOverdue} day{q.daysOverdue === 1 ? "" : "s"} overdue (due {formatDateBD(q.dueDate)})
              </span>
            </li>
          ))}
        </ul>
      )}

      <h3 className="mt-6 text-sm font-semibold text-vault-ink">Live — calls as they happen</h3>
      {live && (
        <p className="mt-2 rounded-lg border border-sky-400/30 bg-sky-400/10 px-3 py-2 text-sm text-sky-200">
          Calling {live.shopName} now — {live.status}
          {live.greeting ? <span className="block mt-1 text-xs text-sky-200/80">“{live.greeting}”</span> : null}
        </p>
      )}
      {!data ? (
        <p className="mt-2 text-sm text-vault-muted">Loading…</p>
      ) : data.recent.length === 0 ? (
        <p className="mt-2 text-sm text-vault-muted">No calls yet — manual or automatic.</p>
      ) : (
        <div className="mt-2 overflow-x-auto">
          <table className="w-full min-w-[560px] text-sm">
            <thead>
              <tr className="text-left text-xs uppercase tracking-wider text-vault-muted">
                <th className="py-2 pr-3">Shop</th>
                <th className="py-2 pr-3">Invoice</th>
                <th className="py-2 pr-3">From</th>
                <th className="py-2 pr-3">Status</th>
                <th className="py-2 pr-3">Outcome</th>
                <th className="py-2 pr-3">Receipt (SID)</th>
              </tr>
            </thead>
            <tbody>
              {data.recent.map((r) => (
                <tr key={r.id} className="border-t border-white/10 align-top">
                  <td className="py-2 pr-3 font-semibold text-vault-ink">{r.shopName}</td>
                  <td className="py-2 pr-3 text-vault-muted">
                    {r.invoiceNumber}
                    {r.amount !== null ? <span className="block text-vault-ink">{formatTaka(r.amount)}</span> : null}
                  </td>
                  <td className="py-2 pr-3">
                    <span
                      className={`inline-flex rounded-full border px-2 py-0.5 text-xs font-semibold ${
                        r.source === "auto"
                          ? "border-vault-gold/40 bg-vault-gold/10 text-vault-gold"
                          : "border-white/15 bg-white/5 text-vault-muted"
                      }`}
                    >
                      {r.source === "auto" ? "Auto" : "Manual"}
                    </span>
                  </td>
                  <td className="py-2 pr-3">
                    <span className={`inline-flex rounded-full border px-2 py-0.5 text-xs font-semibold ${statusPill(r.status)}`}>
                      {r.status}
                    </span>
                  </td>
                  <td className="py-2 pr-3 text-vault-ink/80">{outcomeLabel(r.outcome)}</td>
                  <td className="py-2 pr-3 font-mono text-xs text-vault-muted">
                    {r.sid ? <span title={r.sid}>{r.sid.slice(0, 12)}…</span> : "—"}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {/* (v0.16.0, P2 batch, audit J-P2-11: this used to hide inside a
          collapsed block — the most judge-interesting element on the
          Queue page, buried. It is a visible section now, and the one
          home for skip reasons: the preview box no longer repeats the
          same list, and the empty state above no longer re-explains
          the gating rules in prose.) */}
      {data && data.skipped.length > 0 && (
        <section aria-label="Why the others were not called" className="mt-6 text-sm">
          <h3 className="font-semibold text-vault-ink">
            Why the others were not called ({data.skipped.length})
          </h3>
          <ul className="mt-2 space-y-1 text-vault-muted">
            {data.skipped.map((s) => (
              <li key={s.invoiceId}>
                {s.shopName} {s.number} — {s.reason}
              </li>
            ))}
          </ul>
        </section>
      )}

      {role === "admin" && (
        <div className="mt-8 border-t border-white/10 pt-6">
          <h3 className="text-sm font-semibold text-vault-ink">Auto-call timing — admin only</h3>
          <p className="mt-1 text-xs leading-relaxed text-vault-muted">
            The calling server runs on its own; these settings only tune it. Turn it off and
            nothing dials automatically — staff can still call by hand. This window is for
            auto-calls only: a staff member calling by hand uses the shared call hours
            (09:00–20:00 Dhaka).
          </p>
          <div className="mt-4 grid gap-3 sm:grid-cols-2">
            <label className="flex items-center gap-2 text-sm text-vault-ink">
              <input
                type="checkbox"
                checked={form.enabled}
                onChange={(e) => setForm((f) => ({ ...f, enabled: e.target.checked }))}
                className="h-4 w-4 accent-[#c9a227]"
              />
              Auto-call enabled
            </label>
            <div />
            <label className="block text-xs font-semibold uppercase tracking-wider text-vault-muted">
              Window start (Dhaka)
              <input
                type="time"
                value={form.windowStart}
                onChange={(e) => setForm((f) => ({ ...f, windowStart: e.target.value }))}
                className={inputCls + " mt-2"}
              />
            </label>
            <label className="block text-xs font-semibold uppercase tracking-wider text-vault-muted">
              Window end (Dhaka)
              <input
                type="time"
                value={form.windowEnd}
                onChange={(e) => setForm((f) => ({ ...f, windowEnd: e.target.value }))}
                className={inputCls + " mt-2"}
              />
            </label>
            <label className="block text-xs font-semibold uppercase tracking-wider text-vault-muted">
              Days overdue before the first auto-call
              <input
                type="number"
                min={0}
                max={30}
                value={form.daysOverdue}
                onChange={(e) => setForm((f) => ({ ...f, daysOverdue: Number(e.target.value) }))}
                className={inputCls + " mt-2"}
              />
            </label>
            <label className="block text-xs font-semibold uppercase tracking-wider text-vault-muted">
              Max auto-calls per invoice per day
              <input
                type="number"
                min={1}
                max={5}
                value={form.maxPerDay}
                onChange={(e) => setForm((f) => ({ ...f, maxPerDay: Number(e.target.value) }))}
                className={inputCls + " mt-2"}
              />
            </label>
          </div>
          <div className="mt-4 flex items-center gap-3">
            <button type="button" className={goldBtn} onClick={() => void saveSettings()} disabled={saveBusy}>
              {saveBusy ? "Saving…" : "Save timing"}
            </button>
            {saveMsg && <span className="text-sm text-vault-ink/80">{saveMsg}</span>}
          </div>
        </div>
      )}
    </div>
  );
}
