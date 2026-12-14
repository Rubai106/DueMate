// Workspace status, plan entitlements and the approval gate
// (v0.21.0 self-serve registration; plan-aware since plan
// administration, lib/plans.ts).
//
// A distributor is a workspace. Self-registered workspaces start in
// 'trial' for 30 days: all the bookkeeping is open (shops, invoices,
// cash recording, promises, retailer links) under trial limits, but
// the two powers that can be abused at scale — AI calling and bKash
// payment links — stay locked until the platform admin approves the
// workspace. Suspension is the platform admin's brake: sign-in is
// blocked (login route) and live sessions are deleted
// (setWorkspaceStatus in lib/db.ts).
//
// Entitlement enforcement: caps (shops / invoices / staff / AI per
// month) and features (ai_negotiation / bkash_links /
// retailer_links) come from the workspace's effective plan
// (lib/plans.ts effectivePlan): an explicit platform-admin
// assignment when one exists, else the status-derived plan
// ('trial' caps 20/100/20, 'approved' unlimited — exactly the
// pre-plan behaviour, so unassigned workspaces see no change).
// Two things a plan can never do: unlock AI calling or bKash links
// for an unapproved trial (approval is the abuse gate, plan or
// not), and override suspension. Pricing may be unset and there is
// no billing: assignment is an entitlement decision, not a charge.
//
// Every pre-existing distributor is 'approved' by the migration
// default, so the seeded/demo workspaces and Rubai's own workspace
// are never gated and never limited unless a plan is assigned.
//
// Plain functions over the DB — no Next.js imports — so routes and
// the auto-call tick share exactly one gate implementation.

import {
  countShopsForDistributor,
  countInvoicesForDistributor,
  countUsersForDistributor,
  countCallsThisMonth,
  listStaffInvites,
  type DistributorRow,
} from "./db.ts";
import { effectivePlan, type EffectivePlan } from "./plans.ts";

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

/** Limit wording: the trial keeps its historical message (approval
 *  lifts it); an assigned plan names the plan instead. */
function limitMessage(ep: EffectivePlan, cap: number, noun: string, used?: number): string {
  const have = used === undefined ? "" : ` You have ${used}.`;
  if (ep.plan.code === "trial" && ep.source !== "assigned") {
    return `Trial limit reached: ${cap} ${noun}.${have} Approval lifts the limit.`;
  }
  return `Plan limit reached: ${cap} ${noun} on the ${ep.plan.name} plan.${have} ` +
    "Existing records keep working — ask DueMate support about a larger plan.";
}

/** May this workspace place AI calls (manual, auto, browser
 *  negotiation)? Approved + plan feature: yes. Trial: locked until
 *  approval, whatever plan is assigned — the message says exactly
 *  that. Suspended: no. The monthly AI cap is checked separately
 *  (callLimitGate) so the tick can report it as its skip reason. */
export async function callingGate(distributorId: number): Promise<WorkspaceGate> {
  const ep = await effectivePlan(distributorId);
  if (ep.status === "suspended") {
    return refused("This workspace is suspended — AI-assisted browser negotiation is off. Contact DueMate support.");
  }
  if (ep.status === "trial") {
    return refused(
      "AI-assisted browser negotiation unlocks after your workspace is approved. Bookkeeping is open now; " +
        "we review new workspaces before switching it on."
    );
  }
  if (ep.plan.features.ai_negotiation === false) {
    return refused(
      `AI-assisted browser negotiation is not included in this workspace's plan (${ep.plan.name}). ` +
        "Contact DueMate support to change plans."
    );
  }
  return OK;
}

/** The monthly AI cap on its own: refused once the workspace has
 *  recorded max_ai_per_month calls this calendar month. Unlimited
 *  (null) plans are never capped. Kept separate from callingGate
 *  so the tick can report the limit as its skip reason and tests
 *  can prove the counter. */
export async function callLimitGate(distributorId: number): Promise<WorkspaceGate> {
  const ep = await effectivePlan(distributorId);
  const cap = ep.plan.max_ai_per_month;
  if (cap === null) return OK;
  const used = await countCallsThisMonth(distributorId);
  if (used >= cap) {
    return refused(
      ep.plan.code === "trial" && ep.source !== "assigned"
        ? `Trial limit reached: ${cap} AI-assisted negotiations per month. Approval lifts the limit.`
        : `Plan limit reached: ${cap} AI-assisted negotiations per month on the ${ep.plan.name} plan. ` +
          "Ask DueMate support about a larger plan."
    );
  }
  return OK;
}

