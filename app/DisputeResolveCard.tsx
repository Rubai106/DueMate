"use client";
import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { whatsappUrl } from "../lib/phones.ts";
import { disputeWhatsAppText } from "./CallPanel";
import { inputCls, goldBtn, ghostBtn, displayUsername } from "@/lib/ui";
import { csrfHeaders } from "@/lib/csrf-client";
import { formatTaka, parseTakaInput } from "@/lib/format";
import { decisionTextWithoutOutcome, statusLabel } from "@/lib/dispute-labels";

// v0.24.0 — one dispute as a case: what is disputed and how much, who
// reviews it, the evidence from both sides, every step so far, earlier
// decisions on the same bill, and the decision itself. A decision is made
// by the owner or an accountant (the assigned reviewer, or the owner,
// when one is assigned); it is permanent and never moves money — when the
// retailer is right, link the credit note that corrects the balance.
export interface DisputeCaseData {
  id: number; reference: string; invoiceId: number; shopId: number; shopName: string; number: string; categoryLabel: string; reason: string;
  status: string; disputedAmount: number | null; remaining: number; assignedTo: number | null; assignedName: string | null; openedBy: string;
  reopensReference: string | null; createdAt: string; phone: string | null;
  events: { actor: string; event: string; detail: string; created_at: string }[];
  evidence: { id: number; added_by: string; note: string; has_image: boolean; created_at: string }[];
  decision: { outcome: string | null; decision: string; resulting_status: string; remaining: number; actor: string; decided_at: string; adjustment_id: number | null } | null;
  adjustments: { id: number; reference: string; amount: number; status: string }[];
}
const OUTCOMES: [string, string][] = [
  ["upheld", "Retailer is right — correct the balance"], ["partly_upheld", "Partly right — correct part of it"],
  ["not_upheld", "Balance stands — explain why"],
];
// Historical label only: staff cannot record a retailer withdrawal.
const OUTCOME_LABELS: Record<string,string> = Object.fromEntries([...OUTCOMES, ["withdrawn", "Retailer withdrew the dispute"]]);
const who = (a: string) => a === "retailer" ? "Retailer" : a.startsWith("staff") ? "Staff" : a === "legacy" ? "Earlier record" : a;
const when = (t: string) => new Date(t).toLocaleString("en-GB", { timeZone: "Asia/Dhaka", dateStyle: "medium", timeStyle: "short" });

