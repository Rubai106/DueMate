"use client";
import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { csrfHeaders } from "@/lib/csrf-client";
import { formatTaka } from "@/lib/format";
import { formatDateBD } from "@/lib/dates";
import { goldBtn, ghostBtn, inputCls } from "@/lib/ui";
import { retailerError, retailerStrings } from "@/lib/retailer-i18n";
import { decisionTextWithoutOutcome } from "@/lib/dispute-labels";

// v0.24.0 — the retailer's side of the commitment lifecycle and disputes.
//  • Proposals the distributor's staff recorded after talking with them:
//    not agreed until the retailer confirms here (or reads them back in
//    person). Declining changes nothing else and is never penalised.
//  • What the distributor has committed to do (two-way commitments).
//  • Their disputes: reference, status, the decision and its reason, and
//    a way to add an explanation or photo while the dispute is open.
export interface RetailerProposal { id: number; invoice_number: string; amount: number; promised_date: string; proposed_by: string; retailer_said_yes: boolean }
export interface RetailerCommitment { id: number; kind: string; description: string; due_date: string; status: string; invoice_number: string | null }
export interface RetailerDispute { id: number; reference: string; invoice_number: string; status: string; category_label: string; disputed_amount: number | null;
  reason: string; created_at: string; decision: { outcome: string | null; decision: string; decided_at: string } | null; reopens_reference: string | null }

const KIND_BN: Record<string, string> = {
  corrected_invoice: "সংশোধিত চালান পাঠানো", credit_note: "ক্রেডিট নোট দেওয়া", replace_goods: "নষ্ট বা কম মাল বদলে দেওয়া",
  collect_returns: "ফেরত মাল নিয়ে যাওয়া", call_back: "আপনাকে ফোন করা", visit: "দোকানে আসা", statement: "হিসাবের বিবরণী পাঠানো", other: "অন্যান্য",
};
const KIND_EN: Record<string, string> = {
  corrected_invoice: "Send a corrected invoice", credit_note: "Issue a credit note", replace_goods: "Replace damaged or missing goods",
  collect_returns: "Collect returned goods", call_back: "Call you back", visit: "Visit your shop", statement: "Send an account statement", other: "Other",
};
const OUTCOME: Record<string, [string, string]> = {
  upheld: ["আপনার কথা ঠিক — হিসাব সংশোধন হবে", "You were right — the balance will be corrected"],
  partly_upheld: ["আংশিক ঠিক — হিসাবের একাংশ সংশোধন হবে", "Partly right — part of the balance will be corrected"],
  not_upheld: ["হিসাব ঠিক আছে বলে সিদ্ধান্ত হয়েছে", "The balance was found correct"],
  withdrawn: ["আপত্তি তুলে নেওয়া হয়েছে", "Dispute withdrawn"],
};

async function post(url: string, body: unknown) {
  const r = await fetch(url, { method: "POST", headers: { ...csrfHeaders(), "Content-Type": "application/json" }, body: JSON.stringify(body) });
  return { ok: r.ok, body: (await r.json().catch(() => ({}))) as Record<string, unknown> };
}

