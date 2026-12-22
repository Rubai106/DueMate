"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { csrfHeaders } from "@/lib/csrf-client";
import { ghostBtn, goldBtn, inputCls, displayUsername } from "@/lib/ui";
import { formatDateBD } from "@/lib/dates";
import DateInput from "./DateInput";

// v0.24.0 — the distributor's side of a two-way commitment: what we have
// undertaken to do for this retailer, who does it and by when. The
// retailer sees open and recently closed items on their bill page.
// Closing or cancelling is permanent and recorded; nothing is deleted.
// v0.28.0 — the due date uses the shared calendar field (no limit: the server
// has none), and closing an item asks for its note only when it is opened.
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
  const [due, setDue] = useState("");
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
  const field = "block text-sm font-medium";
  const close = (id: number, action: "done" | "cancel", note: string) =>
    send(`/api/commitments/${id}`, { action, note }, action === "done" ? "Marked done." : "Cancelled.");
  return (
    <section id="our-commitments" aria-labelledby="oc-h" className="scroll-mt-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 id="oc-h" className="text-sm font-semibold text-vault-ink">What we promised this retailer</h3>
        <button type="button" className={ghostBtn} onClick={() => setOpen(!open)} aria-expanded={open}>{open ? "Close" : "Record a commitment"}</button>
      </div>
      <p className="mt-0.5 text-xs text-vault-muted">The retailer can see these unless marked internal.</p>
      {open && <form className="mt-3 grid max-w-2xl gap-3 border-t border-hairline pt-3 sm:grid-cols-2" onSubmit={async (e) => {
        e.preventDefault();
        const f = new FormData(e.currentTarget);
        const ok = await send("/api/commitments", { shopId, kind: f.get("kind"), description: f.get("description"), dueDate: f.get("dueDate"),
          invoiceId: f.get("invoiceId") || null, assignedTo: f.get("assignedTo") || null, visibleToRetailer: f.get("internal") !== "on", key }, "Commitment recorded.");
        if (ok) { setOpen(false); setDue(""); setKey(crypto.randomUUID()); }
      }}>
        <label className={field}>What we will do<select name="kind" required className={inputCls + " mt-1"}><option value="">Choose</option>
          {Object.entries(KINDS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></label>
        <label className={field}>Do it by<DateInput name="dueDate" required value={due} onChange={setDue} ariaLabel="Do it by" className={inputCls + " mt-1"} /></label>
        <label className={field + " sm:col-span-2"}>Details (3–300 characters)<input name="description" required minLength={3} maxLength={300} className={inputCls + " mt-1"} /></label>
        <label className={field}>Invoice (optional)<select name="invoiceId" className={inputCls + " mt-1"}><option value="">Whole account</option>
          {invoices.map((i) => <option key={i.id} value={i.id}>{i.number}</option>)}</select></label>
        <label className={field}>Who does it<select name="assignedTo" className={inputCls + " mt-1"}><option value="">Unassigned</option>
          {users.map((u) => <option key={u.id} value={u.id}>{displayUsername(u.username)}</option>)}</select></label>
        <label className="flex min-h-11 items-center gap-2 text-sm"><input type="checkbox" name="internal" className="h-4 w-4 accent-vault-gold" /> Internal only (not shown to the retailer)</label>
        <div className="sm:justify-self-end"><button className={goldBtn} disabled={busy}>{busy ? "Saving…" : "Save commitment"}</button></div>
      </form>}
      {msg && <p role={msg.ok ? "status" : "alert"} className={`mt-2 text-sm font-medium ${msg.ok ? "text-accent" : "text-[#b3261e]"}`}>{msg.text}</p>}
      {rows.length === 0 ? <p className="mt-2 text-sm text-vault-muted">No commitments recorded.</p> : (
        <ul className="mt-2 divide-y divide-hairline border-t border-hairline">{rows.map((c) => (
          <li key={c.id} className="py-2.5 text-sm">
            <p><span className="font-semibold">{KINDS[c.kind] ?? c.kind}</span>{c.invoice_number ? ` · ${c.invoice_number}` : ""} — {c.description}</p>
            <p className="text-xs text-vault-muted">
              <span className={c.status === "open" && c.overdue ? "font-semibold text-[#a1261b]" : "font-semibold"}>{c.status === "open" ? (c.overdue ? `Late — was due ${formatDateBD(c.due_date)}` : `Due ${formatDateBD(c.due_date)}`) : c.status === "done" ? "Done" : "Cancelled"}</span>
              {c.assigned_name ? ` · ${displayUsername(c.assigned_name)}` : " · nobody assigned"} · recorded by {displayUsername(c.created_by_name)}{c.visible_to_retailer ? "" : " · internal"}
              {c.close_note ? ` · ${c.close_note}` : ""}</p>
            {c.status === "open" && <details className="group">
              <summary className="inline-flex min-h-11 cursor-pointer list-none items-center gap-1 text-sm font-semibold text-vault-gold hover:text-vault-goldsoft [&::-webkit-details-marker]:hidden">Close this item<span aria-hidden="true" className="text-xs transition-transform group-open:rotate-90">›</span></summary>
              <form className="flex max-w-2xl flex-wrap items-end gap-2 pb-1" onSubmit={(e) => { e.preventDefault(); void close(c.id, "done", String(new FormData(e.currentTarget).get("note") ?? "")); }}>
                <label className="min-w-0 flex-1 basis-56 text-xs font-medium">Note (required to cancel)<input name="note" maxLength={300} className={inputCls + " mt-1"} /></label>
                <button className={ghostBtn} disabled={busy}>Mark done</button>
                <button type="button" className={ghostBtn} disabled={busy} onClick={(e) => void close(c.id, "cancel", String(new FormData(e.currentTarget.form!).get("note") ?? ""))}>Cancel it</button>
              </form>
            </details>}
          </li>))}</ul>
      )}
    </section>
  );
}
