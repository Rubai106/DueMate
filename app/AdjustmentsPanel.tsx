"use client";
import { useState } from "react";
import { csrfHeaders } from "@/lib/csrf-client";
import { cardCls, ghostBtn, goldBtn, inputCls } from "@/lib/ui";
import { formatTaka } from "@/lib/format";

// v0.22.0 — prepare, submit, approve and reject credit notes. Every
// decision goes to the server, which re-checks role, policy, the current
// balance and the workspace; this panel only collects input and shows the
// server's answer.
export interface AdjustmentView {
  id: number; reference: string; category: string; description: string; quantity: string | null; amount: number;
  reason: string; supportingRef: string; status: string; invoiceNumber: string; shopName: string; createdBy: string;
  decidedBy: string | null; decisionNote: string; createdAt: string; decidedAt: string | null;
}
interface Found { id: number; number: string; shop_name: string; amount: number; credited_total: number; allocated_total: number; collectible: number; pending_adjustments: number; status: string }

export const CATEGORY_LABEL: Record<string, string> = {
  return: "Returned goods", damaged: "Damaged goods", expired: "Expired goods", scheme: "Scheme / promotion",
  trade_discount: "Trade discount", commercial: "Commercial settlement", other: "Other adjustment",
};
const STATUS_LABEL: Record<string, string> = { draft: "Draft", submitted: "Waiting for approval", approved: "Approved", rejected: "Rejected", withdrawn: "Withdrawn" };