export default function RetailerAgreements({ bn, proposals, commitments, disputes }: {
  bn: boolean; proposals: RetailerProposal[]; commitments: RetailerCommitment[]; disputes: RetailerDispute[];
}) {
  const router = useRouter();
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  // v0.27.2 (P2): a success banner must not linger over the next
  // action elsewhere on the page ("Added to your dispute…" was
  // still up after the weekly-limit save). Success clears itself
  // after 10 seconds and either kind can be dismissed; errors stay
  // until dismissed or replaced, so they are not missed.
  useEffect(() => {
    if (!msg?.ok) return;
    const t = setTimeout(() => setMsg(null), 10000);
    return () => clearTimeout(t);
  }, [msg]);
  const [busy, setBusy] = useState(false);
  // Decided proposals leave the list the moment the server answers —
  // the stale card must not stay clickable while a refresh lands.
  const [decided, setDecided] = useState<ReadonlySet<number>>(new Set());
  const visibleProposals = proposals.filter((p) => !decided.has(p.id));
  const [notes, setNotes] = useState<Record<number, string>>({});
  const L = (b: string, e: string) => (bn ? b : e);
  async function decide(id: number, decision: "confirm" | "decline") {
    setBusy(true); setMsg(null);
    const r = await post("/api/retailer/proposals", { proposalId: id, decision });
    setBusy(false);
    if (!r.ok) { setMsg({ ok: false, text: retailerError(retailerStrings(bn ? "bn" : "en"), r.body.error, L("সংরক্ষণ হয়নি", "Not saved")) }); router.refresh(); return; }
    setDecided((prev) => new Set(prev).add(id));
    setMsg({ ok: true, text: decision === "confirm"
      ? L(`নিশ্চিত হয়েছে। রেফারেন্স ${r.body.reference}। এটি একটি প্রতিশ্রুতি — টাকা পরিশোধ নয়।`, `Confirmed. Reference ${r.body.reference}. This is a commitment, not a payment.`)
      : L("প্রস্তাবটি গ্রহণ করেননি। আর কিছু বদলায়নি।", "You declined the proposal. Nothing else changed.") });
    router.refresh();
  }
  async function addNote(id: number, form: HTMLFormElement) {
    setBusy(true); setMsg(null);
    const fd = new FormData(form);
    const file = fd.get("photo");
    const res = await fetch(`/api/retailer/disputes/${id}/evidence`, { method: "POST", headers: csrfHeaders(),
      body: file instanceof File && file.size > 0 ? fd : (() => { const f = new FormData(); f.set("note", String(fd.get("note") ?? "")); return f; })() });
    const body = await res.json().catch(() => ({}));
    setBusy(false);
    setMsg(res.ok ? { ok: true, text: L("আপনার তথ্য যোগ হয়েছে।", "Added to your dispute.") } : { ok: false, text: retailerError(retailerStrings(bn ? "bn" : "en"), body.error, L("যোগ হয়নি", "Not added")) });
    if (res.ok) { setNotes({ ...notes, [id]: "" }); form.reset(); router.refresh(); }
  }
  if (visibleProposals.length === 0 && commitments.length === 0 && disputes.length === 0 && !msg) return null;
  return (
    <div className="space-y-4">
      {msg && <p role={msg.ok ? "status" : "alert"} className={`flex items-center justify-between gap-3 rounded-xl border py-1 pl-4 pr-1 text-sm font-medium ${msg.ok ? "border-[#bcdcc4] bg-[#eef7f0] text-[#1d5b2c]" : "border-[#f0c1ba] bg-[#fdf1ef] text-[#7c1f15]"}`}>
        <span>{msg.text}</span>
        <button type="button" onClick={() => setMsg(null)} aria-label={L("বন্ধ করুন", "Dismiss")} className="min-h-11 min-w-11 shrink-0 rounded-lg font-semibold">✕</button>
      </p>}

      {visibleProposals.length > 0 && <section aria-labelledby="ret-proposals" className="rounded-xl border-2 border-vault-gold bg-vault-panel p-4 shadow-card">
        <h2 id="ret-proposals" className="text-lg font-bold">{L("আপনার উত্তরের অপেক্ষায়", "Waiting for your answer")}</h2>
        <p className="mt-1 text-sm text-vault-muted">{L("পরিবেশকের লোক আপনার সঙ্গে কথা বলে এটি লিখেছেন। আপনি নিশ্চিত না করা পর্যন্ত এটি কোনো প্রতিশ্রুতি নয়। না বললে কোনো সমস্যা নেই।",
          "Your distributor's staff wrote this down after talking with you. It is not a commitment until you confirm it. Saying no is fine.")}</p>
        <ul className="mt-3 divide-y divide-hairline border-t border-hairline">{visibleProposals.map((p) => (
          <li key={p.id} className="pt-3 [&:not(:last-child)]:pb-4">
            <p className="text-base font-semibold">{L(`চালান ${p.invoice_number}: ${formatDateBD(p.promised_date, "bn")} তারিখের মধ্যে ${formatTaka(p.amount)}`, `Invoice ${p.invoice_number}: ${formatTaka(p.amount)} by ${formatDateBD(p.promised_date)}`)}</p>
            <p className="mt-0.5 text-sm text-vault-muted">{p.retailer_said_yes ? L("আপনি কথায় রাজি হয়েছিলেন বলে লেখা হয়েছে — এখানে নিশ্চিত করুন।", "Recorded as agreed in conversation — confirm it here.")
              : p.proposed_by === "retailer" ? L("আপনার প্রস্তাব হিসেবে লেখা হয়েছে।", "Recorded as your proposal.") : L("পরিবেশকের প্রস্তাব।", "Your distributor's proposal.")}</p>
            <div className="mt-3 grid grid-cols-2 gap-2">
              <button disabled={busy} onClick={() => decide(p.id, "confirm")} type="button" className={goldBtn + " min-h-12 px-3"}>{L("হ্যাঁ, নিশ্চিত করছি", "Yes, I confirm")}</button>
              <button disabled={busy} onClick={() => decide(p.id, "decline")} type="button" className={ghostBtn + " min-h-12 px-3"}>{L("না, এটা ঠিক না", "No, this is not right")}</button>
            </div>
          </li>))}</ul>
      </section>}

      {commitments.length > 0 && <section aria-labelledby="ret-ours" className="rounded-xl border border-hairline bg-vault-panel p-4 shadow-card">
        <h2 id="ret-ours" className="text-lg font-bold">{L("পরিবেশক আপনাকে যা করবেন বলেছেন", "What your distributor will do")}</h2>
        <ul className="mt-2 divide-y divide-hairline text-sm">{commitments.map((c) => (
          <li key={c.id} className="py-2.5 last:pb-0">
            <span className="font-semibold">{bn ? KIND_BN[c.kind] ?? c.kind : KIND_EN[c.kind] ?? c.kind}</span>{c.invoice_number ? ` · ${c.invoice_number}` : ""} — {c.description}
            <span className="block text-vault-muted">{c.status === "open" ? L(`${formatDateBD(c.due_date, "bn")} তারিখের মধ্যে`, `by ${formatDateBD(c.due_date)}`) : c.status === "done" ? L("সম্পন্ন", "Done") : L("বাতিল", "Cancelled")}</span>
          </li>))}</ul>
      </section>}

      {disputes.length > 0 && <section aria-labelledby="ret-disputes" className="rounded-xl border border-hairline bg-vault-panel p-4 shadow-card">
        <h2 id="ret-disputes" className="text-lg font-bold">{L("আপনার আপত্তি", "Your disputes")}</h2>
        <ul className="mt-2 divide-y divide-hairline text-sm">{disputes.map((d) => (
          <li key={d.id} className="py-3 last:pb-0">
            <p className="font-semibold">{d.invoice_number} <span className="font-normal text-vault-muted">· {d.reference}</span></p>
            <p className={d.status === "OPEN" ? "font-medium text-[#8e2318]" : "font-medium text-accent"}>{d.status === "OPEN" ? L("যাচাই চলছে — এই চালানের টাকা চাওয়া বন্ধ", "Under review — no payment requests on this bill") : L("সিদ্ধান্ত হয়েছে", "Decided")}</p>
            <p className="text-vault-muted">{d.category_label}{d.disputed_amount ? ` · ${formatTaka(d.disputed_amount)}` : ""}{d.reopens_reference ? L(` · ${d.reopens_reference} আবার খোলা`, ` · reopens ${d.reopens_reference}`) : ""}</p>
            {d.decision && <p className="mt-1">{OUTCOME[d.decision.outcome ?? ""]?.[bn ? 0 : 1] ?? L("সিদ্ধান্ত", "Decision")}: {decisionTextWithoutOutcome(d.decision.decision)}</p>}
            {d.status === "OPEN" && <details className="group mt-1">
              <summary className="flex min-h-11 cursor-pointer list-none items-center gap-1 font-semibold text-vault-gold [&::-webkit-details-marker]:hidden">{L("আরও কিছু বলার বা ছবি দেওয়ার থাকলে", "Add an explanation or a photo")}<span aria-hidden="true" className="transition-transform group-open:rotate-90">›</span></summary>
              <form className="grid gap-3" onSubmit={(e) => { e.preventDefault(); void addNote(d.id, e.currentTarget); }}>
              <label className="font-medium">{L("আপনার কথা", "Your words")}
                <textarea name="note" rows={3} maxLength={500} value={notes[d.id] ?? ""} onChange={(e) => setNotes({ ...notes, [d.id]: e.target.value })}
                  className={inputCls + " mt-1"} /></label>
              <label className="font-medium">{L("ছবি (২ MB পর্যন্ত)", "Photo (up to 2 MB)")}<input type="file" name="photo" accept="image/png,image/jpeg" className={inputCls + " mt-1"} /></label>
              <button disabled={busy} className={ghostBtn + " min-h-12"}>{L("যোগ করুন", "Add")}</button>
            </form></details>}
          </li>))}</ul>
      </section>}
    </div>
  );
}
