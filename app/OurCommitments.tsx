"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { csrfHeaders } from "@/lib/csrf-client";
import { ghostBtn, goldBtn, inputCls, displayUsername } from "@/lib/ui";

// v0.24.0 — the distributor's side of a two-way commitment: what we have
// undertaken to do for this retailer, who does it and by when. The
// retailer sees open and recently closed items on their bill page.
// Closing or cancelling is permanent and recorded; nothing is deleted.
const KINDS: Record<string, string> = {
  corrected_invoice: "Send a corrected invoice", credit_note: "Issue a credit note", replace_goods: "Replace damaged or missing goods",
  collect_returns: "Collect returned goods", call_back: "Call the retailer back", visit: "Visit the shop", statement: "Send an account statement", other: "Other",
};
interface Row { id: number; kind: string; description: string; due_date: string; status: string; assigned_name: string | null; invoice_number: string | null;
  overdue: boolean; close_note: string; created_by_name: string; visible_to_retailer: boolean }

export default function OurCommitments({ shopId, rows, invoices, users }: {
  shopId: number; rows: Row[]; invoices: { id: number; number: string }[]; users: { id: number; username: string }[];
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [key, setKey] = useState(() => crypto.randomUUID());
  async function send(url: string, body: unknown, ok: string) {
    setBusy(true); setMsg(null);
    try {
      const r = await fetch(url, { method: "POST", headers: { ...csrfHeaders(), "Content-Type": "application/json" }, body: JSON.stringify(body) });
      const b = await r.json().catch(() => ({}));
      if (!r.ok) { setMsg({ ok: false, text: b.error ?? "Not saved." }); return false; }
      setMsg({ ok: true, text: ok }); router.refresh(); return true;
    } catch { setMsg({ ok: false, text: "No answer from the server. Try again — it will not be saved twice." }); return false; }
    finally { setBusy(false); }
  }
  return (
    <section id="our-commitments" aria-labelledby="oc-h" className="scroll-mt-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 id="oc-h" className="text-sm font-semibold text-vault-muted">What we promised this retailer</h3>
        <button type="button" className={ghostBtn} onClick={() => setOpen(!open)} aria-expanded={open}>{open ? "Close" : "Record a commitment"}</button>
      </div>
      <p className="text-xs text-vault-muted">The distributor's side of the agreement — what we promised to do. The retailer can see these unless marked internal.</p>
      {msg && <p role={msg.ok ? "status" : "alert"} className="mt-2 text-sm">{msg.text}</p>}
      {open && <form className="mt-3 grid gap-3 sm:grid-cols-2" onSubmit={async (e) => {
        e.preventDefault();
        const f = new FormData(e.currentTarget);
        const ok = await send("/api/commitments", { shopId, kind: f.get("kind"), description: f.get("description"), dueDate: f.get("dueDate"),
          invoiceId: f.get("invoiceId") || null, assignedTo: f.get("assignedTo") || null, visibleToRetailer: f.get("internal") !== "on", key }, "Commitment recorded.");
        if (ok) { setOpen(false); setKey(crypto.randomUUID()); }
      }}>
        <label className="text-sm">What we will do<select name="kind" required className={inputCls}><option value="">Choose</option>
          {Object.entries(KINDS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></label>
        <label className="text-sm">By (yyyy-mm-dd)<input name="dueDate" required pattern="\d{4}-\d{2}-\d{2}" placeholder="2026-12-28" className={inputCls} /></label>
        <label className="text-sm sm:col-span-2">Details (3–300 characters)<input name="description" required minLength={3} maxLength={300} className={inputCls} /></label>
        <label className="text-sm">Invoice (optional)<select name="invoiceId" className={inputCls}><option value="">Whole account</option>
          {invoices.map((i) => <option key={i.id} value={i.id}>{i.number}</option>)}</select></label>
        <label className="text-sm">Who does it<select name="assignedTo" className={inputCls}><option value="">Unassigned</option>
          {users.map((u) => <option key={u.id} value={u.id}>{displayUsername(u.username)}</option>)}</select></label>
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" name="internal" className="accent-vault-gold" /> Internal only (not shown to the retailer)</label>
        <button className={goldBtn} disabled={busy}>Save commitment</button>
      </form>}
      {rows.length === 0 ? <p className="mt-2 text-sm text-vault-muted">No commitments recorded.</p> : (
        <ul className="mt-3 space-y-2">{rows.map((c) => (
          <li key={c.id} className="rounded-lg border border-hairline p-3 text-sm">
            <p><span className="font-semibold">{KINDS[c.kind] ?? c.kind}</span>{c.invoice_number ? ` · ${c.invoice_number}` : ""} — {c.description}</p>
            <p className="text-xs text-vault-muted">
              {c.status === "open" ? (c.overdue ? `Overdue since ${c.due_date}` : `Due ${c.due_date}`) : c.status === "done" ? "Done" : "Cancelled"}
              {c.assigned_name ? ` · ${displayUsername(c.assigned_name)}` : " · unassigned"} · recorded by {displayUsername(c.created_by_name)}{c.visible_to_retailer ? "" : " · internal"}
              {c.close_note ? ` · ${c.close_note}` : ""}</p>
            {c.status === "open" && <form className="mt-2 flex flex-wrap gap-2" onSubmit={(e) => e.preventDefault()}>
              <input aria-label="Note" name="note" placeholder="Note (required to cancel)" maxLength={300} className={inputCls + " max-w-xs"} id={`cn-${c.id}`} />
              <button type="button" className={ghostBtn} disabled={busy} onClick={() => send(`/api/commitments/${c.id}`, { action: "done",
                note: (document.getElementById(`cn-${c.id}`) as HTMLInputElement)?.value }, "Marked done.")}>Mark done</button>
              <button type="button" className={ghostBtn} disabled={busy} onClick={() => send(`/api/commitments/${c.id}`, { action: "cancel",
                note: (document.getElementById(`cn-${c.id}`) as HTMLInputElement)?.value }, "Cancelled.")}>Cancel</button>
            </form>}
          </li>))}</ul>
      )}
    </section>
  );
}