async function post(url: string, body: unknown) {
  const r = await fetch(url, { method: "POST", headers: { ...csrfHeaders(), "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const j = await r.json().catch(() => ({}));
  return { ok: r.ok, body: j as { error?: string; errors?: string[] } };
}

export default function AdjustmentsPanel({ rows, meUsername, canPrepare, canApprove, isOwner, policy }: {
  rows: AdjustmentView[]; meUsername: string; canPrepare: boolean; canApprove: boolean; isOwner: boolean;
  policy: { adjustmentApproval: string; ownerSelfApproval: boolean };
}) {
  const [query, setQuery] = useState("");
  const [found, setFound] = useState<Found[]>([]);
  const [searched, setSearched] = useState<string | null>(null);
  const [picked, setPicked] = useState<Found | null>(null);
  const [form, setForm] = useState({ category: "return", description: "", quantity: "", amount: "", reason: "", supportingRef: "" });
  const [msg, setMsg] = useState<{ kind: "ok" | "err"; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [filter, setFilter] = useState("submitted");
  const [notes, setNotes] = useState<Record<number, string>>({});

  async function search() {
    setPicked(null);
    const q = query.trim();
    const r = await fetch(`/api/invoices/lookup?q=${encodeURIComponent(q)}`);
    setFound(r.ok ? (await r.json()).invoices : []);
    setSearched(q);
  }
  async function create(submit: boolean) {
    if (!picked) return;
    setBusy(true); setMsg(null);
    const r = await post("/api/adjustments", { invoiceId: picked.id, ...form, amount: Number(form.amount), quantity: form.quantity === "" ? null : Number(form.quantity), submit, idempotencyKey: crypto.randomUUID() });
    setBusy(false);
    if (!r.ok) { setMsg({ kind: "err", text: r.body.errors?.join("; ") ?? r.body.error ?? "Not saved" }); return; }
    location.reload();
  }
  async function act(id: number, action: string) {
    setBusy(true); setMsg(null);
    const r = await post(`/api/adjustments/${id}`, { action, note: notes[id] ?? "" });
    setBusy(false);
    if (!r.ok) { setMsg({ kind: "err", text: r.body.error ?? "Not saved" }); return; }
    location.reload();
  }
  async function savePolicy(adjustmentApproval: string, ownerSelfApproval: boolean) {
    const r = await post("/api/workspace/adjustment-policy", { adjustmentApproval, ownerSelfApproval });
    if (!r.ok) setMsg({ kind: "err", text: r.body.error ?? "Not saved" }); else location.reload();
  }
  const remainingOf = (f: Found) => Number(f.amount) - Number(f.allocated_total) - Number(f.credited_total);
  // A credit note can never exceed what the bill still owes — the
  // submit buttons stay disabled (with the figure named) instead of
  // letting staff submit and bounce off the server.
  const noteAmount = Number(form.amount);
  const overBalance = !!picked && form.amount !== "" && noteAmount > remainingOf(picked);
  const shown = rows.filter((a) => filter === "all" || a.status === filter);
  const countOf = (status: string) => rows.filter((a) => a.status === status).length;
  const filterLabel = filter === "all" ? "All" : STATUS_LABEL[filter] ?? filter;

  return (
    <div className="mt-6 space-y-6">
      {msg && <p role={msg.kind === "err" ? "alert" : "status"} className={`rounded-lg border px-3 py-2 text-sm ${msg.kind === "err" ? "border-red-400/50 text-[#b3261e]" : "border-emerald-400/40 text-accent"}`}>{msg.text}</p>}

      {canPrepare && (
        <section className={cardCls} aria-labelledby="new-note">
          <h2 id="new-note" className="font-vault text-[1.05rem] font-semibold">Prepare a credit note</h2>
          <form className="mt-3 flex flex-wrap items-end gap-2" onSubmit={(e) => { e.preventDefault(); void search(); }}>
            <label className="min-w-[240px] flex-1 text-sm">Invoice number or shop name
              <input className={inputCls + " mt-1"} value={query} onChange={(e) => setQuery(e.target.value)} placeholder="e.g. INV-1042 or Rahim Store" />
            </label>
            <button className={ghostBtn} type="submit">Find invoice</button>
            {(query || searched !== null || picked) && (
              <button className={ghostBtn} type="button" onClick={() => { setQuery(""); setFound([]); setSearched(null); setPicked(null); setMsg(null); }}>Clear</button>
            )}
          </form>
          {found.length > 0 && !picked && (
            <ul className="mt-3 divide-y divide-hairline rounded-lg border border-hairline" aria-label="Matching invoices">
              {found.map((f) => (
                <li key={f.id}>
                  <button type="button" className="flex w-full flex-wrap justify-between gap-2 px-3 py-2 text-left text-sm hover:bg-accent-soft/60" onClick={() => setPicked(f)}>
                    <span>{f.shop_name} · {f.number}{f.status === "DISPUTED" ? " · disputed — whole bill paused until decided" : ""}</span>
                    <span className="font-mono">owes {formatTaka(remainingOf(f))}{Number(f.pending_adjustments) > 0 ? ` · ${formatTaka(Number(f.pending_adjustments))} already waiting` : ""}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
          {searched !== null && found.length === 0 && !picked && (
            <p role="status" className="mt-3 rounded-lg border border-hairline px-3 py-2 text-sm text-vault-muted">
              No invoice that can take a credit note matches &ldquo;{searched}&rdquo;. Check the invoice number or shop name and search again. A disputed or held bill does not appear here — the whole bill is paused until a person decides — and a settled invoice cannot take a credit note.
            </p>
          )}
          {picked && (
            <div className="mt-4 space-y-3">
              <p className="text-sm">
                <strong>{picked.shop_name} · {picked.number}</strong> — invoice {formatTaka(Number(picked.amount))}, verified paid {formatTaka(Number(picked.allocated_total))},
                credits {formatTaka(Number(picked.credited_total))}, <strong>still owed {formatTaka(remainingOf(picked))}</strong>{Number(picked.pending_adjustments) > 0 ? <>, with {formatTaka(Number(picked.pending_adjustments))} in credit notes already waiting</> : null}.{" "}
                <button type="button" className="font-semibold text-vault-gold hover:text-vault-goldsoft" onClick={() => setPicked(null)}>Change</button>
              </p>
              <div className="grid gap-3 sm:grid-cols-2">
                <label className="text-sm">Type
                  <select className={inputCls + " mt-1"} value={form.category} onChange={(e) => setForm({ ...form, category: e.target.value })}>
                    {Object.entries(CATEGORY_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
                  </select>
                </label>
                <label className="text-sm">Amount (৳)
                  <input className={inputCls + " mt-1"} inputMode="numeric" value={form.amount} onChange={(e) => setForm({ ...form, amount: e.target.value.replace(/[^0-9]/g, "") })} required />
                </label>
                <label className="text-sm">What (product / items)
                  <input className={inputCls + " mt-1"} value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} placeholder="12 cartons detergent 500g" required />
                </label>
                <label className="text-sm">Quantity (optional)
                  <input className={inputCls + " mt-1"} inputMode="decimal" value={form.quantity} onChange={(e) => setForm({ ...form, quantity: e.target.value })} />
                </label>
                <label className="text-sm sm:col-span-2">Reason
                  <input className={inputCls + " mt-1"} value={form.reason} onChange={(e) => setForm({ ...form, reason: e.target.value })} placeholder="Returned unsold stock on delivery day" required />
                </label>
                <label className="text-sm sm:col-span-2">Supporting reference (return slip, photo id — optional)
                  <input className={inputCls + " mt-1"} value={form.supportingRef} onChange={(e) => setForm({ ...form, supportingRef: e.target.value })} />
                </label>
              </div>
              {overBalance && (
                <p role="alert" className="text-sm font-semibold text-[#b3261e]">
                  That is more than the {formatTaka(remainingOf(picked))} this bill still owes — a credit note cannot exceed the balance. Enter {formatTaka(remainingOf(picked))} or less.
                </p>
              )}
              <div className="flex flex-wrap gap-2">
                <button type="button" className={goldBtn} disabled={busy || overBalance} onClick={() => create(true)}>Submit for approval</button>
                <button type="button" className={ghostBtn} disabled={busy || overBalance} onClick={() => create(false)}>Save as draft</button>
              </div>
            </div>
          )}
        </section>
      )}

      <section className={cardCls} aria-labelledby="notes-list">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 id="notes-list" className="font-vault text-[1.05rem] font-semibold">Credit notes — {filterLabel} ({shown.length} · {formatTaka(shown.reduce((sum, a) => sum + a.amount, 0))})</h2>
          <label className="text-sm">Show{" "}
            <select className={inputCls + " ml-1 inline-block w-auto"} value={filter} onChange={(e) => setFilter(e.target.value)}>
              <option value="submitted">Waiting for approval ({countOf("submitted")})</option><option value="draft">Drafts ({countOf("draft")})</option>
              <option value="approved">Approved ({countOf("approved")})</option><option value="rejected">Rejected ({countOf("rejected")})</option><option value="all">All ({rows.length})</option>
            </select>
          </label>
        </div>
        {shown.length === 0 ? <p className="mt-3 text-sm text-vault-muted">No credit notes are {filterLabel.toLowerCase()}. {countOf("approved") > 0 && filter !== "approved" ? `There ${countOf("approved") === 1 ? "is 1 approved note" : `are ${countOf("approved")} approved notes`} — choose “Approved” above to see ${countOf("approved") === 1 ? "it" : "them"}.` : "Choose another view above to see other notes."}</p> : (
          <ul className="mt-3 space-y-3">
            {shown.map((a) => {
              const own = a.createdBy === meUsername;
              const mayDecide = canApprove && a.status === "submitted" && (!own || (isOwner && policy.ownerSelfApproval));
              return (
                <li key={a.id} className="rounded-xl border border-hairline p-3">
                  <div className="flex flex-wrap justify-between gap-2 text-sm">
                    <span><strong>{a.reference}</strong> · {a.shopName} · {a.invoiceNumber} · {CATEGORY_LABEL[a.category] ?? a.category}</span>
                    <span className="font-mono">{formatTaka(a.amount)} · {STATUS_LABEL[a.status] ?? a.status}</span>
                  </div>
                  <p className="mt-1 text-sm text-vault-muted">{a.description}{a.quantity ? ` (qty ${a.quantity})` : ""} — {a.reason}{a.supportingRef ? ` · ref ${a.supportingRef}` : ""}</p>
                  <p className="mt-1 text-xs text-vault-muted">Prepared by {a.createdBy}{a.decidedBy ? ` · ${STATUS_LABEL[a.status] ?? a.status} by ${a.decidedBy}` : ""}{a.decisionNote ? ` — “${a.decisionNote}”` : ""}</p>
                  {(mayDecide || (a.status === "draft" && own) || (a.status === "submitted" && own)) && (
                    <div className="mt-2 flex flex-wrap items-end gap-2">
                      {mayDecide && (
                        <label className="min-w-[200px] flex-1 text-xs">Note (required to reject)
                          <input className={inputCls + " mt-1"} value={notes[a.id] ?? ""} onChange={(e) => setNotes({ ...notes, [a.id]: e.target.value })} />
                        </label>
                      )}
                      {mayDecide && <button className={goldBtn} disabled={busy} onClick={() => act(a.id, "approve")}>Approve</button>}
                      {mayDecide && <button className={ghostBtn} disabled={busy} onClick={() => act(a.id, "reject")}>Reject</button>}
                      {a.status === "draft" && own && <button className={goldBtn} disabled={busy} onClick={() => act(a.id, "submit")}>Submit</button>}
                      {(a.status === "draft" || a.status === "submitted") && own && <button className={ghostBtn} disabled={busy} onClick={() => act(a.id, "withdraw")}>Withdraw</button>}
                    </div>
                  )}
                  {canApprove && a.status === "submitted" && own && !mayDecide && <p className="mt-2 text-xs text-vault-muted">You prepared this note, so someone else approves it.</p>}
                </li>
              );
            })}
          </ul>
        )}
      </section>

      {isOwner && (
        <section className={cardCls} aria-labelledby="policy">
          <h2 id="policy" className="font-vault text-[1.05rem] font-semibold">Who approves credit notes</h2>
          <div className="mt-3 flex flex-wrap gap-4 text-sm">
            <label className="flex items-center gap-2"><input className="accent-vault-gold" type="radio" name="ap" checked={policy.adjustmentApproval === "owner_only"} onChange={() => savePolicy("owner_only", policy.ownerSelfApproval)} /> Owner only</label>
            <label className="flex items-center gap-2"><input className="accent-vault-gold" type="radio" name="ap" checked={policy.adjustmentApproval === "owner_or_accountant"} onChange={() => savePolicy("owner_or_accountant", policy.ownerSelfApproval)} /> Owner or accountant</label>
            <label className="flex items-center gap-2"><input className="accent-vault-gold" type="checkbox" checked={policy.ownerSelfApproval} onChange={(e) => savePolicy(policy.adjustmentApproval, e.target.checked)} /> The owner may approve a note they prepared (small teams)</label>
          </div>
        </section>
      )}
    </div>
  );
}
