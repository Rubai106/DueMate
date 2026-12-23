"use client";
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { csrfHeaders } from "@/lib/csrf-client";
import { ghostBtn, goldBtn, inputCls } from "@/lib/ui";
import { formatTaka, parseTakaInput, takaDigits } from "@/lib/format";
import { formatDateBD } from "@/lib/dates";
import { Card, Chip, Disclosure, type Tone } from "./dashboard/kit";
import SideSheet, { OpenSheet } from "./dashboard/SideSheet";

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

const STATUS_TONE: Record<string, Tone> = { draft: "muted", submitted: "warn", approved: "ok", rejected: "stop", withdrawn: "muted" };
const OFFLINE = "Couldn't reach the server — check the connection and look at the list before trying again.";

async function post(url: string, body: unknown) {
  try {
    const r = await fetch(url, { method: "POST", headers: { ...csrfHeaders(), "Content-Type": "application/json" }, body: JSON.stringify(body) });
    const j = await r.json().catch(() => ({}));
    return { ok: r.ok, body: j as { error?: string; errors?: string[] } };
  } catch {
    return { ok: false, body: { error: OFFLINE } as { error?: string; errors?: string[] } };
  }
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
  // v0.28.0: answers show where the action was (the form, the list or the
  // policy), and a save refreshes the data in place instead of reloading the
  // page, so there is a visible "done" line. Buttons wait for the new data.
  const [msg, setMsg] = useState<{ kind: "ok" | "err"; text: string; at: "form" | "list" | "policy" } | null>(null);
  const [saving, setBusy] = useState(false);
  const [refreshing, startRefresh] = useTransition();
  const router = useRouter();
  const refresh = () => startRefresh(() => router.refresh());
  const busy = saving || refreshing;
  const [finding, setFinding] = useState(false);
  const [deciding, setDeciding] = useState<number | null>(null);
  const [filter, setFilter] = useState("submitted");
  const [notes, setNotes] = useState<Record<number, string>>({});

  async function search() {
    setPicked(null); setMsg(null); setFinding(true);
    const q = query.trim();
    try {
      const r = await fetch(`/api/invoices/lookup?q=${encodeURIComponent(q)}`);
      setFound(r.ok ? (await r.json()).invoices : []);
      setSearched(q);
    } catch {
      setFound([]); setSearched(null);
      setMsg({ kind: "err", text: "Couldn't reach the server — check the connection and search again.", at: "form" });
    } finally { setFinding(false); }
  }
  async function create(submit: boolean) {
    if (!picked) return;
    setBusy(true); setMsg(null);
    const r = await post("/api/adjustments", { invoiceId: picked.id, ...form, amount: parseTakaInput(form.amount), quantity: form.quantity === "" ? null : Number(form.quantity), submit, idempotencyKey: crypto.randomUUID() });
    setBusy(false);
    if (!r.ok) { setMsg({ kind: "err", text: r.body.errors?.join("; ") ?? r.body.error ?? "Not saved", at: "form" }); return; }
    setMsg({ kind: "ok", text: `${formatTaka(parseTakaInput(form.amount))} for ${picked.shop_name} · ${picked.number} — ${submit ? "sent for approval." : "saved as a draft."}`, at: "form" });
    setForm({ category: "return", description: "", quantity: "", amount: "", reason: "", supportingRef: "" });
    setQuery(""); setFound([]); setSearched(null); setPicked(null); setFilter(submit ? "submitted" : "draft");
    refresh();
  }
  async function act(a: AdjustmentView, action: string) {
    setBusy(true); setMsg(null);
    const r = await post(`/api/adjustments/${a.id}`, { action, note: notes[a.id] ?? "" });
    setBusy(false);
    if (!r.ok) { setMsg({ kind: "err", text: `${a.reference}: ${r.body.error ?? "Not saved"}`, at: "list" }); return; }
    const done: Record<string, string> = { approve: "approved — the bill now owes less.", reject: "rejected.", submit: "sent for approval.", withdraw: "withdrawn." };
    setMsg({ kind: "ok", text: `${a.reference} · ${formatTaka(a.amount)} ${done[action] ?? "saved."}`, at: "list" });
    setDeciding(null);
    refresh();
  }
  async function savePolicy(adjustmentApproval: string, ownerSelfApproval: boolean) {
    setBusy(true); setMsg(null);
    const r = await post("/api/workspace/adjustment-policy", { adjustmentApproval, ownerSelfApproval });
    setBusy(false);
    if (!r.ok) setMsg({ kind: "err", text: r.body.error ?? "Not saved", at: "policy" });
    else { setMsg({ kind: "ok", text: "Saved.", at: "policy" }); refresh(); }
  }
  const remainingOf = (f: Found) => Number(f.amount) - Number(f.allocated_total) - Number(f.credited_total);
  // A credit note can never exceed what the bill still owes — the
  // submit buttons stay disabled (with the figure named) instead of
  // letting staff submit and bounce off the server.
  const noteAmount = parseTakaInput(form.amount);
  const overBalance = !!picked && form.amount !== "" && noteAmount > remainingOf(picked);
  const shown = rows.filter((a) => filter === "all" || a.status === filter);
  const countOf = (status: string) => rows.filter((a) => a.status === status).length;
  const filterLabel = filter === "all" ? "All" : STATUS_LABEL[filter] ?? filter;

  const answer = (at: "form" | "list" | "policy", cls = "") => (
    <div aria-live="polite">
      {msg?.at === at && <p role={msg.kind === "err" ? "alert" : "status"} className={`${cls} rounded-lg border px-3 py-2 text-sm ${msg.kind === "err" ? "border-[#f0c1ba] bg-[#fdf1ef] text-[#8e2318]" : "border-[#bcdcc4] bg-[#eef7f0] text-[#1d5b2c]"}`}>{msg.text}</p>}
    </div>
  );
  const field = "text-sm font-medium";
  const rule = <>
    {policy.adjustmentApproval === "owner_only" ? "Only the owner approves." : "The owner or an accountant approves."}
    {" "}Nobody approves their own note{policy.ownerSelfApproval ? ", except the owner (switched on)" : ""}.
  </>;

  return (
    <div className="mt-6 grid gap-8">
      <section className="min-w-0" aria-labelledby="notes-list">
        <header className="flex flex-wrap items-center justify-between gap-3 border-b border-hairline pb-2.5">
          <h2 id="notes-list" className="text-[1.1rem] font-bold">Credit notes — {filterLabel} ({shown.length} · {formatTaka(shown.reduce((sum, a) => sum + a.amount, 0))})</h2>
          <div className="flex flex-wrap items-center gap-3">
          <label className="flex items-center gap-2 text-sm font-medium">Show
            <select className={inputCls + " !w-auto"} value={filter} onChange={(e) => setFilter(e.target.value)}>
              <option value="submitted">Waiting for approval ({countOf("submitted")})</option><option value="draft">Drafts ({countOf("draft")})</option>
              <option value="approved">Approved ({countOf("approved")})</option><option value="rejected">Rejected ({countOf("rejected")})</option><option value="all">All ({rows.length})</option>
            </select>
          </label>
          {canPrepare && <OpenSheet event="duemate:new-note" className={goldBtn + " min-h-11"}>New credit note</OpenSheet>}
          </div>
        </header>
        {answer("list", "mt-3")}
        {shown.length === 0 ? <p className="py-6 text-[0.95rem] text-vault-muted">No credit notes are {filterLabel.toLowerCase()}. {countOf("approved") > 0 && filter !== "approved" ? `There ${countOf("approved") === 1 ? "is 1 approved note" : `are ${countOf("approved")} approved notes`} — choose “Approved” above to see ${countOf("approved") === 1 ? "it" : "them"}.` : "Choose another view above to see other notes."}</p> : (
          <ul className="divide-y divide-hairline">
            {shown.map((a) => {
              const own = a.createdBy === meUsername;
              const mayDecide = canApprove && a.status === "submitted" && (!own || (isOwner && policy.ownerSelfApproval));
              const open = deciding === a.id;
              return (
                <li key={a.id} className="py-4">
                  <div className="flex flex-wrap items-start gap-x-4 gap-y-2 text-sm">
                    <div className="min-w-0 flex-1 basis-64 [overflow-wrap:anywhere]">
                      <p id={`note-${a.id}`} className="font-semibold">{a.shopName} · {a.invoiceNumber}</p>
                      <p>{CATEGORY_LABEL[a.category] ?? a.category}: {a.description}{a.quantity ? ` (qty ${Number(a.quantity)})` : ""} — {a.reason}{a.supportingRef ? ` · ref ${a.supportingRef}` : ""}</p>
                      <p className="mt-0.5 text-xs text-vault-muted">{a.reference} · {own ? "you" : a.createdBy}, {formatDateBD(new Date(a.createdAt).toLocaleDateString("en-CA", { timeZone: "Asia/Dhaka" }))}{a.decidedBy ? ` · ${STATUS_LABEL[a.status] ?? a.status} by ${a.decidedBy}` : ""}{a.decisionNote ? ` — “${a.decisionNote}”` : ""}</p>
                      {canApprove && a.status === "submitted" && own && !mayDecide && <p className="mt-1 text-xs text-vault-muted">You prepared this note, so someone else approves it.</p>}
                    </div>
                    <div className="flex shrink-0 flex-col items-end gap-1">
                      <b className="text-base font-semibold tabular-nums">{formatTaka(a.amount)}</b>
                      {(filter === "all" || !mayDecide) && <Chip tone={STATUS_TONE[a.status] ?? "muted"}>{STATUS_LABEL[a.status] ?? a.status}</Chip>}
                    </div>
                    {(mayDecide || ((a.status === "draft" || a.status === "submitted") && own)) && (
                      <div className="flex w-full flex-wrap gap-2 sm:w-auto">
                        {mayDecide && <button type="button" aria-describedby={`note-${a.id}`} className={ghostBtn + " min-h-11 flex-1 border-vault-gold/50 sm:flex-none"} disabled={busy} onClick={() => act(a, "approve")}>Approve</button>}
                        {mayDecide && <button type="button" aria-expanded={open} aria-describedby={`note-${a.id}`} className="min-h-11 rounded-lg px-3 text-sm font-semibold text-[#8e2318] hover:bg-[#fdf1ef] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-vault-gold" onClick={() => setDeciding(open ? null : a.id)}>{open ? "Cancel" : "Reject or add a note…"}</button>}
                        {a.status === "draft" && own && <button type="button" aria-describedby={`note-${a.id}`} className={ghostBtn + " min-h-11 flex-1 border-vault-gold/50 sm:flex-none"} disabled={busy} onClick={() => act(a, "submit")}>Submit</button>}
                        {(a.status === "draft" || a.status === "submitted") && own && <button type="button" aria-describedby={`note-${a.id}`} className={ghostBtn + " min-h-11"} disabled={busy} onClick={() => act(a, "withdraw")}>Withdraw</button>}
                      </div>
                    )}
                  </div>
                  {open && mayDecide && (
                    <form className="mt-3 flex flex-wrap items-end gap-2 rounded-lg bg-[#f7f9f8] p-3" onSubmit={(e) => { e.preventDefault(); void act(a, "reject"); }}>
                      <label className="min-w-0 flex-1 basis-60 text-sm font-medium">Note (required to reject)
                        <span className="block text-xs font-normal text-vault-muted">Also saved if you approve.</span>
                        <input autoFocus required className={inputCls + " mt-1"} value={notes[a.id] ?? ""} onChange={(e) => setNotes({ ...notes, [a.id]: e.target.value })} />
                      </label>
                      <button type="submit" className="min-h-11 w-full rounded-lg border border-[#b3261e]/50 bg-surface px-4 text-sm font-semibold text-[#8e2318] hover:bg-[#fdf1ef] disabled:cursor-not-allowed disabled:border-hairline disabled:text-vault-muted/60 sm:w-auto" disabled={busy}>Reject</button>
                    </form>
                  )}
                </li>
              );
            })}
          </ul>
        )}
        <div className="border-t border-hairline pt-1.5">
          <Disclosure summary="What a credit note changes"><p className="max-w-3xl pb-2">For returns, damaged or expired goods, schemes and discounts. The bill keeps its original amount, and collections are not increased. {rule}</p></Disclosure>
        </div>
      </section>
      <div className="max-w-xl">
      {isOwner ? (
        <Card id="policy" title="Who approves credit notes">
          <fieldset disabled={busy} className="grid text-sm">
            <legend className="sr-only">Who approves credit notes</legend>
            <label className="flex min-h-11 items-center gap-2.5"><input className="accent-vault-gold" type="radio" name="ap" checked={policy.adjustmentApproval === "owner_only"} onChange={() => savePolicy("owner_only", policy.ownerSelfApproval)} /> Owner only</label>
            <label className="flex min-h-11 items-center gap-2.5"><input className="accent-vault-gold" type="radio" name="ap" checked={policy.adjustmentApproval === "owner_or_accountant"} onChange={() => savePolicy("owner_or_accountant", policy.ownerSelfApproval)} /> Owner or accountant</label>
            <label className="mt-1 flex min-h-11 items-center gap-2.5 border-t border-hairline pt-1"><input className="accent-vault-gold" type="checkbox" checked={policy.ownerSelfApproval} onChange={(e) => savePolicy(policy.adjustmentApproval, e.target.checked)} /> The owner may approve a note they prepared (small teams)</label>
          </fieldset>
          <p className="mt-1 text-xs text-vault-muted">Otherwise nobody approves their own note.</p>
          {answer("policy", "mt-2")}
        </Card>
      ) : <Card title="Who approves credit notes"><p className="text-sm text-vault-muted">{rule}</p></Card>}
      </div>
      {canPrepare && (
        <SideSheet id="new-note" title="Prepare a credit note" openOn="duemate:new-note">
          <form className="grid gap-2" onSubmit={(e) => { e.preventDefault(); void search(); }}>
            <label className={field}>Invoice number or shop name
              <input className={inputCls + " mt-1"} value={query} onChange={(e) => setQuery(e.target.value)} placeholder="e.g. INV-1042 or Rahim Store" />
            </label>
            <div className="flex flex-wrap gap-2">
              <button className={ghostBtn + " min-h-11 flex-1"} type="submit" disabled={finding}>{finding ? "Searching…" : "Find invoice"}</button>
              {(query || searched !== null || picked) && (
                <button className={ghostBtn + " min-h-11"} type="button" onClick={() => { setQuery(""); setFound([]); setSearched(null); setPicked(null); setMsg(null); }}>Clear</button>
              )}
            </div>
          </form>
          {found.length > 0 && !picked && (
            <ul className="mt-3 max-h-80 divide-y divide-hairline overflow-y-auto rounded-lg border border-hairline" aria-label="Matching invoices">
              {found.map((f) => (
                <li key={f.id}>
                  <button type="button" className="flex min-h-12 w-full items-center justify-between gap-3 px-3 py-2 text-left text-sm hover:bg-accent-soft/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-vault-gold" onClick={() => setPicked(f)}>
                    <span className="min-w-0 [overflow-wrap:anywhere]"><span className="font-medium">{f.shop_name}</span><span className="block text-xs text-vault-muted">{f.number}{f.status === "DISPUTED" ? " · disputed — whole bill paused until decided" : ""}{Number(f.pending_adjustments) > 0 ? ` · ${formatTaka(Number(f.pending_adjustments))} already waiting` : ""}</span></span>
                    <span className="shrink-0 text-right text-xs text-vault-muted">owes <b className="block text-sm font-semibold tabular-nums text-vault-ink">{formatTaka(remainingOf(f))}</b></span>
                  </button>
                </li>
              ))}
            </ul>
          )}
          {searched !== null && found.length === 0 && !picked && (
            <p role="status" className="mt-3 text-sm text-vault-muted">
              No invoice that can take a credit note matches &ldquo;{searched}&rdquo;. A disputed or held bill does not appear here — the whole bill is paused until a person decides — and a settled one cannot take a note.
            </p>
          )}
          {picked && (
            <form className="mt-4 grid gap-3 border-t border-hairline pt-4" onSubmit={(e) => { e.preventDefault(); if (!overBalance && !busy) void create(true); }}>
              <div className="rounded-lg bg-[#f7f9f8] px-3 py-2.5 text-sm">
                <p className="flex items-start justify-between gap-2"><strong className="font-semibold [overflow-wrap:anywhere]">{picked.shop_name} · {picked.number}</strong>
                  <button type="button" className="-my-2 min-h-11 shrink-0 px-1 font-semibold text-vault-gold hover:text-vault-goldsoft" onClick={() => setPicked(null)}>Change</button></p>
                <p>Still owed <strong className="font-semibold tabular-nums">{formatTaka(remainingOf(picked))}</strong></p>
                <p className="text-xs text-vault-muted">Bill {formatTaka(Number(picked.amount))} · verified paid {formatTaka(Number(picked.allocated_total))} · credits {formatTaka(Number(picked.credited_total))}{Number(picked.pending_adjustments) > 0 ? ` · ${formatTaka(Number(picked.pending_adjustments))} in notes already waiting` : ""}</p>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <label className={field}>Type
                  <select className={inputCls + " mt-1"} value={form.category} onChange={(e) => setForm({ ...form, category: e.target.value })}>
                    {Object.entries(CATEGORY_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
                  </select>
                </label>
                <label className={field}>Amount (৳)
                  <input className={inputCls + " mt-1"} inputMode="numeric" value={form.amount} onChange={(e) => setForm({ ...form, amount: takaDigits(e.target.value) })} required />
                </label>
              </div>
              {overBalance && (
                <p role="alert" className="text-sm text-[#b3261e]">
                  A credit note cannot exceed the balance. Enter {formatTaka(remainingOf(picked))} or less.
                </p>
              )}
              <label className={field}>What (product / items)
                <input className={inputCls + " mt-1"} value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} placeholder="12 cartons detergent 500g" required />
              </label>
              <label className={field}>Reason
                <input className={inputCls + " mt-1"} value={form.reason} onChange={(e) => setForm({ ...form, reason: e.target.value })} placeholder="Returned unsold stock on delivery day" required />
              </label>
              <div className="grid grid-cols-2 items-end gap-3">
                <label className={field}>Quantity (optional)
                  <input className={inputCls + " mt-1"} inputMode="decimal" value={form.quantity} onChange={(e) => setForm({ ...form, quantity: e.target.value })} />
                </label>
                <label className={field}>Slip or photo ref (optional)
                  <input className={inputCls + " mt-1"} value={form.supportingRef} onChange={(e) => setForm({ ...form, supportingRef: e.target.value })} />
                </label>
              </div>
              <div className="flex flex-wrap gap-2">
                <button type="submit" className={goldBtn + " min-h-11 flex-1"} disabled={busy || overBalance}>{busy ? "Saving…" : "Submit for approval"}</button>
                <button type="button" className={ghostBtn + " min-h-11"} disabled={busy || overBalance} onClick={() => create(false)}>Save as draft</button>
              </div>
            </form>
          )}
          {answer("form", "mt-3")}
        </SideSheet>
      )}

    </div>
  );
}
