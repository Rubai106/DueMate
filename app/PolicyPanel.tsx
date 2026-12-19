"use client";
import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { formatDateBD } from "@/lib/dates";
// v0.16.0, P2 batch, audit J-P2-02: the input + button atoms
// live in the shared module now — this file used to carry its
// own copies.
import { inputCls, goldBtn, ghostBtn } from "@/lib/ui";
import { csrfHeaders } from "@/lib/csrf-client";
import ConsentUnblockHint, { type ConsentBlockedState } from "./ConsentUnblock";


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
 const [perms, setPerms] = useState(new Map(shops.map((s) => [s.shopId, s.permission])));
 const [caseId, setCaseId] = useState(openCases[0]?.invoiceId ?? 0);
 const selCaseId = openCases.some((c) => c.invoiceId === caseId) ? caseId : (openCases[0]?.invoiceId ?? 0);
 const [summary, setSummary] = useState("");
 const [assignee, setAssignee] = useState("");
 const [msg, setMsg] = useState<string | null>(null);

 // Staff sign-in: the browser holds an HttpOnly session cookie after
 // login at /login. Staff actions call the same session-guarded routes
 // as everyone else, so a 401/403 from a route is the truth here too.
 const [me, setMe] = useState<{
 loggedIn: boolean;
 username?: string;
 role?: string;
 mustChangePassword?: boolean;
 } | null>(null);

 useEffect(() => {
 fetch("/api/auth/me")
 .then((r) => r.json())
 .then((d) => setMe(d))
 .catch(() => setMe({ loggedIn: false }));
 }, []);

 async function logout() {
 await fetch("/api/auth/logout", { headers: csrfHeaders(), method: "POST" }).catch(() => {});
 setMe({ loggedIn: false });
 }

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
 setMsg("Sign in first — staff actions need a staff account (see above).");
 } else if (res.status === 403) {
 const data = await res.json().catch(() => null);
 setMsg(data?.error ?? "Not allowed.");
 } else {
 const data = await res.json().catch(() => null);
 setMsg(data?.error ?? "The switch didn't save — it is back where it was.");
 }
 return;
 }
 router.refresh();
 }

 async function attestConsent(shopId: number) {
 const evidence = window.prompt("How did the retailer agree to calls? (e.g. agreed in person at the shop today)");
 if (!evidence || evidence.trim().length < 8) { setMsg("Attested consent needs a short note on how the retailer agreed."); return; }
 const inPerson = window.confirm("OK = agreed in person. Cancel = agreed on a call they started.");
 const res = await fetch("/api/permissions", { method: "POST", headers: { ...csrfHeaders(), "Content-Type": "application/json" },
 body: JSON.stringify({ shopId, allowed: true, attestedChannel: inPerson ? "retailer-in-person" : "retailer-phone", evidence: evidence.trim() }) }).catch(() => null);
 if (!res?.ok) { const d = await res?.json().catch(() => null); setMsg(d?.error ?? "Could not record attested consent."); return; }
 setPerms(new Map(perms).set(shopId, true)); setMsg("Staff-attested consent recorded."); router.refresh();
 }

 async function escalate() {
 if (!selCaseId || !summary.trim()) return;
 const res = await fetch("/api/escalations", {
 method: "POST",
 headers: { ...csrfHeaders(), "Content-Type": "application/json" },
 body: JSON.stringify({ invoiceId: selCaseId, summary: summary.trim(), assignee: assignee || undefined }),
 });
 const data = await res.json();
 setMsg(res.ok ? `${data.message} ${data.notify?.message ?? ""}`.trim() : data.error);
 if (res.ok) {
 setSummary("");
 setAssignee("");
 }
 router.refresh();
 }

 async function reassign(escalationId: number, nextAssignee: string) {
 const res = await fetch("/api/escalations/assign", {
 method: "POST",
 headers: { ...csrfHeaders(), "Content-Type": "application/json" },
 body: JSON.stringify({ escalationId, assignee: nextAssignee }),
 });
 const data = await res.json();
 setMsg(res.ok ? `${data.message} ${data.notify?.message ?? ""}`.trim() : data.error);
 router.refresh();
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
 });
 const data = await res.json();
 setRuleMsg(res.ok ? `✓ Rule saved.` : `✕ ${data.error ?? "Save failed"}`);
 router.refresh();
 }

 const channelLabel = (channel: string) =>
 channel === "retailer-phone" ? "by phone" :
 channel === "retailer-in-person" ? "in person" :
 channel === "staff-toggle" ? "staff toggle" :
 channel === "seed-demo" ? "demo seed" : channel;

 // Why calls are blocked for consent, from the provenance already on
 // the row — so the switch below is never mistaken for the unblock.
 // Granted (verified or staff-attested) and demo shops: no hint.
 const blockedState = (s: PolicyShop): ConsentBlockedState | null => {
 const p = s.provenance;
 if (!p) return "never-granted";
 if (p.verdict === "Verified retailer consent" ||
     p.verdict === "Staff-attested retailer consent" ||
     p.verdict.startsWith("Demo seed")) return null;
 if (p.withdrawnAt)
   return p.channel.startsWith("retailer") ? "withdrawn" : "switched-off";
 if (p.verdict.startsWith("Incomplete")) return "incomplete";
 return "switched-off";
 };

 const provenanceLine = (p: ConsentProvenance): string => {
 const verdict = p.verdict;
 const when = p.grantedAt ? formatDateBD(p.grantedAt.slice(0, 10)) : "date not recorded";
 const withdrawn = p.withdrawnAt ? ` · Withdrawn ${formatDateBD(p.withdrawnAt.slice(0, 10))}` : "";
 return `${verdict} · granted by ${p.grantedBy} · ${when} · via ${channelLabel(p.channel)} · scope ${p.scope}${withdrawn}`;
 };

 return (
 <div className="rounded-2xl border border-hairline bg-vault-panel p-5 text-left sm:p-6">
 <p className="font-mono text-[11px] uppercase tracking-[0.25em] text-vault-muted">Staff access</p>
 {me === null ? (
 <p className="mt-3 text-sm text-vault-muted">Checking who is signed in…</p>
 ) : me.loggedIn ? (
 <div className="mt-3 rounded-xl border border-emerald-400/40 bg-emerald-400/10 px-4 py-2.5 text-sm text-accent">
 <p>
 ✓ Signed in as{" "}<b>{me.username}</b> ({me.role}) — dispute resolution, permissions
 and escalations are available.
 </p>
 {me.mustChangePassword && (
 <div className="mt-3">
 <p className="text-sm text-[#7a5500]">
 Change your password to continue — staff actions stay locked until then.
 </p>
 <a href="/login" className={`${goldBtn} mt-2 inline-flex`}>
 Change password →
 </a>
 </div>
 )}
 <button onClick={logout} className={`${ghostBtn} mt-2`}>
 Sign out
 </button>
 </div>
 ) : (
 <div className="mt-3 rounded-xl border border-hairline bg-vault-navy3 px-4 py-2.5">
 <p className="text-sm text-vault-ink/70">
 Staff actions need a staff account.
 </p>
 <a href="/login" className={`${goldBtn} mt-2 inline-flex`}>
 Sign in →
 </a>
 </div>
 )}

 <p className="mt-6 font-mono text-[11px] uppercase tracking-[0.25em] text-vault-muted">Contact permission</p>
 {/* What the switch does (v0.11.11, review item 22): it only
     controls whether staff may call. An open dispute blocks calls
     anyway, and switching calls off never closes a dispute. */}
 <p className="mt-2 text-xs leading-relaxed text-vault-muted">
 This switch only controls whether staff may call the shop. An open
 dispute blocks calls anyway — the Gate stays silent about money until
 a person resolves it — and turning calls off never closes a dispute.
 </p>
 <div className="mt-3 space-y-2">
 {shops.map((s) => {
 const on = perms.get(s.shopId) ?? false;
 return (
 <div key={s.shopId} className="flex items-start justify-between gap-3">
 <span className="text-sm">
 {s.shopName}
 {s.hasOpenDispute && (
 <span className="block text-xs leading-relaxed text-[#b3261e]">Dispute open — never called</span>
 )}
 {s.provenance ? (
 <span className="mt-0.5 block text-xs leading-relaxed text-vault-muted">{provenanceLine(s.provenance)}</span>
 ) : (
 <span className="mt-0.5 block text-xs leading-relaxed text-vault-muted">No permission record — calls blocked by default.</span>
 )}
 <ConsentUnblockHint state={blockedState(s)} withdrawnAt={s.provenance?.withdrawnAt} className="mt-0.5" />
 {blockedState(s) && <button onClick={() => attestConsent(s.shopId)} className={`${ghostBtn} mt-1`}>Record retailer agreed (attested)</button>}
 </span>
 <button
 onClick={() => toggle(s.shopId)}
 className={`shrink-0 rounded-full px-3.5 py-1.5 text-xs font-bold transition-colors ${
 on ? "bg-emerald-400/20 text-accent" : "bg-red-400/20 text-[#b3261e]"
 }`}
 >
 {on ? "Calls allowed" : "Do not call"}
 </button>
 </div>
 );
 })}
 </div>

 <p className="mt-6 font-mono text-[11px] uppercase tracking-[0.25em] text-vault-muted">Delivery rules (Two-Way Promise)</p>
 <p className="mt-2 text-xs leading-relaxed text-vault-muted">
 Each late delivery day moves the payment date by the days below, up to the maximum.
 Lateness comes from the confirmed delivery record — never typed in.
 </p>
 <div className="mt-3 grid gap-3 lg:grid-cols-2">
 {shops.map((s) => {
 const rule = rules.get(s.shopId) ?? s.deliveryRule;
 return (
 <div key={s.shopId} className="rounded-xl border border-hairline p-3">
 <p className="text-sm font-semibold">{s.shopName}</p>
 <div className="mt-3 grid grid-cols-2 gap-2">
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
 <option key={n} value={n} className="text-black">{n}</option>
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
 <option key={n} value={n} className="text-black">{n}</option>
 ))}
 </select>
 </label>
 </div>
 <button onClick={() => saveRule(s.shopId)} className={`${ghostBtn} mt-3 w-full`}>
 Save rule for{" "}{s.shopName}
 </button>
 </div>
 );
 })}
 </div>
 {ruleMsg && <p className="mt-3 text-sm text-vault-ink/70">{ruleMsg}</p>}

 <p className="mt-6 font-mono text-[11px] uppercase tracking-[0.25em] text-vault-muted">Escalate to a person</p>
 <select className={inputCls + " mt-3"} value={selCaseId} onChange={(e) => setCaseId(Number(e.target.value))}>
 {openCases.map((c) => (
 <option key={c.invoiceId} value={c.invoiceId} className="text-black">{c.label}</option>
 ))}
 </select>
 <div className="mt-3 flex gap-2">
 <input className={inputCls} placeholder="One line for the human" value={summary} onChange={(e) => setSummary(e.target.value)} />
 <button onClick={escalate} disabled={!summary.trim()} className={`${ghostBtn} shrink-0 whitespace-nowrap`}>
 Escalate
 </button>
 </div>
 {!summary.trim() && (
 <p className="mt-2 text-xs leading-relaxed text-vault-muted">
 Type one line for the human first — the button stays grey until there is one.
 </p>
 )}
 <label className="mt-3 block text-xs text-vault-muted">
 Hand it to
 <select className={inputCls + " mt-1"} value={assignee} onChange={(e) => setAssignee(e.target.value)}>
 <option value="" className="text-black">Unassigned — anyone can pick it up</option>
 {staffNames.map((n) => (
 <option key={n} value={n} className="text-black">{n}</option>
 ))}
 </select>
 </label>
 {msg && <p className="mt-3 text-sm text-vault-ink/70">{msg}</p>}

 {escalations.length > 0 && (
 <>
 <p className="mt-6 font-mono text-[11px] uppercase tracking-[0.25em] text-vault-gold">With human review</p>
 <div className="mt-3 space-y-2">
 {escalations.map((e) => (
 <div key={e.id} className="rounded-xl border border-hairline px-4 py-2.5">
 <p className="text-sm leading-relaxed text-vault-ink/75">
 <b className="text-vault-ink">{e.shopName}</b> · {e.invoiceNumber} — {e.summary}
 </p>
 <p className="mt-1 text-xs text-vault-muted">
 {e.assignee ? (
 <>
 Assigned to <b className="text-vault-gold">{e.assignee}</b>
 {me?.username === e.assignee && (
 <span className="ml-2 rounded-full bg-vault-gold/20 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider text-vault-gold">
 Assigned to you
 </span>
 )}
 </>
 ) : (
 "Unassigned — visible to all staff"
 )}
 </p>
 <label className="mt-2 block text-xs text-vault-muted">
 Reassign
 <select
 className={inputCls + " mt-1"}
 value={e.assignee}
 onChange={(ev) => reassign(e.id, ev.target.value)}
 >
 <option value="" className="text-black">Unassigned</option>
 {staffNames.map((n) => (
 <option key={n} value={n} className="text-black">{n}</option>
 ))}
 </select>
 </label>
 </div>
 ))}
 </div>
 </>
 )}
 </div>
 );
}
