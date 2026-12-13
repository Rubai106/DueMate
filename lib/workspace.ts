// Workspace status, trial limits and the approval gate (v0.21.0,
// self-serve registration).
//
// A distributor is a workspace. Self-registered workspaces start in
// 'trial' for 30 days: all the bookkeeping is open (shops, invoices,
// cash recording, promises, retailer links) under trial limits, but
// the two powers that can be abused at scale — AI calling and bKash
// payment links — stay locked until the platform admin approves the
// workspace. Approval lifts the trial limits too (the paid-plan
// placeholder; there is no billing integration yet). Suspension is
// the platform admin's brake: sign-in is blocked (login route) and
// live sessions are deleted (setWorkspaceStatus in lib/db.ts).
//
// Every pre-existing distributor is 'approved' by the migration
// default, so the seeded/demo workspaces and Rubai's own workspace
// are never gated and never limited.
//
// Plain functions over the DB — no Next.js imports — so routes and
// the auto-call tick share exactly one gate implementation.

import {
  getWorkspace,
  countShopsForDistributor,
  countInvoicesForDistributor,
  countCallsThisMonth,
  type DistributorRow,
} from "./db.ts";

export const TRIAL_DAYS = 30;
export const TRIAL_MAX_SHOPS = 20;
export const TRIAL_MAX_INVOICES = 100;
export const TRIAL_MAX_CALLS_PER_MONTH = 20;

/** The terms/privacy consent version recorded at signup. Bump when
 *  the signup copy's terms change; old rows keep the version the
 *  owner actually agreed to. */
export const SIGNUP_CONSENT_VERSION = "2026-12-12";
// History: version "1" (v0.21.0) was recorded before any terms or privacy
// text was published (final audit B1). "2026-12-12" is the first version
// with published /terms and /privacy pages.

export type WorkspaceStatus = "trial" | "approved" | "suspended";

export interface WorkspaceGate {
  ok: boolean;
  status: number;
  error: string;
}

const OK: WorkspaceGate = { ok: true, status: 200, error: "" };

function refused(error: string): WorkspaceGate {
  return { ok: false, status: 403, error };
}

export function workspaceStatus(ws: DistributorRow | null): WorkspaceStatus {
  if (!ws) return "approved";
  return ws.status === "trial" || ws.status === "suspended" ? ws.status : "approved";
}

/** True while the workspace is inside its 30-day trial window. A
 *  trial whose window has passed is still 'trial' status — limits
 *  and the approval gate keep applying; bookkeeping and sign-in are
 *  never cut off by the calendar alone. */
export function trialActive(ws: DistributorRow | null, now: Date = new Date()): boolean {
  if (workspaceStatus(ws) !== "trial") return false;
  if (!ws?.trial_ends_at) return true;
  return new Date(ws.trial_ends_at).getTime() > now.getTime();
}

/** Whole days of trial left (0 when the window has passed). */
export function trialDaysLeft(ws: DistributorRow | null, now: Date = new Date()): number {
  if (!ws?.trial_ends_at) return 0;
  const ms = new Date(ws.trial_ends_at).getTime() - now.getTime();
  return ms <= 0 ? 0 : Math.ceil(ms / 86400000);
}

/** May this workspace place AI calls (manual, auto, browser
 *  negotiation)? Approved: yes. Trial: locked until approval — the
 *  message says exactly that. Suspended: no. The trial call limit
 *  is checked too, so the cap is enforced wherever calling is
 *  allowed to run under a trial in future policy; today approval
 *  lifts both the lock and the limit together. */
export async function callingGate(distributorId: number): Promise<WorkspaceGate> {
  const ws = await getWorkspace(distributorId);
  const status = workspaceStatus(ws);
  if (status === "suspended") {
    return refused("This workspace is suspended — AI-assisted browser negotiation is off. Contact DueMate support.");
  }
  if (status === "trial") {
    return refused(
      "AI-assisted browser negotiation unlocks after your workspace is approved. Bookkeeping is open now; " +
        "we review new workspaces before switching it on."
    );
  }
  return OK;
}

/** The trial call cap on its own: refused once the workspace has
 *  recorded TRIAL_MAX_CALLS_PER_MONTH calls this calendar month.
 *  Approved workspaces are never capped. Kept separate from
 *  callingGate so the tick can report the limit as its skip reason
 *  and tests can prove the counter. */
export async function callLimitGate(distributorId: number): Promise<WorkspaceGate> {
  const ws = await getWorkspace(distributorId);
  if (workspaceStatus(ws) !== "trial") return OK;
  const used = await countCallsThisMonth(distributorId);
  if (used >= TRIAL_MAX_CALLS_PER_MONTH) {
    return refused(
      `Trial limit reached: ${TRIAL_MAX_CALLS_PER_MONTH} AI-assisted negotiations per month. ` +
        "Approval lifts the limit."
    );
  }
  return OK;
}

/** May this workspace create bKash payment links? Same approval
 *  gate as calling; the message is retailer-safe (the retailer sees
 *  it on their link page when their distributor is unapproved). */
export async function bkashGate(distributorId: number): Promise<WorkspaceGate> {
  const ws = await getWorkspace(distributorId);
  const status = workspaceStatus(ws);
  if (status === "approved") return OK;
  if (status === "suspended") {
    return refused("Online payment is not available for this shop right now. Please pay the distributor directly.");
  }
  return refused(
    "Online payment links unlock after this workspace is approved. " +
      "Please pay the distributor directly for now."
  );
}

/** Trial shop cap: refused when adding `adding` more shops would
 *  pass the limit. Approved workspaces are never capped. */
export async function shopLimitGate(distributorId: number, adding = 1): Promise<WorkspaceGate> {
  const ws = await getWorkspace(distributorId);
  if (workspaceStatus(ws) !== "trial") return OK;
  const used = await countShopsForDistributor(distributorId);
  if (used + adding > TRIAL_MAX_SHOPS) {
    return refused(
      `Trial limit reached: ${TRIAL_MAX_SHOPS} shops. You have ${used}. ` +
        "Approval lifts the limit — your existing shops keep working."
    );
  }
  return OK;
}

/** Trial invoice cap, same shape as the shop cap. */
export async function invoiceLimitGate(distributorId: number, adding = 1): Promise<WorkspaceGate> {
  const ws = await getWorkspace(distributorId);
  if (workspaceStatus(ws) !== "trial") return OK;
  const used = await countInvoicesForDistributor(distributorId);
  if (used + adding > TRIAL_MAX_INVOICES) {
    return refused(
      `Trial limit reached: ${TRIAL_MAX_INVOICES} invoices. You have ${used}. ` +
        "Approval lifts the limit — your existing invoices keep working."
    );
  }
  return OK;
}
