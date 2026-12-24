"use client";
import ResetLink from "./ResetLink";
import { formatCount } from "@/lib/format";
import { useState } from "react";
import { ghostBtn, goldBtn, inputCls } from "@/lib/ui";
import { csrfHeaders } from "@/lib/csrf-client";
import { dhakaTodayISO, formatDateBD } from "@/lib/dates";
import { FILL } from "../dashboard/charts";
import { Card, Chip, Facts, tableCls, tdCls, thCls, moneyCls, type Tone } from "../dashboard/kit";
import { FormMessage } from "../login/AuthShell";

export interface PlatformWorkspace {
  id: number;
  name: string;
  status: "trial" | "approved" | "suspended";
  ownerName: string;
  ownerMobile: string;
  ownerContactVerified?: boolean;
  createdAt: string;
  trialEndsAt: string | null;
  trialDaysLeft: number;
  approvedAt: string | null;
  suspendedAt: string | null;
  shops: number;
  invoices: number;
  users: number;
  plan?: { code: string; name: string; version: number; source: string; priceLabel: string } | null;
}

export interface PlatformPlan {
  id: number; code: string; version: number; name: string;
  max_shops: number | null; max_invoices: number | null;
  max_staff: number | null; max_ai_per_month: number | null;
  features: Record<string, boolean>;
  price_minor: number | null; currency: string; priceLabel: string;
}
export interface PlatformRateCard {
  id: number; provider: string; model: string; version: number;
  currency: string; source: string;
  input_per_million_minor: number | null;
  output_per_million_minor: number | null;
  audio_per_hour_minor: number | null;
}
export interface PlatformAiCost {
  totalEvents: number; pricedEvents: number; unpricedEvents: number;
  knownFreeEvents: number; complete: boolean;
  totalsByCurrency: { currency: string; costMinor: number }[];
  note: string;
}

