"use client";
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { formatDateBD, dhakaDateOf } from "@/lib/dates";
// v0.16.0, P2 batch, audit J-P2-02: the input + button atoms
// live in the shared module now — this file used to carry its
// own copies.
import { inputCls, ghostBtn, displayUsername } from "@/lib/ui";
import { SectionLabel } from "./dashboard/kit";
import { csrfHeaders } from "@/lib/csrf-client";
import ConsentUnblockHint, { type ConsentBlockedState } from "./ConsentUnblock";
import HumanReviewCases from "./HumanReviewCases";


// Consent provenance (v0.11.16, review item 8): who granted calling
// permission, when, through what channel, for what scope, and whether
// it was withdrawn. The page builds this from getPermissionRecords()
// (lib/db.ts) — the route and the permission functions are untouched.
// A staff-recorded grant is labelled exactly that, never as verified
// retailer consent: only a retailer channel counts, decided by
// isRetailerVerifiedConsent() on the server side.
export interface ConsentProvenance {
  verdict: string;
  grantedBy: string;
  grantedAt: string | null;
  channel: string;
  scope: string;
  withdrawnAt: string | null;
  verifiedRetailerConsent: boolean;
}

export interface PolicyShop {
 shopId: number;
 shopName: string;
 permission: boolean;
 deliveryRule: { shiftPerLateDay: number; maxShiftDays: number };
 // An open dispute on this shop (v0.11.11, review item 22): the
 // toggle below never calls such a shop, whatever it says.
 hasOpenDispute?: boolean;
 // Consent provenance for this shop, or null when no permission
 // record exists at all (default-deny: calls blocked).
 provenance?: ConsentProvenance | null;
}
export interface OpenCase { invoiceId: number; label: string }
export interface Escalation { id: number; shopName: string; invoiceNumber: string; summary: string; assignee: string }

// v0.11.17 (final): plain-text actions are proper buttons — the gold
// button matches the vault gold buttons used across the dashboard.