/** May this workspace create bKash payment links? Approval gate
 *  plus plan feature; the message is retailer-safe (the retailer
 *  sees it on their link page) and never names the plan. */
export async function bkashGate(distributorId: number): Promise<WorkspaceGate> {
  const ep = await effectivePlan(distributorId);
  if (ep.status === "approved" && ep.plan.features.bkash_links !== false) return OK;
  if (ep.status === "suspended" || ep.status === "approved") {
    return refused("Online payment is not available for this shop right now. Please pay the distributor directly.");
  }
  return refused(
    "Online payment links unlock after this workspace is approved. " +
      "Please pay the distributor directly for now."
  );
}

/** May staff mint retailer links? Plan feature gate; the collection
 *  policy (disputes, consent, frequency) still applies on top. */
export async function retailerLinkGate(distributorId: number): Promise<WorkspaceGate> {
  const ep = await effectivePlan(distributorId);
  if (ep.status === "suspended") {
    return refused("This workspace is suspended — retailer links are off. Contact DueMate support.");
  }
  if (ep.plan.features.retailer_links === false) {
    return refused(
      `Retailer links are not included in this workspace's plan (${ep.plan.name}). ` +
        "Contact DueMate support to change plans."
    );
  }
  return OK;
}

/** Shop cap: refused when adding `adding` more shops would pass
 *  the plan limit. Unlimited plans are never capped. */
export async function shopLimitGate(distributorId: number, adding = 1): Promise<WorkspaceGate> {
  const ep = await effectivePlan(distributorId);
  const cap = ep.plan.max_shops;
  if (cap === null) return OK;
  const used = await countShopsForDistributor(distributorId);
  if (used + adding > cap) {
    return refused(
      ep.plan.code === "trial" && ep.source !== "assigned"
        ? `Trial limit reached: ${cap} shops. You have ${used}. ` +
          "Approval lifts the limit — your existing shops keep working."
        : limitMessage(ep, cap, "shops", used)
    );
  }
  return OK;
}

/** Invoice cap, same shape as the shop cap. */
export async function invoiceLimitGate(distributorId: number, adding = 1): Promise<WorkspaceGate> {
  const ep = await effectivePlan(distributorId);
  const cap = ep.plan.max_invoices;
  if (cap === null) return OK;
  const used = await countInvoicesForDistributor(distributorId);
  if (used + adding > cap) {
    return refused(
      ep.plan.code === "trial" && ep.source !== "assigned"
        ? `Trial limit reached: ${cap} invoices. You have ${used}. ` +
          "Approval lifts the limit — your existing invoices keep working."
        : limitMessage(ep, cap, "invoices", used)
    );
  }
  return OK;
}

/** Staff cap: refused when the workspace's accounts (plus, for
 *  invite creation, its still-pending invites) would pass the plan
 *  limit. Invite acceptance is not re-gated — the seat was counted
 *  when the invite was created, and stranding an invitee at the
 *  door would be worse than the one-seat race. */
export async function staffLimitGate(
  distributorId: number,
  opts: { adding?: number; countPendingInvites?: boolean } = {}
): Promise<WorkspaceGate> {
  const ep = await effectivePlan(distributorId);
  const cap = ep.plan.max_staff;
  if (cap === null) return OK;
  let used = await countUsersForDistributor(distributorId);
  if (opts.countPendingInvites) {
    const now = Date.now();
    used += (await listStaffInvites(distributorId)).filter(
      (i) => !i.used_at && new Date(i.expires_at).getTime() > now
    ).length;
  }
  if (used + (opts.adding ?? 1) > cap) {
    return refused(limitMessage(ep, cap, "staff accounts", used));
  }
  return OK;
}

/** Import caps from the effective plan, in confirmImportAtomic's
 *  shape. Null caps are unlimited; the label keeps the historical
 *  "Trial limit reached" wording for status-derived trials. */
export async function importPlanLimits(distributorId: number): Promise<{
  maxShops: number | null;
  maxInvoices: number | null;
  label: string;
  remedy: string;
}> {
  const ep = await effectivePlan(distributorId);
  const trial = ep.plan.code === "trial" && ep.source !== "assigned";
  return {
    maxShops: ep.plan.max_shops,
    maxInvoices: ep.plan.max_invoices,
    label: trial ? "Trial limit reached" : "Plan limit reached",
    remedy: trial
      ? "Approval lifts the limit — nothing was saved."
      : "Ask DueMate support about a larger plan — nothing was saved.",
  };
}