// Platform workspace console (v0.21.0) — rendered only for the
// platform admin. Approve unlocks AI calling + bKash links and lifts
// trial limits; suspend blocks sign-in and signs the workspace out
// everywhere. Two taps for suspend, like disabling an account.
export default function WorkspaceConsole({
  initialWorkspaces,
  ownDistributorId,
  initialPlans = [],
  initialRateCards = [],
  initialAiCost = null,
}: {
  initialWorkspaces: PlatformWorkspace[];
  ownDistributorId: number;
  initialPlans?: PlatformPlan[];
  initialRateCards?: PlatformRateCard[];
  initialAiCost?: PlatformAiCost | null;
}) {
  const [workspaces, setWorkspaces] = useState<PlatformWorkspace[]>(initialWorkspaces);
  // v0.28.0: a result shows where the action was taken — in the workspace's own
  // row, or under the plan / rate-card form — not at the foot of the page.
  const [notice, setNotice] = useState<{ at: string; text: string } | null>(null);
  const setMsg = (text: string | null, at = "") => setNotice(text ? { at, text } : null);
  const message = (at: string) => (notice?.at === at ? <div className="mt-3"><FormMessage msg={notice.text} /></div> : null);
  const [find, setFind] = useState("");
  const [state, setState] = useState<"all" | PlatformWorkspace["status"]>("all");
  const [order, setOrder] = useState<"newest" | "trial" | "shops" | "name">("newest");
  const [saving, setSaving] = useState<"plan" | "rate" | null>(null);
  const [confirmingId, setConfirmingId] = useState<number | null>(null);
  const [busyId, setBusyId] = useState<number | null>(null);
  // v0.21.1: approval records HOW the owner was verified (no OTP exists);
  // releasing a squatted number records why. Both open an inline form.
  const [formFor, setFormFor] = useState<{ id: number; kind: "approve" | "release_mobile" | "owner_reset" } | null>(null);
  const [resetFor, setResetFor] = useState<{ id: number; path: string; who: string } | null>(null);
  const [method, setMethod] = useState<"phone_callback" | "in_person" | "trade_document">("phone_callback");
  const [note, setNote] = useState("");
  // Plan administration: catalogue, per-workspace assignment,
  // provider rate cards and AI cost completeness. Pricing may stay
  // unset; assigning a plan never charges anyone (no billing).
  const [plans, setPlans] = useState<PlatformPlan[]>(initialPlans);
  const [rateCards, setRateCards] = useState<PlatformRateCard[]>(initialRateCards);
  const [aiCost, setAiCost] = useState<PlatformAiCost | null>(initialAiCost);
  const [assignChoice, setAssignChoice] = useState<Record<number, string>>({});
  const [planForm, setPlanForm] = useState({
    code: "", name: "", priceTaka: "", maxShops: "", maxInvoices: "",
    maxStaff: "", maxAiPerMonth: "", ai: false, bkash: false, links: true,
  });
  const [rateForm, setRateForm] = useState({
    provider: "groq", model: "", currency: "USD", source: "",
    inputPerMillionMinor: "", outputPerMillionMinor: "", audioPerHourMinor: "",
  });

  async function refreshPlans() {
    const res = await fetch("/api/platform/plans").catch(() => null);
    if (res?.ok) {
      const data = await res.json().catch(() => null);
      if (data?.plans) setPlans(data.plans);
      if (data?.rateCards) setRateCards(data.rateCards);
      if (data?.aiCost) setAiCost(data.aiCost);
    }
  }

  // v0.28.0: the choice starts on the plan the workspace is on. It used to start
  // on the first plan in the list, so a trial row read "Approved".
  const chosenPlan = (ws: PlatformWorkspace) => assignChoice[ws.id]
    ?? String((plans.find((p) => p.code === ws.plan?.code && p.version === ws.plan?.version) ?? plans[0])?.id ?? "");

  async function assignPlan(ws: PlatformWorkspace) {
    const planId = Number(chosenPlan(ws));
    if (!planId) return;
    setBusyId(ws.id); setMsg(null);
    const res = await fetch(`/api/platform/workspaces/${ws.id}/plan`, {
      method: "POST",
      headers: { ...csrfHeaders(), "Content-Type": "application/json" },
      body: JSON.stringify({ planId }),
    }).catch(() => null);
    const data = res ? await res.json().catch(() => ({})) : {};
    setBusyId(null);
    if (!res?.ok) { setMsg(`✕ ${data.error ?? "Could not assign the plan"}`, `ws-${ws.id}`); return; }
    setMsg(`✓ ${ws.name} is now on ${data.plan?.name ?? "the selected plan"} (${data.plan?.priceLabel ?? "pricing not set"}). Entitlements only — no billing.`, `ws-${ws.id}`);
    await refresh();
  }

  async function createPlan(e: React.FormEvent) {
    e.preventDefault();
    if (saving) return;
    setSaving("plan");
    const num = (v: string) => (v.trim() === "" ? null : Number(v));
    const res = await fetch("/api/platform/plans", {
      method: "POST",
      headers: { ...csrfHeaders(), "Content-Type": "application/json" },
      body: JSON.stringify({
        code: planForm.code, name: planForm.name,
        priceMinor: planForm.priceTaka.trim() === "" ? null : Math.round(Number(planForm.priceTaka) * 100),
        maxShops: num(planForm.maxShops), maxInvoices: num(planForm.maxInvoices),
        maxStaff: num(planForm.maxStaff), maxAiPerMonth: num(planForm.maxAiPerMonth),
        features: { bookkeeping: true, retailer_links: planForm.links, ai_negotiation: planForm.ai, bkash_links: planForm.bkash },
      }),
    }).catch(() => null);
    setSaving(null);
    const data = res ? await res.json().catch(() => ({})) : {};
    if (!res?.ok) { setMsg(`✕ ${data.error ?? "Could not create the plan version"}`, "plan"); return; }
    setMsg(`✓ Plan ${data.plan?.name} v${data.plan?.version} created (${data.plan?.priceLabel}). Assign it to a workspace to apply it.`, "plan");
    await refreshPlans();
  }

  async function createRateCard(e: React.FormEvent) {
    e.preventDefault();
    if (saving) return;
    setSaving("rate");
    const num = (v: string) => (v.trim() === "" ? null : Number(v));
    const res = await fetch("/api/platform/rate-cards", {
      method: "POST",
      headers: { ...csrfHeaders(), "Content-Type": "application/json" },
      body: JSON.stringify({
        provider: rateForm.provider, model: rateForm.model, currency: rateForm.currency,
        source: rateForm.source,
        inputPerMillionMinor: num(rateForm.inputPerMillionMinor),
        outputPerMillionMinor: num(rateForm.outputPerMillionMinor),
        audioPerHourMinor: num(rateForm.audioPerHourMinor),
      }),
    }).catch(() => null);
    setSaving(null);
    const data = res ? await res.json().catch(() => ({})) : {};
    if (!res?.ok) { setMsg(`✕ ${data.error ?? "Could not save the rate card"}`, "rate"); return; }
    setMsg(`✓ Rate card saved for ${data.rateCard?.provider}/${data.rateCard?.model} v${data.rateCard?.version}. Usage from now on is priced from it.`, "rate");
    await refreshPlans();
  }

  async function refresh() {
    const res = await fetch("/api/platform/workspaces").catch(() => null);
    if (res?.ok) {
      const data = await res.json().catch(() => null);
      if (data?.workspaces) setWorkspaces(data.workspaces);
    }
  }

  // An owner who is locked out: support checks who they are, then sends a link.
  async function ownerReset(ws: PlatformWorkspace) {
    setBusyId(ws.id); setMsg(null);
    const res = await fetch(`/api/platform/workspaces/${ws.id}/owner-reset`, { method: "POST", headers: { ...csrfHeaders(), "Content-Type": "application/json" }, body: JSON.stringify({ note }) }).catch(() => null);
    const data = res ? await res.json().catch(() => ({})) : {};
    setBusyId(null);
    if (!res?.ok) { setMsg(`✕ ${data.error ?? "Could not make the link"}`, `ws-${ws.id}`); return; }
    setFormFor(null);
    setResetFor({ id: ws.id, path: data.path, who: ws.ownerName || ws.ownerMobile || ws.name });
  }

  async function act(ws: PlatformWorkspace, action: "approve" | "suspend" | "unsuspend" | "release_mobile") {
    if ((action === "approve" || action === "release_mobile") && formFor?.id !== ws.id) {
      setFormFor({ id: ws.id, kind: action });
      setNote("");
      setMsg(null);
      setConfirmingId(null);
      return;
    }
    if (action === "suspend" && confirmingId !== ws.id) {
      setConfirmingId(ws.id);
      setMsg(null);
      return;
    }
    setConfirmingId(null);
    setMsg(null);
    setBusyId(ws.id);
    const res = await fetch(`/api/platform/workspaces/${ws.id}`, {
      method: "POST",
      headers: { ...csrfHeaders(), "Content-Type": "application/json" },
      body: JSON.stringify(
        action === "approve"
          ? { action, verification: { method, note } }
          : action === "release_mobile"
            ? { action, reason: note }
            : { action }
      ),
    }).catch(() => null);
    const data = res ? await res.json().catch(() => ({})) : {};
    setBusyId(null);
    if (!res?.ok) {
      setMsg(`✕ ${data.error ?? "Could not update the workspace"}`, `ws-${ws.id}`);
      return;
    }
    setFormFor(null);
    setMsg(
      action === "approve"
        ? `✓ ${ws.name} approved — verification recorded, calling and bKash links unlocked, trial limits lifted.`
        : action === "suspend"
          ? `✓ ${ws.name} suspended — its users are signed out and cannot sign in.`
          : action === "release_mobile"
            ? `✓ Number released from ${ws.name} — the workspace is suspended and the number can register again.`
            : `✓ ${ws.name} is active again (${data.status}).`,
      `ws-${ws.id}`
    );
    await refresh();
  }

  const STATUS: Record<PlatformWorkspace["status"], Tone> = { approved: "ok", trial: "warn", suspended: "stop" };
  const statusText = (ws: PlatformWorkspace) => ws.status === "approved" ? "Approved" : ws.status === "suspended" ? "Suspended" : ws.trialDaysLeft > 0 ? `Trial · ${ws.trialDaysLeft} day${ws.trialDaysLeft === 1 ? "" : "s"} left` : "Trial ended";
  const plural = (n: number, w: string) => `${formatCount(n)} ${w}${n === 1 ? "" : "s"}`;
  const q = find.trim().toLowerCase();
  const count = (s: typeof state) => (s === "all" ? workspaces.length : workspaces.filter((w) => w.status === s).length);
  // Trials first, the one that ends soonest on top: that is the operator's work list.
  const trialEnd = (w: PlatformWorkspace) => (w.status === "trial" ? w.trialDaysLeft : Infinity);
  const sorted = [...workspaces].sort((a, b) =>
    (order === "name" ? a.name.localeCompare(b.name) : order === "shops" ? b.shops - a.shops : order === "trial" && trialEnd(a) !== trialEnd(b) ? trialEnd(a) - trialEnd(b) : 0)
    || b.createdAt.localeCompare(a.createdAt) || b.id - a.id);
  const shown = sorted.filter((ws) => (state === "all" || ws.status === state) && (!q || `${ws.name} ${ws.ownerName} ${ws.ownerMobile} ${ws.status}`.toLowerCase().includes(q)));
  // Use against the limits of the plan the workspace is on.
  const planOf = (ws: PlatformWorkspace) => plans.find((p) => p.code === ws.plan?.code && p.version === ws.plan?.version);
  const btn = `${ghostBtn} min-h-11`, gap = " mt-1.5 font-normal", lbl = "block text-sm font-medium";
  // The unpriced plan is named "Approved (pricing not set)": do not say it twice.
  const planName = (n: string) => n.replace(/ \(pricing not set\)$/, "");
  const limit = (n: number | null) => (n === null ? "No limit" : formatCount(n));
  const stack = "max-md:flex max-md:justify-between max-md:gap-4 max-md:border-0 max-md:px-0 max-md:py-1 max-md:text-right max-md:before:text-vault-muted max-md:before:content-[attr(data-l)]";

  return (
    <>
      <div role="group" aria-label="Show workspaces by status" className="grid grid-cols-2 gap-2 lg:grid-cols-4">
        {([["all", "All workspaces", ""], ["trial", "On trial", "waiting for approval"], ["approved", "Approved", ""], ["suspended", "Suspended", "cannot sign in"]] as const).map(([k, label, note]) => (
          <button key={k} type="button" aria-pressed={state === k} onClick={() => setState(k)}
            className={`min-h-[4.75rem] rounded-xl border px-4 py-3 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-vault-gold ${state === k ? "border-accent-deep bg-accent-deep text-white" : "border-hairline bg-surface hover:border-vault-gold"}`}>
            <span className={`block text-sm ${state === k ? "text-white/80" : "text-vault-muted"}`}>{label}</span>
            <span className="mt-0.5 flex flex-wrap items-baseline gap-x-2 text-[1.5rem] font-bold leading-tight tabular-nums">{formatCount(count(k))}{note && count(k) > 0 && <span className={`text-xs font-normal ${state === k ? "text-white/80" : "text-vault-muted"}`}>{note}</span>}</span>
          </button>
        ))}
      </div>
      <Card id="workspaces" title="Workspaces"
        actions={<div className="flex w-full flex-wrap gap-2 sm:w-auto sm:flex-nowrap"><select aria-label="Sort workspaces" value={order} onChange={(e) => setOrder(e.target.value as typeof order)} className={inputCls + " sm:w-44"}><option value="newest">Newest first</option><option value="trial">Trial ending first</option><option value="shops">Most shops first</option><option value="name">By name</option></select><input type="search" aria-label="Find a workspace by name, owner, number or status" placeholder="Find a workspace" value={find} onChange={(e) => setFind(e.target.value)} className={inputCls + " sm:w-64"} /></div>}
        footer="A trial workspace can keep its books. AI practice and bKash payment links unlock on approval.">
        <ul className="-my-3 divide-y divide-hairline">
          {shown.map((ws) => {
            const confirming = confirmingId === ws.id, own = ws.id === ownDistributorId, busy = busyId === ws.id;
            return (
              <li key={ws.id} className="py-4">
                <div className="grid items-center gap-x-6 gap-y-3 lg:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)_auto]">
                  <div className="min-w-0">
                    <h3 className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[0.95rem] font-semibold"><span className="[overflow-wrap:anywhere]">{ws.name}</span><Chip tone={STATUS[ws.status]}>{statusText(ws)}</Chip>{own && <span className="text-xs font-normal text-vault-muted">Your workspace</span>}</h3>
                    <p className="mt-1 text-[0.8rem] tabular-nums text-vault-muted">{plural(ws.shops, "shop")} · {plural(ws.invoices, "invoice")} · {plural(ws.users, "user")} · joined {formatDateBD(dhakaTodayISO(new Date(ws.createdAt)))}</p>
                    {(() => { const max = planOf(ws)?.max_shops; return max ? (
                      <div className="mt-2 flex max-w-xs items-center gap-2 text-[0.8rem] text-vault-muted">
                        <span aria-hidden="true" className="h-2 min-w-0 flex-1 overflow-hidden rounded-full bg-[#eef2ef]"><span className={`bar-x block h-full rounded-full ${FILL[ws.shops >= max ? "stop" : ws.shops >= max * 0.8 ? "warn" : "ok"]}`} style={{ width: `${Math.min(100, (ws.shops / max) * 100)}%` }} /></span>
                        <span className="whitespace-nowrap tabular-nums">{formatCount(ws.shops)} of {formatCount(max)} shops</span>
                      </div>) : null; })()}
                    {(ws.ownerName || ws.ownerMobile) && <p className="mt-0.5 text-[0.8rem] text-vault-muted">{[ws.ownerName, ws.ownerMobile].filter(Boolean).join(" · ")}{ws.ownerMobile ? (ws.ownerContactVerified ? " (verified)" : " (not verified)") : ""}</p>}
                  </div>
                  <div className="min-w-0">
                    {ws.plan && <p className="text-[0.8rem] text-vault-muted">On <b className="font-semibold text-vault-ink">{planName(ws.plan.name)} v{ws.plan.version}</b>{ws.plan.source === "status" ? " (by status)" : ""} · {ws.plan.priceLabel}</p>}
                    {plans.length > 0 && (
                      <div className="mt-1.5 flex items-center gap-2">
                        <select aria-label={`Plan for ${ws.name}`} value={chosenPlan(ws)} onChange={(e) => setAssignChoice({ ...assignChoice, [ws.id]: e.target.value })} className={inputCls}>
                          {plans.map((pl) => <option key={pl.id} value={pl.id}>{planName(pl.name)} v{pl.version} — {pl.priceLabel}</option>)}
                        </select>
                        <button type="button" onClick={() => assignPlan(ws)} disabled={busy} className={btn + " shrink-0"}>Assign plan</button>
                      </div>
                    )}
                  </div>
                  <div className="flex flex-wrap gap-2 lg:w-[13.5rem] lg:justify-end xl:w-[21.5rem]">
                    {ws.status === "trial" && formFor?.id !== ws.id && <button type="button" onClick={() => act(ws, "approve")} disabled={busy} className={btn}>Approve</button>}
                    {!own && !ws.approvedAt && !ws.ownerContactVerified && ws.ownerMobile && formFor?.id !== ws.id && <button type="button" onClick={() => act(ws, "release_mobile")} disabled={busy} className={btn}>Release number</button>}
                    {!own && ws.ownerMobile && formFor?.id !== ws.id && <button type="button" onClick={() => { setFormFor({ id: ws.id, kind: "owner_reset" }); setNote(""); setMsg(null); setResetFor(null); setConfirmingId(null); }} disabled={busy} className={btn}>Reset owner password</button>}
                    {ws.status === "suspended"
                      ? <button type="button" onClick={() => act(ws, "unsuspend")} disabled={busy} className={btn}>Unsuspend</button>
                      : !own && <button type="button" onClick={() => act(ws, "suspend")} disabled={busy} className={`${btn} ${confirming ? "border-[#b3261e] text-[#8e2318]" : ""}`}>{confirming ? "Confirm suspend" : "Suspend"}</button>}
                    {confirming && <button type="button" onClick={() => setConfirmingId(null)} className={btn}>Cancel</button>}
                  </div>
                </div>
                {confirming && <p role="status" className="mt-2 text-sm text-[#7a5500]">Suspending signs every user of {ws.name} out and blocks sign-in until you unsuspend. The records are kept.</p>}
                {formFor?.id === ws.id && (
                  <form className="mt-4 grid max-w-2xl gap-4 rounded-lg bg-paper p-4" onSubmit={(e) => { e.preventDefault(); if (busy) return; if (formFor.kind === "owner_reset") void ownerReset(ws); else void act(ws, formFor.kind); }}>
                    {formFor.kind === "approve" ? (
                      <>
                        <p className="text-sm">Record how you confirmed that {ws.ownerName || "the owner"} runs this business and holds {ws.ownerMobile || "this number"}. Signup never verified the number.</p>
                        <label className={lbl}>Verification method
                          <select value={method} onChange={(e) => setMethod(e.target.value as typeof method)} className={inputCls + gap}>
                            <option value="phone_callback">Called the number back and spoke to the owner</option>
                            <option value="in_person">Met the owner in person</option>
                            <option value="trade_document">Checked a trade licence or other document</option>
                          </select>
                        </label>
                      </>
                    ) : formFor.kind === "owner_reset" ? (
                      <p className="text-sm">Whoever opens this link controls {ws.name}. Call {ws.ownerMobile} back first and speak to {ws.ownerName || "the owner"}.</p>
                    ) : (
                      <p className="text-sm text-[#7a5500]">Releasing moves this workspace&apos;s sign-in name aside and suspends it, so the real holder of {ws.ownerMobile} can register. Nothing is deleted.</p>
                    )}
                    <label className={lbl}>{formFor.kind === "owner_reset" ? "How you checked it is the owner" : formFor.kind === "approve" ? "Note (what you checked)" : "Reason (who contested it, how you checked)"}
                      <input value={note} onChange={(e) => setNote(e.target.value)} minLength={5} maxLength={formFor.kind === "owner_reset" ? 300 : 500} required className={inputCls + gap} />
                    </label>
                    <div className="flex flex-wrap gap-2">
                      <button type="submit" disabled={busy || note.trim().length < 5} className={`${goldBtn} min-h-11`}>{busy ? "Saving…" : formFor.kind === "owner_reset" ? "Make the link" : formFor.kind === "approve" ? "Record and approve" : "Release number"}</button>
                      <button type="button" onClick={() => setFormFor(null)} className={btn}>Cancel</button>
                    </div>
                  </form>
                )}
                {resetFor?.id === ws.id && <div className="mt-4 max-w-2xl"><ResetLink path={resetFor.path} who={resetFor.who} /></div>}
                {message(`ws-${ws.id}`)}
              </li>
            );
          })}
        </ul>
        {shown.length === 0 && <p className="py-3 text-sm text-vault-muted">{!workspaces.length ? "No workspaces yet." : q ? `No workspace matches “${find}”.` : "None with this status."}{workspaces.length > 0 && <button type="button" onClick={() => { setFind(""); setState("all"); }} className="ml-2 min-h-11 font-semibold text-vault-gold">Show all</button>}</p>}
      </Card>

      <div className="grid items-start gap-5 xl:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)]">
        <Card id="plans" title="Plans" footer="There is no billing: assigning a plan never charges anyone. A plan cannot unlock AI or bKash links for an unapproved trial, and suspension overrides every plan.">
          {plans.length === 0 ? <p className="text-sm">No plans yet.</p> : (
            <table className={tableCls + " max-md:block"}>
              <thead className="max-md:hidden"><tr>
                <th scope="col" className={thCls}>Plan</th><th scope="col" className={thCls}>Price</th>
                {["Shops", "Invoices", "Staff", "AI / month"].map((h) => <th key={h} scope="col" className={thCls + " whitespace-nowrap !text-right"}>{h}</th>)}
                <th scope="col" className={thCls}>Includes</th>
              </tr></thead>
              <tbody className="max-md:block">
                {plans.map((pl) => (
                  <tr key={pl.id} className="max-md:block max-md:border-b max-md:border-hairline max-md:py-3 max-md:last:border-b-0">
                    <td className={tdCls + " max-md:block max-md:border-0 max-md:p-0"}><b className="font-semibold">{planName(pl.name)}</b><span className="block whitespace-nowrap text-xs text-vault-muted">{pl.code} v{pl.version}</span></td>
                    <td data-l="Price" className={`${tdCls} whitespace-nowrap ${stack}`}>{pl.priceLabel}</td>
                    {([["Shops", pl.max_shops], ["Invoices", pl.max_invoices], ["Staff", pl.max_staff], ["AI / month", pl.max_ai_per_month]] as const).map(([k, v]) => <td key={k} data-l={k} className={`${tdCls} ${moneyCls} whitespace-nowrap ${stack}`}>{limit(v)}</td>)}
                    <td data-l="Includes" className={`${tdCls} ${stack}`}>{[pl.features.retailer_links === false ? null : "Retailer links", pl.features.ai_negotiation && "AI practice", pl.features.bkash_links && "bKash links"].filter(Boolean).join(", ") || "Records only"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          <details className="mt-2">
            <summary className="inline-flex min-h-11 cursor-pointer items-center text-sm font-semibold text-vault-gold hover:text-vault-goldsoft">Create a plan version</summary>
            <p className="text-sm text-vault-muted">Changing a price or limit makes a new version. Workspaces keep the version they were given. Leave a limit blank for no limit, or the price blank if it is not set.</p>
            <form onSubmit={createPlan} className="mt-3 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              <label className={lbl}>Plan code (new or existing)<input required value={planForm.code} onChange={(e) => setPlanForm({ ...planForm, code: e.target.value })} className={inputCls + gap} placeholder="growth" /></label>
              <label className={lbl}>Name<input required value={planForm.name} onChange={(e) => setPlanForm({ ...planForm, name: e.target.value })} className={inputCls + gap} placeholder="Growth" /></label>
              <label className={lbl}>Price a month (৳)<input inputMode="numeric" value={planForm.priceTaka} onChange={(e) => setPlanForm({ ...planForm, priceTaka: e.target.value })} className={inputCls + gap} /></label>
              <label className={lbl}>Most shops<input inputMode="numeric" value={planForm.maxShops} onChange={(e) => setPlanForm({ ...planForm, maxShops: e.target.value })} className={inputCls + gap} /></label>
              <label className={lbl}>Most invoices<input inputMode="numeric" value={planForm.maxInvoices} onChange={(e) => setPlanForm({ ...planForm, maxInvoices: e.target.value })} className={inputCls + gap} /></label>
              <label className={lbl}>Most staff<input inputMode="numeric" value={planForm.maxStaff} onChange={(e) => setPlanForm({ ...planForm, maxStaff: e.target.value })} className={inputCls + gap} /></label>
              <label className={lbl}>Most AI requests a month<input inputMode="numeric" value={planForm.maxAiPerMonth} onChange={(e) => setPlanForm({ ...planForm, maxAiPerMonth: e.target.value })} className={inputCls + gap} /></label>
              <fieldset className="flex flex-wrap items-center gap-x-5 text-sm sm:col-span-2">
                <legend className="font-medium">Includes</legend>
                {([["links", "Retailer links"], ["ai", "AI practice"], ["bkash", "bKash links"]] as const).map(([k, t]) => (
                  <label key={k} className="flex min-h-11 cursor-pointer items-center gap-2"><input type="checkbox" className="h-[18px] w-[18px] accent-vault-gold" checked={planForm[k]} onChange={(e) => setPlanForm({ ...planForm, [k]: e.target.checked })} />{t}</label>
                ))}
              </fieldset>
              <div className="sm:col-span-full"><button type="submit" disabled={saving === "plan"} className={btn}>{saving === "plan" ? "Creating…" : "Create plan version"}</button></div>
            </form>
          </details>
          {message("plan")}
        </Card>

        <Card id="ai-cost" title="AI provider cost" chip={aiCost ? <Chip tone={aiCost.complete ? "ok" : "warn"}>{aiCost.complete ? "Complete" : "Incomplete"}</Chip> : undefined}>
          {aiCost ? (
            <>
              <Facts rows={[
                ["Priced so far", aiCost.totalsByCurrency.length > 0 ? aiCost.totalsByCurrency.map((t) => `${(t.costMinor / 100).toLocaleString("en-IN", { maximumFractionDigits: 2 })} ${t.currency}`).join(" + ") : "No priced cost yet"],
                ["Requests measured", aiCost.totalEvents], ["Priced", aiCost.pricedEvents], ["Without a price", aiCost.unpricedEvents], ["Known free (gTTS)", aiCost.knownFreeEvents],
              ]} />
              {!aiCost.complete && <p className="mt-2 text-xs leading-relaxed text-vault-muted">{aiCost.note}</p>}
            </>
          ) : <p className="text-sm">No AI cost report loaded.</p>}
          <h3 className="mt-4 border-t border-hairline pt-3 text-sm font-semibold">Rate cards</h3>
          <ul className="mt-1 text-sm">
            {rateCards.map((rc) => <li key={rc.id} className="py-1.5 [overflow-wrap:anywhere]">{rc.provider}/{rc.model} v{rc.version} ({rc.currency})<span className="block text-xs text-vault-muted">{rc.source}</span></li>)}
            {rateCards.length === 0 && <li className="text-vault-muted">None yet — AI usage is measured but has no price.</li>}
          </ul>
          <details className="mt-1">
            <summary className="inline-flex min-h-11 cursor-pointer items-center text-sm font-semibold text-vault-gold hover:text-vault-goldsoft">Add a rate card version</summary>
            <form onSubmit={createRateCard} className="mt-2 grid gap-4 sm:grid-cols-2">
              <label className={lbl}>Provider<input required value={rateForm.provider} onChange={(e) => setRateForm({ ...rateForm, provider: e.target.value })} className={inputCls + gap} /></label>
              <label className={lbl}>Model<input required value={rateForm.model} onChange={(e) => setRateForm({ ...rateForm, model: e.target.value })} className={inputCls + gap} placeholder="openai/gpt-oss-120b" /></label>
              <label className={lbl}>Currency<input required value={rateForm.currency} onChange={(e) => setRateForm({ ...rateForm, currency: e.target.value })} className={inputCls + gap} /></label>
              <label className={lbl}>Where the rates came from<input required minLength={5} value={rateForm.source} onChange={(e) => setRateForm({ ...rateForm, source: e.target.value })} className={inputCls + gap} placeholder="Pricing page, checked 14 Dec 2026" /></label>
              <label className={lbl}>Input, per 1M tokens<input inputMode="numeric" value={rateForm.inputPerMillionMinor} onChange={(e) => setRateForm({ ...rateForm, inputPerMillionMinor: e.target.value })} className={inputCls + gap} /></label>
              <label className={lbl}>Output, per 1M tokens<input inputMode="numeric" value={rateForm.outputPerMillionMinor} onChange={(e) => setRateForm({ ...rateForm, outputPerMillionMinor: e.target.value })} className={inputCls + gap} /></label>
              <label className={lbl}>Audio, per hour<input inputMode="numeric" value={rateForm.audioPerHourMinor} onChange={(e) => setRateForm({ ...rateForm, audioPerHourMinor: e.target.value })} className={inputCls + gap} /></label>
              <p className="self-end text-xs text-vault-muted">Rates are in minor units: cents for USD, poisha for BDT.</p>
              <div className="sm:col-span-2"><button type="submit" disabled={saving === "rate"} className={btn}>{saving === "rate" ? "Saving…" : "Save rate card version"}</button></div>
            </form>
          </details>
          {message("rate")}
        </Card>
      </div>
    </>
  );
}
