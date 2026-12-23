"use client";
import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { whatsappUrl } from "../lib/phones.ts";
import { disputeWhatsAppText } from "./CallPanel";
import { inputCls, goldBtn, ghostBtn, displayUsername } from "@/lib/ui";
import { csrfHeaders } from "@/lib/csrf-client";
import { formatTaka, parseTakaInput, takaDigits } from "@/lib/format";
import { decisionTextWithoutOutcome, statusLabel } from "@/lib/dispute-labels";
import { Avatar, Chip } from "./dashboard/kit";

// v0.24.0 — one dispute as a case: what is disputed and how much, who
// reviews it, the evidence from both sides, every step so far, earlier
// decisions on the same bill, and the decision itself. A decision is made
// by the owner or an accountant (the assigned reviewer, or the owner,
// when one is assigned); it is permanent and never moves money — when the
// retailer is right, link the credit note that corrects the balance.
// v0.28.0 — a case is one compact row (who, what, how much, whose turn) that
// opens to the evidence and the decision. A case assigned to the signed-in
// reviewer starts open: it is their next job.
export interface DisputeCaseData {
  id: number; reference: string; invoiceId: number; shopId: number; shopName: string; number: string; category: string; reportedCash: number; categoryLabel: string; reason: string;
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
const SHORT_OUTCOME: Record<string, string> = { upheld: "Retailer was right", partly_upheld: "Partly right", not_upheld: "Balance stands", withdrawn: "Withdrawn" };
const who = (a: string) => a === "retailer" ? "Retailer" : a.startsWith("staff") ? "Staff" : a === "legacy" ? "Earlier record" : a;
const when = (t: string) => new Date(t).toLocaleString("en-GB", { timeZone: "Asia/Dhaka", dateStyle: "medium", timeStyle: "short" });

export default function DisputeResolveCard({ d, reviewers, canDecide, meId, isOwner }: {
  d: DisputeCaseData; reviewers: { id: number; username: string }[]; canDecide: boolean; meId: number; isOwner: boolean;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [deciding, setDeciding] = useState(false);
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
  const [expanded, setExpanded] = useState(d.status === "OPEN" && d.assignedTo === meId);
  const mayDecide = canDecide && open && (!assignedTo || assignedTo === meId || isOwner);
  const waHref = whatsappUrl(d.phone, disputeWhatsAppText(d.shopName, d.number));

  async function act(body: Record<string, unknown>, ok: string): Promise<boolean> {
    setBusy(true); setDeciding(body.action === "decide"); setMsg(null);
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
    finally { clearTimeout(timer); setBusy(false); setDeciding(false); }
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

  const bodyId = `dispute-${d.id}-body`;
  const reviewer = assignedTo === null ? null : assignedTo === meId ? "You" : displayUsername(reviewers.find((u) => u.id === assignedTo)?.username ?? d.assignedName ?? "a reviewer");
  const label = "block text-sm font-medium";
  return (
    <article className="text-sm" aria-label={`Dispute ${d.reference}`}>
      <div className={`grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-1.5 py-4 lg:grid-cols-[minmax(0,1.1fr)_minmax(0,1.7fr)_9.5rem_11rem_5.5rem] `}>
        <div className="flex min-w-0 items-center gap-3 lg:col-start-1 lg:row-start-1">
          <Avatar name={d.shopName} /><div className="min-w-0"><h3 className="text-[0.98rem] font-semibold"><a className="text-vault-ink hover:text-vault-goldsoft" href={`/dashboard/shops/${d.shopId}`}>{d.shopName}</a></h3>
          <p className="text-xs text-vault-muted"><span className="whitespace-nowrap">{d.reference}</span> · <span className="whitespace-nowrap">bill {d.number}</span></p></div>
        </div>
        <div className="col-span-2 row-start-2 min-w-0 lg:col-span-1 lg:col-start-2 lg:row-start-1">
          <p className="font-medium">{d.categoryLabel}</p>
          <p className={`text-vault-muted [overflow-wrap:anywhere] ${expanded ? "" : "line-clamp-2"}`}>“{d.reason}”</p>
        </div>
        <div className="text-right lg:col-start-3 lg:row-start-1">
          <p className="font-mono font-semibold tabular-nums">{d.disputedAmount ? formatTaka(d.disputedAmount) : "Whole bill"}</p>
          <p className="text-xs text-vault-muted">{formatTaka(d.remaining)} owed now</p>
        </div>
        <div className="row-start-3 lg:col-start-4 lg:row-start-1 lg:pl-4">
          {open ? <Chip tone={reviewer ? "info" : "warn"}>{reviewer ? `Reviewer: ${reviewer}` : "No reviewer yet"}</Chip>
            : <Chip tone="muted">{decidedLocally && !d.decision ? "Decided just now" : d.decision ? SHORT_OUTCOME[d.decision.outcome ?? ""] ?? "Decided" : "Decided"}</Chip>}
        </div>
        <button type="button" aria-expanded={expanded} aria-controls={bodyId} onClick={() => setExpanded(!expanded)} aria-label={`${expanded ? "Close" : open ? "Review" : "View"} ${d.reference}`}
          className={`${ghostBtn} row-start-3 min-h-11 justify-self-end px-3 lg:col-start-5 lg:row-start-1`}>{expanded ? "Close" : open ? "Review" : "View"}</button>
      </div>
      {msg && <p role={msg.ok ? "status" : "alert"} className={`px-4 pb-3 font-medium ${msg.ok ? "text-accent" : "text-[#b3261e]"}`}>{msg.text}</p>}

      {expanded && <div id={bodyId} className="grid gap-x-10 gap-y-5 rounded-2xl bg-[#f3f7f5] px-5 py-5 mb-4 lg:grid-cols-2">
        <div className="min-w-0 space-y-4">
          <div>
            {open && <p className="font-medium text-[#8e2318]">Open — whole bill paused until decided; no payment requests on any part of it</p>}
            <p className="text-vault-muted">{d.disputedAmount ? `${formatTaka(d.disputedAmount)} disputed when opened · ${formatTaka(d.remaining)} still owed now` : `Whole bill disputed · ${formatTaka(d.remaining)} still owed now`}</p>
            {open && d.reportedCash > 0 && <p className="font-medium text-[#5c4200]">{formatTaka(d.reportedCash)} cash was reported on this bill and is not checked yet. Compare it with what the retailer says.</p>}
            <p className="text-vault-muted">Opened by {who(d.openedBy).toLowerCase()}, {when(d.createdAt)}{d.reopensReference ? ` · reopens ${d.reopensReference}` : ""}</p>
          </div>

          {d.decision && <div className="border-l-2 border-vault-gold pl-3">
            <p className="font-semibold">Decision · {OUTCOME_LABELS[d.decision!.outcome ?? ""] ?? "Resolved (recorded before outcomes existed)"}</p>
            <p>{decisionTextWithoutOutcome(d.decision.decision)}</p>
            {/* decision.remaining/resulting_status are the snapshot taken
                AT the decision, not today's figures — label them so, and
                show the current remaining (d.remaining) beside them. */}
            <p className="mt-1 text-xs text-vault-muted">by {displayUsername(d.decision.actor)}, {when(d.decision.decided_at)} · at decision: bill {statusLabel(d.decision.resulting_status)} · remaining then {formatTaka(d.decision.remaining)} · remaining now {formatTaka(d.remaining)}{d.decision.adjustment_id ? <> · <a className="font-semibold text-vault-gold" href="/dashboard/adjustments">credit note #{d.decision.adjustment_id}</a></> : ""}</p>
          </div>}

          {open && <div className="flex flex-wrap items-end gap-2">
            {canDecide ? <label className={label}>Reviewer<select aria-label="Assign reviewer" className={inputCls + " mt-1 sm:min-w-56"} disabled={busy} value={assignedTo ?? ""}
              onChange={(e) => {
                const next = e.target.value ? Number(e.target.value) : null;
                const before = assignedTo;
                setAssignedTo(next);
                void act({ action: "assign", userId: next }, "Reviewer updated.").then((saved) => { if (!saved) setAssignedTo(before); });
              }}>
              <option value="">Unassigned</option>{reviewers.map((u) => <option key={u.id} value={u.id}>{displayUsername(u.username)}</option>)}
            </select></label> : null}
            {waHref && <a href={waHref} target="_blank" rel="noreferrer" className={`${ghostBtn} inline-flex min-h-11 items-center`}>Talk to them on WhatsApp</a>}
          </div>}

          <div>
            <h4 className="font-semibold">Evidence · {d.evidence.length}</h4>
            {d.evidence.length > 0 ? <ul className="mt-1 divide-y divide-hairline">{d.evidence.map((e) => (
              <li key={e.id} className="py-1.5">{e.note || "Photo"}
                {e.has_image && <> · <a className="font-semibold text-vault-gold" href={`/api/disputes/evidence/${e.id}`} target="_blank" rel="noreferrer">view photo</a></>}
                <span className="block text-xs text-vault-muted">{who(e.added_by)} · {when(e.created_at)}</span></li>))}</ul>
              : <p className="text-vault-muted">None yet.</p>}
            {open && <details className="group mt-1">
              <summary className="inline-flex min-h-11 cursor-pointer list-none items-center gap-1 font-semibold text-vault-gold hover:text-vault-goldsoft [&::-webkit-details-marker]:hidden">Add a note or photo<span aria-hidden="true" className="text-xs transition-transform group-open:rotate-90">›</span></summary>
              <form className="grid gap-3 pb-1" onSubmit={(e) => { e.preventDefault(); void upload(e.currentTarget); }}>
                <label className={label}>Note (delivery note, call summary)<textarea name="note" rows={2} maxLength={500} className={inputCls + " mt-1"} /></label>
                <label className={label}>Photo (PNG or JPEG, up to 2 MB)<input className={inputCls + " mt-1"} type="file" name="photo" accept="image/png,image/jpeg" /></label>
                <button className={`${ghostBtn} justify-self-start`} disabled={busy}>Add evidence</button>
              </form>
            </details>}
          </div>

          {d.events.length > 0 && <details className="group">
            <summary className="inline-flex min-h-11 cursor-pointer list-none items-center gap-1 font-semibold text-vault-gold hover:text-vault-goldsoft [&::-webkit-details-marker]:hidden">History ({d.events.length})<span aria-hidden="true" className="text-xs transition-transform group-open:rotate-90">›</span></summary>
            <ol className="space-y-1.5 border-l border-hairline pl-3">{d.events.map((e, k) => (
              <li key={k}><span className="font-medium first-letter:uppercase">{e.event.replaceAll("_", " ")}</span> · {who(e.actor)} · {when(e.created_at)}{e.detail && <span className="block text-vault-muted">{e.detail}</span>}</li>))}</ol>
          </details>}
        </div>

        {mayDecide && <form className="grid min-w-0 max-w-xl content-start gap-3 border-t border-hairline pt-4 lg:border-l lg:border-t-0 lg:pl-10 lg:pt-0" onSubmit={(e) => { e.preventDefault();
          void act({ action: "decide", outcome, reason, adjustmentId: adj ? Number(adj) : null, correctionAmount: correction ? parseTakaInput(correction) : null }, "Decision recorded."); }}>
          <fieldset><legend className="font-semibold">Decision</legend>
            {OUTCOMES.map(([k, v]) => <label key={k} className="flex min-h-11 items-center gap-2 lg:min-h-9"><input className="h-4 w-4 accent-vault-gold" type="radio" name={`o-${d.id}`} checked={outcome === k} onChange={() => setOutcome(k)} />{v}</label>)}
          </fieldset>
          {/* A credit note writes money off. Missing cash was received, so it is recorded, not written off. */}
          {(outcome === "upheld" || outcome === "partly_upheld") && ["MISSING_PAYMENT", "PAYMENT_ALLOCATION"].includes(d.category) && <p role="note" className="rounded-lg border border-[#ecd894] bg-[#fdf6e2] px-3 py-2 leading-relaxed text-[#5c4200]"><b>Was the money really received?</b> Leave the correction amount empty. After this decision, go to <a className="font-semibold" href="/dashboard/settlement">Payments</a>. {d.reportedCash ? <>If the reported {formatTaka(d.reportedCash)} is right, the owner confirms it. If it is wrong, <b>reject it first</b>, then record the right amount. Never count both.</> : "Record the right amount there. The owner confirms it."}</p>}
          {(outcome === "upheld" || outcome === "partly_upheld") && <>
            <label className={label}>{outcome === "partly_upheld" ? "Correction amount — how much of the bill is wrong (৳)" : "Correction amount (৳, optional)"}
              <input className={inputCls + " mt-1 max-w-xs"} inputMode="numeric" value={correction}
                onChange={(e) => setCorrection(takaDigits(e.target.value))}
                placeholder={d.disputedAmount ? `Up to ${formatTaka(d.disputedAmount)} in dispute` : `Up to ${formatTaka(d.remaining)} remaining`} />
              <span className="mt-1 block text-xs font-normal text-vault-muted">This creates a credit note for this amount, pending approval in Credit notes. The balance changes only once that note is approved.</span>
            </label>
            {d.adjustments.length > 0 && <label className={label}>Credit note that corrects the balance<select className={inputCls + " mt-1"} value={adj} onChange={(e) => setAdj(e.target.value)}>
              <option value="">Create one from the correction amount</option>{d.adjustments.map((a) => <option key={a.id} value={a.id}>{a.reference} · {formatTaka(a.amount)} · {statusLabel(a.status)}</option>)}</select></label>}
          </>}
          <label className={label}>Reason — the retailer will see this (8–500 characters)<textarea rows={3} className={inputCls + " mt-1"} value={reason} onChange={(e) => setReason(e.target.value)} minLength={8} maxLength={500} required /></label>
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
            <button className={goldBtn} disabled={busy || !outcome || reason.trim().length < 8}>{deciding ? "Saving…" : "Record decision"}</button>
            <p className="min-w-0 flex-1 basis-48 text-xs text-vault-muted">Permanent, and never moves money by itself. A later dispute opens a new case; this one stays on record.</p>
          </div>
        </form>}
        {open && !mayDecide && <p className="text-vault-muted">{canDecide ? "Assigned to another reviewer." : "The owner or an accountant decides disputes."}{!canDecide && ` Reviewer: ${d.assignedName ? displayUsername(d.assignedName) : "none yet"}.`}</p>}
      </div>}
    </article>
  );
}
