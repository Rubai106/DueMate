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
}

// Platform workspace console (v0.21.0) — rendered only for the
// platform admin. Approve unlocks AI calling + bKash links and lifts
// trial limits; suspend blocks sign-in and signs the workspace out
// everywhere. Two taps for suspend, like disabling an account.
export default function WorkspaceConsole({
  initialWorkspaces,
  ownDistributorId,
}: {
  initialWorkspaces: PlatformWorkspace[];
  ownDistributorId: number;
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
      <p className="font-mono text-[11px] uppercase tracking-[0.25em] text-white/60">
        Workspaces · platform admin
      </p>
      <p className="mt-2 text-xs leading-relaxed text-white/45">
        Every registered workspace. Trial workspaces can do bookkeeping;
        AI-assisted browser negotiation and bKash payment links unlock on approval.
      </p>
      <div className="mt-3 space-y-2">
        {workspaces.map((ws) => {
          const confirming = confirmingId === ws.id;
          const own = ws.id === ownDistributorId;
          return (
            <div key={ws.id} className="rounded-xl border border-[rgba(169,178,204,0.18)] px-4 py-3">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="text-sm">
                  <b>{ws.name}</b>{" "}
                  <span
                    className={
                      ws.status === "approved"
                        ? "text-emerald-300"
                        : ws.status === "suspended"
                          ? "text-red-300"
                          : "text-amber-200"
                    }
                  >
                    · {ws.status}
                    {ws.status === "trial" &&
                      (ws.trialDaysLeft > 0 ? ` (${ws.trialDaysLeft}d left)` : " (trial ended)")}
                  </span>
                  <span className="block text-xs text-white/50">
                    {ws.ownerName || "—"}
                    {ws.ownerMobile ? ` · ${ws.ownerMobile}` : ""}
                    {ws.ownerMobile ? (ws.ownerContactVerified ? " (verified)" : " (not verified)") : ""} · joined{" "}
                    {new Date(ws.createdAt).toLocaleDateString("en-GB", {
                      day: "numeric",
                      month: "short",
                      year: "numeric",
                    })}{" "}
                    · {ws.shops} shops · {ws.invoices} invoices · {ws.users} users
                    {own ? " · your workspace" : ""}
                  </span>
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
                      <p className="leading-relaxed text-white/60">
                        Record how you confirmed that {ws.ownerName || "the owner"} runs this business and
                        holds {ws.ownerMobile || "this number"}. Signup never verified the number.
                      </p>
                      <label className="grid gap-1">
                        <span className="text-white/70">Verification method</span>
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
                    <p className="leading-relaxed text-amber-200">
                      Releasing moves this workspace&apos;s sign-in name aside and suspends it, so the real
                      holder of {ws.ownerMobile} can register. Nothing is deleted.
                    </p>
                  )}
                  <label className="grid gap-1">
                    <span className="text-white/70">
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
                <p className="mt-2 text-xs leading-relaxed text-amber-200">
                  Suspending signs every user of {ws.name} out and blocks sign-in
                  until you unsuspend. Tap “Confirm suspend” again to do it.
                </p>
              )}
            </div>
          );
        })}
        {workspaces.length === 0 && <p className="text-sm text-white/60">No workspaces yet.</p>}
      </div>
      {msg && <p className="mt-3 text-sm text-white/70">{msg}</p>}
    </div>
  );
}
