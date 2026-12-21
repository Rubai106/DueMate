"use client";
import { useEffect, useMemo, useState } from "react";
import { csrfHeaders } from "@/lib/csrf-client";
import { cardCls, ghostBtn, goldBtn, inputCls } from "@/lib/ui";
import { formatTaka, parseTakaInput } from "@/lib/format";
import { OUTCOME_LABEL } from "./RoutesPanel";
import DateInput from "./DateInput";

// v0.22.0 — SR task list and the three field actions (visit outcome,
// cash received, bills link). Phone-first layout: one shop card at a time.
interface Inv { id: number; number: string; shop_id: number; shop_name: string; due_date: string; days_overdue: number; amount: number; allocated_total: number; credited_total: number; status: string; pending_declarations: number }
interface Visit { id: number; shop_name: string; outcome: string; created_at: string; reviewed_at: string | null }

async function post(url: string, body: unknown) {
  const r = await fetch(url, { method: "POST", headers: { ...csrfHeaders(), "Content-Type": "application/json" }, body: JSON.stringify(body) });
  return { ok: r.ok, body: (await r.json().catch(() => ({}))) as Record<string, string> };
}

export default function SrWorkspace() {
  const [data, setData] = useState<{ invoices: Inv[]; visits: Visit[]; note?: string } | null>(null);
  const [open, setOpen] = useState<number | null>(null);
  const [mode, setMode] = useState<"visit" | "cash" | null>(null);
  const [f, setF] = useState({ outcome: "proposed_date", invoiceId: "", amount: "", date: "", note: "", receipt: "" });
  const [msg, setMsg] = useState<{ kind: "ok" | "err"; text: string } | null>(null);
  const [link, setLink] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [key, setKey] = useState(() => crypto.randomUUID());
  const load = () => fetch("/api/sr/tasks").then((r) => r.json()).then(setData).catch(() => setMsg({ kind: "err", text: "Could not load your shops — check the connection and reload." }));
  useEffect(() => { void load(); }, []);
  const shops = useMemo(() => {
    const m = new Map<number, { id: number; name: string; invoices: Inv[]; owed: number; maxLate: number }>();
    for (const i of data?.invoices ?? []) {
      const s = m.get(i.shop_id) ?? { id: i.shop_id, name: i.shop_name, invoices: [], owed: 0, maxLate: 0 };
      s.invoices.push(i);
      if (i.status === "OPEN") s.owed += Number(i.amount) - Number(i.allocated_total) - Number(i.credited_total);
      s.maxLate = Math.max(s.maxLate, Number(i.days_overdue));
      m.set(i.shop_id, s);
    }
    return [...m.values()].sort((a, b) => b.maxLate - a.maxLate || b.owed - a.owed);
  }, [data]);
  const reset = () => { setMode(null); setF({ outcome: "proposed_date", invoiceId: "", amount: "", date: "", note: "", receipt: "" }); setKey(crypto.randomUUID()); };

  async function saveVisit(shopId: number) {
    setBusy(true); setMsg(null);
    const r = await post("/api/sr/visits", { shopId, invoiceId: f.invoiceId || null, outcome: f.outcome, proposedAmount: f.amount || null, proposedDate: f.date || null, note: f.note });
    setBusy(false);
    if (!r.ok) return setMsg({ kind: "err", text: r.body.error ?? "Not saved" });
    setMsg({ kind: "ok", text: "Visit saved. The owner will review it." }); reset(); void load();
  }
  async function saveCash() {
    setBusy(true); setMsg(null);
    const r = await post("/api/sr/cash", { invoiceId: Number(f.invoiceId), amount: parseTakaInput(f.amount), receipt: f.receipt, idempotencyKey: key });
    setBusy(false);
    if (!r.ok) return setMsg({ kind: "err", text: r.body.error ?? "Not saved" });
    setMsg({ kind: "ok", text: r.body.message ?? "Recorded — waiting for the owner's check." }); reset(); void load();
  }
  async function makeLink(shopId: number) {
    setBusy(true); setLink(null);
    const r = await post("/api/sr/links", { shopId });
    setBusy(false);
    if (!r.ok) return setMsg({ kind: "err", text: r.body.error ?? "Could not create the link" });
    setLink(r.body.link);
  }

  if (!data) return <p className="mt-6 text-sm text-vault-muted" role="status">Loading…</p>;
  return (
    <div className="mt-5 space-y-3">
      {msg && <p role={msg.kind === "err" ? "alert" : "status"} className={`rounded-lg border px-3 py-2 text-sm ${msg.kind === "err" ? "border-red-400/50 text-[#b3261e]" : "border-emerald-400/40 text-accent"}`}>{msg.text}</p>}
      {data.note && <p className={cardCls + " text-sm"}>{data.note}</p>}
      {shops.length === 0 && !data.note && <p className={cardCls + " text-sm"}>No unpaid invoices on your routes.</p>}
      {shops.map((s) => (
        <section key={s.id} className={cardCls} aria-label={s.name}>
          <button type="button" className="flex min-h-11 w-full items-center gap-3 text-left" aria-expanded={open === s.id} onClick={() => { setOpen(open === s.id ? null : s.id); reset(); setLink(null); }}>
            <span aria-hidden="true" className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-accent-soft text-accent"><svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M4 9h16l-1.2-4.5H5.2z" /><path d="M5 9v11h14V9" /></svg></span>
            <span className="min-w-0 flex-1">
              <span className="block font-semibold">{s.name}</span>
              <span className={`mt-0.5 inline-block text-xs font-semibold ${s.maxLate > 0 ? "text-[#8e2318]" : "text-vault-muted"}`}>{s.maxLate > 0 ? `${s.maxLate} day${s.maxLate === 1 ? '' : 's'} late` : "not yet due"}</span>
            </span>
            <span className="font-mono text-base font-semibold tabular-nums">{formatTaka(s.owed)}</span>
            <span aria-hidden="true" className={`text-vault-muted transition-transform ${open === s.id ? "rotate-90" : ""}`}>›</span>
          </button>
          {open === s.id && (
            <div className="mt-3 space-y-3">
              <ul className="space-y-1 text-sm">
                {s.invoices.map((i) => (
                  <li key={i.id} className="flex flex-wrap justify-between gap-2 border-t border-hairline pt-1">
                    <span>{i.number} · due {String(i.due_date).slice(0, 10)}</span>
                    <span className="font-mono">{i.status === "DISPUTED" ? "disputed — do not collect" : `owes ${formatTaka(Number(i.amount) - Number(i.allocated_total) - Number(i.credited_total))}`}{Number(i.pending_declarations) > 0 ? ` · ${formatTaka(Number(i.pending_declarations))} cash waiting check` : ""}</span>
                  </li>
                ))}
              </ul>
              <div className="flex flex-wrap gap-2">
                <button className={mode === "visit" ? goldBtn : ghostBtn} onClick={() => setMode("visit")}>Record visit</button>
                <button className={mode === "cash" ? goldBtn : ghostBtn} onClick={() => setMode("cash")}>Cash received</button>
                <button className={ghostBtn} disabled={busy} onClick={() => makeLink(s.id)}>Bills link for the retailer</button>
              </div>
              {link && (
                <div className="rounded-lg border border-hairline p-2 text-sm">
                  <p>Share through your usual channel. The retailer can see their bills and reply; using it is optional. One-time link, expires in 24 hours.</p>
                  <input readOnly aria-label="Retailer link" className={inputCls + " mt-1 font-mono text-xs"} value={link} onFocus={(e) => e.target.select()} />
                  <button className={ghostBtn + " mt-2"} onClick={() => navigator.clipboard?.writeText(link)}>Copy</button>
                </div>
              )}
              {mode === "visit" && (
                <form className="grid gap-2" onSubmit={(e) => { e.preventDefault(); void saveVisit(s.id); }}>
                  <label className="text-sm">What happened
                    <select className={inputCls + " mt-1"} value={f.outcome} onChange={(e) => setF({ ...f, outcome: e.target.value })}>
                      {Object.entries(OUTCOME_LABEL).filter(([k]) => k !== "payment_reported").map(([k, v]) => <option key={k} value={k}>{v}</option>)}
                    </select>
                  </label>
                  <label className="text-sm">Invoice (optional)
                    <select className={inputCls + " mt-1"} value={f.invoiceId} onChange={(e) => setF({ ...f, invoiceId: e.target.value })}>
                      <option value="">Whole shop</option>{s.invoices.map((i) => <option key={i.id} value={i.id}>{i.number}</option>)}
                    </select>
                  </label>
                  {f.outcome === "proposed_date" && (
                    <div className="grid grid-cols-2 gap-2">
                      <label className="text-sm">Amount the retailer said (৳)<input className={inputCls + " mt-1"} inputMode="numeric" required value={f.amount} onChange={(e) => setF({ ...f, amount: e.target.value.replace(/[^0-9]/g, "") })} /></label>
                      <div className="text-sm">Date (yyyy-mm-dd)<div className="mt-1"><DateInput ariaLabel="Date the retailer said" className={inputCls} required value={f.date} onChange={(v) => setF({ ...f, date: v })} /></div></div>
                    </div>
                  )}
                  <label className="text-sm">Note<input className={inputCls + " mt-1"} maxLength={500} value={f.note} onChange={(e) => setF({ ...f, note: e.target.value })} /></label>
                  <button className={goldBtn} disabled={busy} type="submit">Save visit</button>
                  <p className="text-xs text-vault-muted">Recorded as what you heard — it is not the retailer&apos;s own confirmation.</p>
                </form>
              )}
              {mode === "cash" && (
                <form className="grid gap-2" onSubmit={(e) => { e.preventDefault(); void saveCash(); }}>
                  <label className="text-sm">Invoice
                    <select className={inputCls + " mt-1"} required value={f.invoiceId} onChange={(e) => setF({ ...f, invoiceId: e.target.value })}>
                      <option value="">Choose</option>{s.invoices.filter((i) => i.status === "OPEN").map((i) => <option key={i.id} value={i.id}>{i.number}</option>)}
                    </select>
                  </label>
                  <label className="text-sm">Amount received (৳)<input className={inputCls + " mt-1"} inputMode="numeric" required value={f.amount} onChange={(e) => setF({ ...f, amount: e.target.value.replace(/[^0-9]/g, "") })} /></label>
                  <label className="text-sm">Receipt / slip number (optional)<input className={inputCls + " mt-1"} maxLength={80} value={f.receipt} onChange={(e) => setF({ ...f, receipt: e.target.value })} /></label>
                  <button className={goldBtn} disabled={busy} type="submit">Report cash</button>
                  <p className="text-xs text-vault-muted">The bill changes only after the owner confirms this cash.</p>
                </form>
              )}
            </div>
          )}
        </section>
      ))}
      {data.visits.length > 0 && (
        <section className={cardCls} aria-label="Your recent visits">
          <h2 className="font-semibold">Your recent visits</h2>
          <ul className="mt-2 space-y-1 text-sm">
            {data.visits.map((v) => <li key={v.id}>{v.shop_name} · {OUTCOME_LABEL[v.outcome] ?? v.outcome} · {v.reviewed_at ? "reviewed" : "waiting for review"}</li>)}
          </ul>
        </section>
      )}
    </div>
  );
}