export default function DisputeResolveCard({ d, reviewers, canDecide, meId, isOwner }: {
  d: DisputeCaseData; reviewers: { id: number; username: string }[]; canDecide: boolean; meId: number; isOwner: boolean;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [outcome, setOutcome] = useState("");
  const [reason, setReason] = useState("");
  const [adj, setAdj] = useState("");
  const [correction, setCorrection] = useState("");
  const [decidedLocally, setDecidedLocally] = useState(false);
  const open = d.status === "OPEN" && !decidedLocally;
  // v0.27.2 (P1): the reviewer select is local state, applied the
  // moment the server accepts (and reverted with the real reason if
  // it refuses). It used to be controlled straight from server
  // props, so it snapped back to "Unassigned" until a refresh
  // landed — in the live E2E it never appeared to stick at all.
  const [assignedTo, setAssignedTo] = useState<number | null>(d.assignedTo);
  useEffect(() => { setAssignedTo(d.assignedTo); }, [d.assignedTo]);
  const mayDecide = canDecide && open && (!assignedTo || assignedTo === meId || isOwner);
  const waHref = whatsappUrl(d.phone, disputeWhatsAppText(d.shopName, d.number));

  async function act(body: Record<string, unknown>, ok: string): Promise<boolean> {
    setBusy(true); setMsg(null);
    // v0.27.2 (P1): a save must never hang on "Saving…" or fail as a
    // bare "Not saved." — time out at 20s and always show the real
    // reason (the server's error, or the HTTP status when the answer
    // was not JSON at all, e.g. a platform 502 page).
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 20000);
    try {
      const r = await fetch(`/api/disputes/${d.id}`, { method: "POST", headers: { ...csrfHeaders(), "Content-Type": "application/json" }, body: JSON.stringify(body), signal: controller.signal });
      const text = await r.text().catch(() => "");
      let b: Record<string, unknown> = {};
      try { b = JSON.parse(text) as Record<string, unknown>; } catch { /* non-JSON answer: status below is the reason */ }
      if (!r.ok) {
        const reason = typeof b.error === "string" && b.error ? b.error
          : `the server answered ${r.status}${text.trim() ? ` (${text.trim().slice(0, 120)})` : ""} — nothing was saved, try again`;
        setMsg({ ok: false, text: `Not saved: ${reason}` });
        return false;
      }
      if (body.action === "decide") setDecidedLocally(true);
      setMsg({ ok: true, text: `${d.shopName} · ${d.number} — ${typeof b.message === "string" && b.message ? b.message : ok}` }); router.refresh();
      return true;
    } catch (e) {
      const timedOut = e instanceof Error && e.name === "AbortError";
      setMsg({ ok: false, text: timedOut
        ? "Not saved yet: the server took too long to answer (20 seconds). Refresh to check whether it recorded before trying again — a decision is never recorded twice."
        : "No answer from the server. Refresh to check before trying again." });
      return false;
    }
    finally { clearTimeout(timer); setBusy(false); }
  }
  async function upload(form: HTMLFormElement) {
    setBusy(true); setMsg(null);
    const fd = new FormData(form);
    const file = fd.get("photo");
    try {
      const r = file instanceof File && file.size > 0
        ? await fetch(`/api/disputes/${d.id}/evidence`, { method: "POST", headers: csrfHeaders(), body: fd })
        : await fetch(`/api/disputes/${d.id}`, { method: "POST", headers: { ...csrfHeaders(), "Content-Type": "application/json" }, body: JSON.stringify({ action: "evidence", note: fd.get("note") }) });
      const b = await r.json().catch(() => ({}));
      if (!r.ok) { setMsg({ ok: false, text: b.error ?? "Not added." }); return; }
      form.reset(); setMsg({ ok: true, text: `${d.shopName} · ${d.number} — Evidence added.` }); router.refresh();
    } catch { setMsg({ ok: false, text: "No answer from the server." }); }
    finally { setBusy(false); }
  }

  return (
    <article className={`rounded-xl border px-4 py-3 text-sm ${open ? "border-red-400/50 bg-red-400/5" : "border-hairline"}`} aria-label={`Dispute ${d.reference}`}>
      <header className="flex flex-wrap items-baseline justify-between gap-2">
        <p className="font-semibold">{d.reference} · <a className="text-vault-gold" href={`/dashboard/shops/${d.shopId}`}>{d.shopName}</a> · {d.number}</p>
        <p className={open ? "font-semibold text-[#b3261e]" : "text-vault-muted"}>{open ? "Open — whole bill paused until decided; no payment requests on any part of it" : decidedLocally && !d.decision ? "Decided just now" : `Decided ${d.decision ? when(d.decision.decided_at) : ""}`}</p>
      </header>
      <p className="mt-1">{d.categoryLabel} · {d.disputedAmount ? `${formatTaka(d.disputedAmount)} disputed when opened · ${formatTaka(d.remaining)} still owed now` : `whole bill disputed · ${formatTaka(d.remaining)} still owed now`}{open ? " · whole bill paused until decided" : ""}
        · opened by {who(d.openedBy)} {when(d.createdAt)}{d.reopensReference ? ` · reopens ${d.reopensReference}` : ""}</p>
      <p className="mt-1 break-words">“{d.reason}”</p>

      {d.decision && <div className="mt-2 rounded-lg border border-hairline p-2">
        <p className="font-semibold">Decision · {OUTCOME_LABELS[d.decision!.outcome ?? ""] ?? "Resolved (recorded before outcomes existed)"}</p>
        <p>{decisionTextWithoutOutcome(d.decision.decision)}</p>
        {/* decision.remaining/resulting_status are the snapshot taken
            AT the decision, not today's figures — label them so, and
            show the current remaining (d.remaining) beside them. */}
        <p className="text-xs text-vault-muted">by {displayUsername(d.decision.actor)} · at decision: bill {statusLabel(d.decision.resulting_status)} · remaining then {formatTaka(d.decision.remaining)} · remaining now {formatTaka(d.remaining)}{d.decision.adjustment_id ? <> · <a className="text-vault-gold" href="/dashboard/adjustments">credit note #{d.decision.adjustment_id}</a></> : ""}</p>
      </div>}

      {open && <div className="mt-2 flex flex-wrap items-center gap-2">
        <span className="text-vault-muted">Reviewer:</span>
        {canDecide ? <select aria-label="Assign reviewer" className={inputCls + " w-auto"} disabled={busy} value={assignedTo ?? ""}
          onChange={(e) => {
            const next = e.target.value ? Number(e.target.value) : null;
            const before = assignedTo;
            setAssignedTo(next);
            void act({ action: "assign", userId: next }, "Reviewer updated.").then((saved) => { if (!saved) setAssignedTo(before); });
          }}>
          <option value="">Unassigned</option>{reviewers.map((u) => <option key={u.id} value={u.id}>{displayUsername(u.username)}</option>)}
        </select> : <span>{d.assignedName ? displayUsername(d.assignedName) : "unassigned"}</span>}
        {waHref && <a href={waHref} target="_blank" rel="noreferrer" className={ghostBtn}>Talk to them on WhatsApp</a>}
      </div>}

      <details className="mt-2">
        <summary className="cursor-pointer py-2 font-semibold text-vault-gold">Evidence ({d.evidence.length}) and history ({d.events.length})</summary>
        {d.evidence.length > 0 && <ul className="mt-1 space-y-1">{d.evidence.map((e) => (
          <li key={e.id}>{who(e.added_by)} · {when(e.created_at)} · {e.note || "photo"}
            {e.has_image && <> · <a className="text-vault-gold" href={`/api/disputes/evidence/${e.id}`} target="_blank" rel="noreferrer">view photo</a></>}</li>))}</ul>}
        {open && <form className="mt-2 grid gap-2" onSubmit={(e) => { e.preventDefault(); void upload(e.currentTarget); }}>
          <label>Add evidence (delivery note, call summary, photo){" "}<textarea name="note" maxLength={500} className={inputCls} /></label>
          <input className={inputCls} type="file" name="photo" accept="image/png,image/jpeg" aria-label="Photo, PNG or JPEG up to 2 MB" />
          <button className={ghostBtn} disabled={busy}>Add evidence</button>
        </form>}
        <ol className="mt-2 space-y-1 border-l border-hairline pl-3">{d.events.map((e, k) => (
          <li key={k}><span className="font-semibold">{e.event.replace("_", " ")}</span> · {who(e.actor)} · {when(e.created_at)}<br /><span className="text-vault-muted">{e.detail}</span></li>))}</ol>
      </details>

      {mayDecide && <form className="mt-3 grid gap-2 border-t border-hairline pt-3" onSubmit={(e) => { e.preventDefault();
        void act({ action: "decide", outcome, reason, adjustmentId: adj ? Number(adj) : null, correctionAmount: correction ? parseTakaInput(correction) : null }, "Decision recorded."); }}>
        <fieldset><legend className="font-semibold">Decision</legend>
          {OUTCOMES.map(([k, v]) => <label key={k} className="flex min-h-11 items-center gap-2"><input className="accent-vault-gold" type="radio" name={`o-${d.id}`} checked={outcome === k} onChange={() => setOutcome(k)} />{v}</label>)}
        </fieldset>
        <label>Reason — the retailer will see this (8–500 characters)<textarea className={inputCls} value={reason} onChange={(e) => setReason(e.target.value)} minLength={8} maxLength={500} required /></label>
        {(outcome === "upheld" || outcome === "partly_upheld") && <div className="grid gap-2">
          <label>{outcome === "partly_upheld" ? "Correction amount — how much of the bill is wrong (৳)" : "Correction amount (৳, optional)"}
            <input className={inputCls} inputMode="numeric" value={correction}
              onChange={(e) => setCorrection(e.target.value.replace(/[^0-9]/g, ""))}
              placeholder={d.disputedAmount ? `Up to ${formatTaka(d.disputedAmount)} in dispute` : `Up to ${formatTaka(d.remaining)} remaining`} />
            <span className="mt-1 block text-xs text-vault-muted">Recording the decision creates a credit note for this amount, pending approval in Credit notes. The balance itself only changes once that note is approved.</span>
          </label>
          {d.adjustments.length > 0 ? <label>Credit note that corrects the balance<select className={inputCls} value={adj} onChange={(e) => setAdj(e.target.value)}>
            <option value="">Create one from the correction amount</option>{d.adjustments.map((a) => <option key={a.id} value={a.id}>{a.reference} · {formatTaka(a.amount)} · {statusLabel(a.status)}</option>)}</select></label>
            : <p className="text-vault-muted">No credit note on this bill yet — entering a correction amount creates one, pending approval. A decision never changes the balance by itself.</p>}
        </div>}
        <button className={goldBtn} disabled={busy || !outcome || reason.trim().length < 8}>{busy ? "Saving…" : "Record decision"}</button>
        <p className="text-xs text-vault-muted">Decisions are permanent. If the retailer disagrees later, a new dispute reopens the matter and this decision stays on record.</p>
      </form>}
      {open && !mayDecide && <p className="mt-2 text-xs text-vault-muted">{canDecide ? "Assigned to another reviewer." : "The owner or an accountant decides disputes."}</p>}
      {msg && <p role={msg.ok ? "status" : "alert"} className="mt-2">{msg.text}</p>}
    </article>
  );
}
