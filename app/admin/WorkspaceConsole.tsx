"use client";
import { useState } from "react";
import { ghostBtn, cardCls, inputCls } from "@/lib/ui";
import { csrfHeaders } from "@/lib/csrf-client";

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
  const [msg, setMsg] = useState<string | null>(null);
  const [confirmingId, setConfirmingId] = useState<number | null>(null);
  const [busyId, setBusyId] = useState<number | null>(null);
  // v0.21.1: approval records HOW the owner was verified (no OTP exists);
  // releasing a squatted number records why. Both open an inline form.
  const [formFor, setFormFor] = useState<{ id: number; kind: "approve" | "release_mobile" } | null>(null);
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

  async function assignPlan(ws: PlatformWorkspace) {
    const planId = Number(assignChoice[ws.id] ?? plans[0]?.id);
    if (!planId) return;
    setBusyId(ws.id); setMsg(null);
    const res = await fetch(`/api/platform/workspaces/${ws.id}/plan`, {
      method: "POST",
      headers: { ...csrfHeaders(), "Content-Type": "application/json" },
      body: JSON.stringify({ planId }),
    }).catch(() => null);
    const data = res ? await res.json().catch(() => ({})) : {};
    setBusyId(null);
    if (!res?.ok) { setMsg(`✕ ${data.error ?? "Could not assign the plan"}`); return; }
    setMsg(`✓ ${ws.name} is now on ${data.plan?.name ?? "the selected plan"} (${data.plan?.priceLabel ?? "pricing not set"}). Entitlements only — no billing.`);
    await refresh();
  }

  async function createPlan(e: React.FormEvent) {
    e.preventDefault();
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
    const data = res ? await res.json().catch(() => ({})) : {};
    if (!res?.ok) { setMsg(`✕ ${data.error ?? "Could not create the plan version"}`); return; }
    setMsg(`✓ Plan ${data.plan?.name} v${data.plan?.version} created (${data.plan?.priceLabel}). Assign it to a workspace to apply it.`);
    await refreshPlans();
  }

  async function createRateCard(e: React.FormEvent) {
    e.preventDefault();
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
    const data = res ? await res.json().catch(() => ({})) : {};
    if (!res?.ok) { setMsg(`✕ ${data.error ?? "Could not save the rate card"}`); return; }
    setMsg(`✓ Rate card saved for ${data.rateCard?.provider}/${data.rateCard?.model} v${data.rateCard?.version}. Usage from now on is priced from it.`);
    await refreshPlans();
  }

  async function refresh() {
    const res = await fetch("/api/platform/workspaces").catch(() => null);
    if (res?.ok) {
      const data = await res.json().catch(() => null);
      if (data?.workspaces) setWorkspaces(data.workspaces);
    }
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
      setMsg(`✕ ${data.error ?? "Could not update the workspace"}`);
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
            : `✓ ${ws.name} is active again (${data.status}).`
    );
    await refresh();
  }

  return (
    <div className={`${cardCls} text-left`}>
      <p className="font-mono text-[11px] uppercase tracking-[0.25em] text-vault-muted">
        Workspaces · platform admin
      </p>
      <p className="mt-2 text-xs leading-relaxed text-vault-muted">
        Every registered workspace. Trial workspaces can do bookkeeping;
        AI-assisted browser negotiation and bKash payment links unlock on approval.
      </p>
      <div className="mt-3 space-y-2">
        {workspaces.map((ws) => {
          const confirming = confirmingId === ws.id;
          const own = ws.id === ownDistributorId;
          return (
            <div key={ws.id} className="rounded-xl border border-hairline px-4 py-3">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="text-sm">
                  <b>{ws.name}</b>{" "}
                  <span
                    className={
                      ws.status === "approved"
                        ? "text-accent"
                        : ws.status === "suspended"
                          ? "text-[#b3261e]"
                          : "text-[#7a5500]"
                    }
                  >
                    · {ws.status}
                    {ws.status === "trial" &&
                      (ws.trialDaysLeft > 0 ? ` (${ws.trialDaysLeft}d left)` : " (trial ended)")}
                  </span>
                  <span className="block text-xs text-vault-muted">
                    {ws.ownerName || "—"}
                    {ws.ownerMobile ? ` · ${ws.ownerMobile}` : ""}
                    {ws.ownerMobile ? (ws.ownerContactVerified ? " (verified)" : " (not verified)") : ""} · joined{" "}
                    {new Date(ws.createdAt).toLocaleDateString("en-GB", {
                      day: "numeric",
                      month: "short",
                      year: "numeric",
                    })}{" "}
                    · {ws.shops} shop{ws.shops === 1 ? "" : "s"} · {ws.invoices} invoice{ws.invoices === 1 ? "" : "s"} · {ws.users} user{ws.users === 1 ? "" : "s"}
                    {own ? " · your workspace" : ""}
                  </span>
                  {ws.plan && (
                    <span className="block text-xs text-vault-muted">
                      Plan: {ws.plan.name} v{ws.plan.version} ({ws.plan.source}) · {ws.plan.priceLabel}
                    </span>
                  )}
                  {plans.length > 0 && (
                    <span className="mt-1 flex flex-wrap items-center gap-2">
                      <select
                        aria-label={`Plan for ${ws.name}`}
                        value={assignChoice[ws.id] ?? String(plans[0].id)}
                        onChange={(e) => setAssignChoice({ ...assignChoice, [ws.id]: e.target.value })}
                        className={inputCls}
                      >
                        {plans.map((pl) => (
                          <option key={pl.id} value={pl.id}>{pl.name} v{pl.version} — {pl.priceLabel}</option>
                        ))}
                      </select>
                      <button onClick={() => assignPlan(ws)} disabled={busyId === ws.id} className={ghostBtn}>
                        Assign plan
                      </button>
                    </span>
                  )}
                </div>
                <div className="flex gap-2">
                  {ws.status === "trial" && (
                    <button
                      onClick={() => act(ws, "approve")}
                      disabled={busyId === ws.id}
                      className={ghostBtn}
                    >
                      Approve
                    </button>
                  )}
                  {!own && !ws.approvedAt && !ws.ownerContactVerified && ws.ownerMobile && (
                    <button
                      onClick={() => act(ws, "release_mobile")}
                      disabled={busyId === ws.id}
                      className={ghostBtn}
                    >
                      Release number
                    </button>
                  )}
                  {ws.status === "suspended" ? (
                    <button
                      onClick={() => act(ws, "unsuspend")}
                      disabled={busyId === ws.id}
                      className={ghostBtn}
                    >
                      Unsuspend
                    </button>
                  ) : (
                    !own && (
                      <button
                        onClick={() => act(ws, "suspend")}
                        disabled={busyId === ws.id}
                        className={ghostBtn}
                      >
                        {confirming ? "Confirm suspend" : "Suspend"}
                      </button>
                    )
                  )}
                </div>
              </div>
              {formFor?.id === ws.id && (
                <form
                  className="mt-3 grid gap-2 text-xs"
                  onSubmit={(e) => {
                    e.preventDefault();
                    void act(ws, formFor.kind);
                  }}
                >
                  {formFor.kind === "approve" ? (
                    <>
                      <p className="leading-relaxed text-vault-muted">
                        Record how you confirmed that {ws.ownerName || "the owner"} runs this business and
                        holds {ws.ownerMobile || "this number"}. Signup never verified the number.
                      </p>
                      <label className="grid gap-1">
                        <span className="text-vault-muted">Verification method</span>
                        <select
                          value={method}
                          onChange={(e) => setMethod(e.target.value as typeof method)}
                          className={inputCls}
                        >
                          <option value="phone_callback">Called the number back and spoke to the owner</option>
                          <option value="in_person">Met the owner in person</option>
                          <option value="trade_document">Checked a trade licence or other document</option>
                        </select>
                      </label>
                    </>
                  ) : (
                    <p className="leading-relaxed text-[#7a5500]">
                      Releasing moves this workspace&apos;s sign-in name aside and suspends it, so the real
                      holder of {ws.ownerMobile} can register. Nothing is deleted.
                    </p>
                  )}
                  <label className="grid gap-1">
                    <span className="text-vault-muted">
                      {formFor.kind === "approve" ? "Note (what you checked)" : "Reason (who contested it, how you checked)"}
                    </span>
                    <input
                      value={note}
                      onChange={(e) => setNote(e.target.value)}
                      minLength={5}
                      maxLength={500}
                      required
                      className={inputCls}
                    />
                  </label>
                  <div className="flex gap-2">
                    <button type="submit" disabled={busyId === ws.id || note.trim().length < 5} className={ghostBtn}>
                      {formFor.kind === "approve" ? "Record and approve" : "Release number"}
                    </button>
                    <button type="button" onClick={() => setFormFor(null)} className={ghostBtn}>
                      Cancel
                    </button>
                  </div>
                </form>
              )}
              {confirming && (
                <p className="mt-2 text-xs leading-relaxed text-[#7a5500]">
                  Suspending signs every user of {ws.name} out and blocks sign-in
                  until you unsuspend. Tap “Confirm suspend” again to do it.
                </p>
              )}
            </div>
          );
        })}
        {workspaces.length === 0 && <p className="text-sm text-vault-muted">No workspaces yet.</p>}
      </div>
      <div className="mt-5 border-t border-hairline pt-4">
        <p className="font-mono text-[11px] uppercase tracking-[0.25em] text-vault-muted">
          Plans &amp; pricing · platform admin
        </p>
        <p className="mt-2 text-xs leading-relaxed text-vault-muted">
          A price/limit change is a new plan version; workspaces keep
          the version they were assigned. Pricing may stay unset —
          there is no billing, and assigning a plan never charges
          anyone. A plan cannot unlock AI calling or bKash links for
          an unapproved trial, and suspension overrides every plan.
        </p>
        <ul className="mt-3 space-y-1 text-xs text-vault-muted">
          {plans.map((pl) => (
            <li key={pl.id}>
              <b className="text-vault-muted">{pl.name}</b> ({pl.code} v{pl.version}) · {pl.priceLabel} ·
              shops {pl.max_shops ?? "∞"} · invoices {pl.max_invoices ?? "∞"} ·
              staff {pl.max_staff ?? "∞"} · AI/month {pl.max_ai_per_month ?? "∞"} ·
              AI {pl.features.ai_negotiation ? "on" : "off"} · bKash {pl.features.bkash_links ? "on" : "off"} ·
              links {pl.features.retailer_links === false ? "off" : "on"}
            </li>
          ))}
          {plans.length === 0 && <li>No plans yet.</li>}
        </ul>
        <form onSubmit={createPlan} className="mt-3 grid gap-2 text-xs sm:grid-cols-2">
          <label className="grid gap-1"><span className="text-vault-muted">Plan code (new or existing)</span>
            <input required value={planForm.code} onChange={(e) => setPlanForm({ ...planForm, code: e.target.value })} className={inputCls} placeholder="growth" /></label>
          <label className="grid gap-1"><span className="text-vault-muted">Name</span>
            <input required value={planForm.name} onChange={(e) => setPlanForm({ ...planForm, name: e.target.value })} className={inputCls} placeholder="Growth" /></label>
          <label className="grid gap-1"><span className="text-vault-muted">Price ৳/month (blank = not set)</span>
            <input inputMode="numeric" value={planForm.priceTaka} onChange={(e) => setPlanForm({ ...planForm, priceTaka: e.target.value })} className={inputCls} /></label>
          <label className="grid gap-1"><span className="text-vault-muted">Max shops (blank = ∞)</span>
            <input inputMode="numeric" value={planForm.maxShops} onChange={(e) => setPlanForm({ ...planForm, maxShops: e.target.value })} className={inputCls} /></label>
          <label className="grid gap-1"><span className="text-vault-muted">Max invoices (blank = ∞)</span>
            <input inputMode="numeric" value={planForm.maxInvoices} onChange={(e) => setPlanForm({ ...planForm, maxInvoices: e.target.value })} className={inputCls} /></label>
          <label className="grid gap-1"><span className="text-vault-muted">Max staff (blank = ∞)</span>
            <input inputMode="numeric" value={planForm.maxStaff} onChange={(e) => setPlanForm({ ...planForm, maxStaff: e.target.value })} className={inputCls} /></label>
          <label className="grid gap-1"><span className="text-vault-muted">Max AI calls/month (blank = ∞)</span>
            <input inputMode="numeric" value={planForm.maxAiPerMonth} onChange={(e) => setPlanForm({ ...planForm, maxAiPerMonth: e.target.value })} className={inputCls} /></label>
          <div className="flex flex-wrap items-center gap-3 text-vault-muted">
            <label><input type="checkbox" className="accent-vault-gold" checked={planForm.ai} onChange={(e) => setPlanForm({ ...planForm, ai: e.target.checked })} /> AI negotiation</label>
            <label><input type="checkbox" className="accent-vault-gold" checked={planForm.bkash} onChange={(e) => setPlanForm({ ...planForm, bkash: e.target.checked })} /> bKash links</label>
            <label><input type="checkbox" className="accent-vault-gold" checked={planForm.links} onChange={(e) => setPlanForm({ ...planForm, links: e.target.checked })} /> Retailer links</label>
          </div>
          <div><button type="submit" className={ghostBtn}>Create plan version</button></div>
        </form>
      </div>
      <div className="mt-5 border-t border-hairline pt-4">
        <p className="font-mono text-[11px] uppercase tracking-[0.25em] text-vault-muted">
          AI provider cost · platform admin
        </p>
        {aiCost ? (
          <p className="mt-2 text-xs leading-relaxed text-vault-muted">
            {aiCost.totalEvents} metered event{aiCost.totalEvents === 1 ? "" : "s"}: {aiCost.pricedEvents} priced,{" "}
            {aiCost.unpricedEvents} unpriced, {aiCost.knownFreeEvents} known-free (gTTS).
            {aiCost.totalsByCurrency.length > 0
              ? ` Priced cost: ${aiCost.totalsByCurrency.map((t) => `${(t.costMinor / 100).toLocaleString("en-IN", { maximumFractionDigits: 2 })} ${t.currency}`).join(" + ")}.`
              : " No priced cost yet."}{" "}
            {aiCost.complete ? "Reporting is complete for metered AI usage." : aiCost.note}
          </p>
        ) : (
          <p className="mt-2 text-xs text-vault-muted">No AI cost report loaded.</p>
        )}
        <ul className="mt-2 space-y-1 text-xs text-vault-muted">
          {rateCards.map((rc) => (
            <li key={rc.id}>{rc.provider}/{rc.model} v{rc.version} ({rc.currency}) — {rc.source}</li>
          ))}
          {rateCards.length === 0 && <li>No rate cards configured — AI usage is metered but unpriced.</li>}
        </ul>
        <form onSubmit={createRateCard} className="mt-3 grid gap-2 text-xs sm:grid-cols-2">
          <label className="grid gap-1"><span className="text-vault-muted">Provider</span>
            <input required value={rateForm.provider} onChange={(e) => setRateForm({ ...rateForm, provider: e.target.value })} className={inputCls} /></label>
          <label className="grid gap-1"><span className="text-vault-muted">Model</span>
            <input required value={rateForm.model} onChange={(e) => setRateForm({ ...rateForm, model: e.target.value })} className={inputCls} placeholder="openai/gpt-oss-120b" /></label>
          <label className="grid gap-1"><span className="text-vault-muted">Currency</span>
            <input required value={rateForm.currency} onChange={(e) => setRateForm({ ...rateForm, currency: e.target.value })} className={inputCls} /></label>
          <label className="grid gap-1"><span className="text-vault-muted">Source (where the rates came from)</span>
            <input required minLength={5} value={rateForm.source} onChange={(e) => setRateForm({ ...rateForm, source: e.target.value })} className={inputCls} placeholder="Provider pricing page, checked 2026-12-14" /></label>
          <label className="grid gap-1"><span className="text-vault-muted">Input, minor units / 1M tokens</span>
            <input inputMode="numeric" value={rateForm.inputPerMillionMinor} onChange={(e) => setRateForm({ ...rateForm, inputPerMillionMinor: e.target.value })} className={inputCls} /></label>
          <label className="grid gap-1"><span className="text-vault-muted">Output, minor units / 1M tokens</span>
            <input inputMode="numeric" value={rateForm.outputPerMillionMinor} onChange={(e) => setRateForm({ ...rateForm, outputPerMillionMinor: e.target.value })} className={inputCls} /></label>
          <label className="grid gap-1"><span className="text-vault-muted">Audio, minor units / hour</span>
            <input inputMode="numeric" value={rateForm.audioPerHourMinor} onChange={(e) => setRateForm({ ...rateForm, audioPerHourMinor: e.target.value })} className={inputCls} /></label>
          <div className="self-end"><button type="submit" className={ghostBtn}>Save rate card version</button></div>
        </form>
      </div>
      {msg && <p className="mt-3 text-sm text-vault-muted">{msg}</p>}
    </div>
  );
}