export default function PolicyPanel({
 shops,
 openCases,
 escalations,
 staffNames,
}: {
 shops: PolicyShop[];
 openCases: OpenCase[];
 escalations: Escalation[];
 staffNames: string[];
}) {
 const router = useRouter();
 // SettlementBlocks pattern: refresh is async, so keep the consent
 // controls disabled until the refreshed totals/provenance land.
 const [refreshing, startRefresh] = useTransition();
 const refresh = () => startRefresh(() => router.refresh());
 const [perms, setPerms] = useState(new Map(shops.map((s) => [s.shopId, s.permission])));
 const [caseId, setCaseId] = useState(openCases[0]?.invoiceId ?? 0);
 const selCaseId = openCases.some((c) => c.invoiceId === caseId) ? caseId : (openCases[0]?.invoiceId ?? 0);
 const [summary, setSummary] = useState("");
 const [assignee, setAssignee] = useState("");
 const [msg, setMsg] = useState<string | null>(null);
 const [caseMsg, setCaseMsg] = useState<string | null>(null);

 async function toggle(shopId: number) {
 // Optimistic, WITH a rollback path (v0.11.16, review item 8): the
 // switch flips at once, but any server failure — a 401/403, any
 // other error status, or the server being unreachable — puts it
 // back where it was and says so. No stuck wrong state.
 const prev = perms.get(shopId) ?? false;
 const next = !prev;
 setPerms(new Map(perms).set(shopId, next));
 let res: Response | null = null;
 try {
 res = await fetch("/api/permissions", {
 method: "POST",
 headers: { ...csrfHeaders(), "Content-Type": "application/json" },
 body: JSON.stringify({ shopId, allowed: next }),
 });
 } catch {
 setPerms(new Map(perms).set(shopId, prev));
 setMsg("Couldn't reach the server — the switch is back where it was. Try again.");
 return;
 }
 if (!res.ok) {
 setPerms(new Map(perms).set(shopId, prev));
 if (res.status === 401) {
 setMsg("Sign in first — staff actions need a staff account.");
 } else if (res.status === 403) {
 const data = await res.json().catch(() => null);
 setMsg(data?.error ?? "Not allowed.");
 } else {
 const data = await res.json().catch(() => null);
 setMsg(data?.error ?? "The switch didn't save — it is back where it was.");
 }
 return;
 }
 refresh();
 }

 // v0.28.0: a small form in the row instead of two browser pop-ups; the
 // request is the same (channel + how the retailer agreed).
 const [attest, setAttest] = useState<{ shopId: number; channel: string; evidence: string } | null>(null);
 const [saving, setSaving] = useState(false);
 async function attestConsent(shopId: number) {
 if (!attest || saving) return;
 if (attest.evidence.trim().length < 8) { setMsg("Attested consent needs a short note on how the retailer agreed."); return; }
 setSaving(true);
 const res = await fetch("/api/permissions", { method: "POST", headers: { ...csrfHeaders(), "Content-Type": "application/json" },
 body: JSON.stringify({ shopId, allowed: true, attestedChannel: attest.channel, evidence: attest.evidence.trim() }) }).catch(() => null);
 setSaving(false);
 if (!res?.ok) { const d = await res?.json().catch(() => null); setMsg(d?.error ?? "Could not record attested consent."); return; }
 setPerms(new Map(perms).set(shopId, true)); setAttest(null); setMsg("Staff-attested consent recorded."); refresh();
 }

 async function escalate() {
 if (!selCaseId || !summary.trim() || saving) return;
 setSaving(true);
 const res = await fetch("/api/escalations", {
 method: "POST",
 headers: { ...csrfHeaders(), "Content-Type": "application/json" },
 body: JSON.stringify({ invoiceId: selCaseId, summary: summary.trim(), assignee: assignee || undefined }),
 }).catch(() => null);
 setSaving(false);
 const data = await res?.json().catch(() => null);
 if (!res || !data) { setCaseMsg("No answer from DueMate. Check the list of cases before trying again."); return; }
 setCaseMsg(res.ok ? `${data.message} ${data.notify?.message ?? ""}`.trim() : data.error);
 if (res.ok) {
 setSummary("");
 setAssignee("");
 }
 refresh();
 }

 const [rules, setRules] = useState(
 new Map(shops.map((s) => [s.shopId, { ...s.deliveryRule }]))
 );
 const [ruleMsg, setRuleMsg] = useState<string | null>(null);

 async function saveRule(shopId: number) {
 const rule = rules.get(shopId);
 if (!rule) return;
 const res = await fetch("/api/shops/rule", {
 method: "POST",
 headers: { ...csrfHeaders(), "Content-Type": "application/json" },
 body: JSON.stringify({ shopId, ...rule }),
 }).catch(() => null);
 const data = await res?.json().catch(() => null);
 setRuleMsg(res?.ok ? `Rule saved for ${shops.find((s) => s.shopId === shopId)?.shopName ?? "the shop"}.` : `Not saved. ${data?.error ?? "Check the connection and try again."}`);
 if (res?.ok) refresh();
 }

 const channelLabel = (channel: string) =>
 channel === "retailer-phone" ? "by phone" :
 channel === "retailer-in-person" ? "in person" :
 channel === "staff-toggle" ? "staff toggle" :
 channel === "seed-demo" ? "practice only" : channel;

 // Why calls are blocked for consent, from the provenance already on
 // the row — so the switch below is never mistaken for the unblock.
 // Granted (verified or staff-attested) and demo shops: no hint.
 const blockedState = (s: PolicyShop): ConsentBlockedState | null => {
 const p = s.provenance;
 if (!p) return "never-granted";
 if (p.verdict === "Verified retailer consent" ||
     p.verdict === "Staff-attested retailer consent" ||
     p.verdict.startsWith("Practice only")) return null;
 if (p.withdrawnAt)
   return p.channel === "contact-change" ? "never-granted" : p.channel.startsWith("retailer") ? "withdrawn" : "switched-off";
 if (p.verdict.startsWith("Incomplete")) return "incomplete";
 return "switched-off";
 };

 const provenanceLine = (p: ConsentProvenance): string => {
 const verdict = p.verdict;
 const when = p.grantedAt ? formatDateBD(dhakaDateOf(p.grantedAt)) : "date not recorded";
 const withdrawn = p.withdrawnAt ? ` · Withdrawn ${formatDateBD(dhakaDateOf(p.withdrawnAt))}` : "";
 return `${verdict} · ${when} · via ${channelLabel(p.channel)}${withdrawn}`;
 };

 // v0.28.0: three plain sections split by a line. The panel already sits in
 // a card on the Disputes page, so it draws no second one.
 const label = "block text-sm font-medium";
 return (
 <div className="divide-y divide-hairline text-left">
 <section className="pb-5">
 <SectionLabel>Contact permission</SectionLabel>
 {/* What the switch does (v0.11.11, review item 22): it only
     controls whether staff may call. An open dispute blocks calls
     anyway, and switching calls off never closes a dispute. */}
 <p className="mt-1 max-w-3xl text-xs text-vault-muted">
 Only whether staff may call. An open dispute blocks calls until a person resolves it, and turning calls off never closes a dispute.
 </p>
 {shops.length === 0 ? <p className="mt-3 text-sm text-vault-muted">No shop to show.</p> :
 <ul className="mt-2 divide-y divide-hairline">
 {shops.map((s) => {
 const on = perms.get(s.shopId) ?? false;
 const blocked = blockedState(s);
 return (
 <li key={s.shopId} className="py-3">
 <div className="flex items-start justify-between gap-3">
 <div className="min-w-0 text-sm">
 <p className="font-medium">{s.shopName}</p>
 {s.hasOpenDispute && <p className="text-xs text-[#8e2318]">Dispute open — never called</p>}
 <p className="text-xs text-vault-muted">{s.provenance ? provenanceLine(s.provenance) : "No permission record — calls blocked by default."}</p>
 {blocked && (
 <details className="mt-1 text-xs">
 <summary className="inline-flex min-h-9 cursor-pointer items-center font-semibold text-vault-gold">How to unblock calls ›</summary>
 <ConsentUnblockHint state={blocked} withdrawnAt={s.provenance?.withdrawnAt} className="max-w-2xl" />
 </details>
 )}
 {blocked && attest?.shopId !== s.shopId && <button type="button" onClick={() => { setAttest({ shopId: s.shopId, channel: "retailer-in-person", evidence: "" }); setMsg(null); }} disabled={refreshing} className={`${ghostBtn} mt-1 min-h-11`}>Record retailer agreed (attested)</button>}
 </div>
 <button
 type="button"
 aria-pressed={on}
 aria-label={`${s.shopName}: ${on ? "calls allowed" : "do not call"}. Press to change.`}
 onClick={() => toggle(s.shopId)}
 disabled={refreshing}
 className={`min-h-11 shrink-0 rounded-full border px-4 text-xs font-semibold transition-colors ${
 on ? "border-[#bcdcc4] bg-[#e3f1e6] text-[#1d5b2c]" : "border-[#f0c1ba] bg-[#fbe5e2] text-[#8e2318]"
 }`}
 >
 {on ? "Calls allowed" : "Do not call"}
 </button>
 </div>
 {attest?.shopId === s.shopId && (
 <form className="mt-3 grid max-w-xl gap-3 border-l-2 border-hairline pl-4" onSubmit={(e) => { e.preventDefault(); void attestConsent(s.shopId); }}>
 <label className={label}>Where did they agree?
 <select className={inputCls + " mt-1"} value={attest.channel} onChange={(e) => setAttest({ ...attest, channel: e.target.value })}>
 <option value="retailer-in-person">In person</option><option value="retailer-phone">On a call they started</option>
 </select></label>
 <label className={label}>How did they agree?
 <input className={inputCls + " mt-1"} required minLength={8} value={attest.evidence} onChange={(e) => setAttest({ ...attest, evidence: e.target.value })} />
 <span className="mt-1 block text-xs font-normal text-vault-muted">For example: agreed in person at the shop today.</span></label>
 <div className="flex flex-wrap gap-2">
 <button className={`${ghostBtn} min-h-11`} disabled={saving || refreshing}>{saving ? "Saving…" : "Save permission"}</button>
 <button type="button" className="min-h-11 px-3 text-sm font-semibold text-vault-muted hover:text-vault-ink" onClick={() => setAttest(null)}>Cancel</button>
 </div>
 </form>
 )}
 </li>
 );
 })}
 </ul>}
 {msg && <p role="status" className="mt-3 text-sm font-medium">{msg}</p>}
 </section>

 <section className="py-5">
 <SectionLabel>Delivery rules (Two-Way Promise)</SectionLabel>
 <p className="mt-1 max-w-3xl text-xs text-vault-muted">
 Each late delivery day moves the payment date, up to the maximum. Lateness comes from the confirmed delivery record — never typed in.
 </p>
 <ul className="mt-2 divide-y divide-hairline">
 {shops.map((s) => {
 const rule = rules.get(s.shopId) ?? s.deliveryRule;
 return (
 <li key={s.shopId} className="grid items-end gap-3 py-3 md:grid-cols-[minmax(0,1fr)_11rem_11rem_auto]">
 <p className="self-center text-sm font-medium">{s.shopName}</p>
 <label className="text-xs text-vault-muted">
 Days shifted per late day
 <select
 className={inputCls + " mt-1"}
 value={rule.shiftPerLateDay}
 onChange={(e) =>
 setRules(new Map(rules).set(s.shopId, { ...rule, shiftPerLateDay: Number(e.target.value) }))
 }
 >
 {[0, 1, 2, 3].map((n) => (
 <option key={n} value={n}>{n}</option>
 ))}
 </select>
 </label>
 <label className="text-xs text-vault-muted">
 Maximum shift (days)
 <select
 className={inputCls + " mt-1"}
 value={rule.maxShiftDays}
 onChange={(e) =>
 setRules(new Map(rules).set(s.shopId, { ...rule, maxShiftDays: Number(e.target.value) }))
 }
 >
 {[0, 1, 2, 3, 5, 7, 10, 14].map((n) => (
 <option key={n} value={n}>{n}</option>
 ))}
 </select>
 </label>
 <button type="button" disabled={refreshing} onClick={() => saveRule(s.shopId)} className={`${ghostBtn} min-h-11`}>
 <span className="sr-only">Save rule for{" "}{s.shopName}</span><span aria-hidden="true">Save rule</span>
 </button>
 </li>
 );
 })}
 </ul>
 {ruleMsg && <p role="status" className="mt-3 text-sm font-medium">{ruleMsg}</p>}
 </section>

 <section className="pt-5">
 <SectionLabel>Escalate to a person</SectionLabel>
 <div className="mt-3 grid items-end gap-3 md:grid-cols-2 xl:grid-cols-[minmax(0,1.2fr)_minmax(0,1.5fr)_minmax(0,1fr)_auto]">
 <label className={label}>Bill
 <select className={inputCls + " mt-1"} value={selCaseId} onChange={(e) => setCaseId(Number(e.target.value))}>
 {openCases.map((c) => (
 <option key={c.invoiceId} value={c.invoiceId}>{c.label}</option>
 ))}
 </select></label>
 <label className={label}>One line for the human
 <input className={inputCls + " mt-1"} value={summary} onChange={(e) => setSummary(e.target.value)} /></label>
 <label className={label}>
 Hand it to
 <select className={inputCls + " mt-1"} value={assignee} onChange={(e) => setAssignee(e.target.value)}>
 <option value="">Unassigned — anyone can pick it up</option>
 {staffNames.map((n) => (
 <option key={n} value={n}>{displayUsername(n)}</option>
 ))}
 </select>
 </label>
 <button type="button" onClick={escalate} disabled={saving || !summary.trim()} className={`${ghostBtn} min-h-11 shrink-0 whitespace-nowrap`}>
 Escalate
 </button>
 </div>
 {!summary.trim() && (
 <p className="mt-2 text-xs text-vault-muted">Type one line for the human first.</p>
 )}
 {caseMsg && <p role="status" className="mt-3 text-sm font-medium">{caseMsg}</p>}

 {escalations.length > 0 && (
 <div className="mt-5">
 <SectionLabel count={escalations.length}>With human review</SectionLabel>
 <HumanReviewCases cases={escalations} staffNames={staffNames} />
 </div>
 )}
 </section>
 </div>
 );
}
