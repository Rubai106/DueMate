"use client";
import { useState } from "react";
import { ghostBtn, cardCls } from "@/lib/ui";
import { csrfHeaders } from "@/lib/csrf-client";

export interface PlatformWorkspace {
  id: number;
  name: string;
  status: "trial" | "approved" | "suspended";
  ownerName: string;
  ownerMobile: string;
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

  async function refresh() {
    const res = await fetch("/api/platform/workspaces").catch(() => null);
    if (res?.ok) {
      const data = await res.json().catch(() => null);
      if (data?.workspaces) setWorkspaces(data.workspaces);
    }
  }

  async function act(ws: PlatformWorkspace, action: "approve" | "suspend" | "unsuspend") {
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
      body: JSON.stringify({ action }),
    }).catch(() => null);
    const data = res ? await res.json().catch(() => ({})) : {};
    setBusyId(null);
    if (!res?.ok) {
      setMsg(`✕ ${data.error ?? "Could not update the workspace"}`);
      return;
    }
    setMsg(
      action === "approve"
        ? `✓ ${ws.name} approved — calling and bKash links unlocked, trial limits lifted.`
        : action === "suspend"
          ? `✓ ${ws.name} suspended — its users are signed out and cannot sign in.`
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
        AI calling and bKash payment links unlock on approval.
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
                    {ws.ownerMobile ? ` · ${ws.ownerMobile}` : ""} · joined{" "}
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
