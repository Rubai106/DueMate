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
  getPool,
  type DistributorRow,
} from "./db.ts";
import { effectivePlan, type EffectivePlan } from "./plans.ts";
import { withPlanLock } from "./plan-locks.ts";
import { randomUUID } from "node:crypto";

export const TRIAL_DAYS = 30;
export const TRIAL_MAX_SHOPS = 20;
export const TRIAL_MAX_INVOICES = 100;
/** Trial AI cap: 20 AI provider request events per Dhaka month
 *  (AI_USAGE_LIMIT_DEFINITION below — events, not call rows). The
 *  historical name is kept for existing callers/tests. */
export const TRIAL_MAX_CALLS_PER_MONTH = 20;
export const TRIAL_MAX_AI_REQUESTS_PER_MONTH = TRIAL_MAX_CALLS_PER_MONTH;

/** The terms/privacy consent version recorded at signup. Bump when
 *  the signup copy's terms change; old rows keep the version the
 *  owner actually agreed to. */
export const SIGNUP_CONSENT_VERSION = "2026-12-25";
// History: version "1" (v0.21.0) was recorded before any terms or privacy
// text was published (final audit B1). "2026-12-12" is the first version
// with published /terms and /privacy pages. "2026-12-21" adds partner
// API/webhook data, sandbox bKash on the sample workspace, the AI
// monthly cap and dispute-evidence photos to those pages.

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

/** May this workspace have khata photos read by the AI? Same approval and plan
 *  feature as the other AI (it spends the same free allowance). A refusal
 *  never stops an import: the photo can still be read on our own server. */
export async function khataReaderGate(distributorId: number): Promise<WorkspaceGate> {
  if (!(process.env.GROQ_API_KEY ?? "").trim()) return { ok: false, status: 409, error: "Reading handwriting with AI is not set up on this server." };
  const ep = await effectivePlan(distributorId);
  if (ep.status === "suspended") return refused("This workspace is suspended, so photos cannot be read. Contact DueMate support.");
  if (ep.status === "trial") return refused("Reading handwriting with AI opens after your workspace is approved.");
  if (ep.plan.features.ai_negotiation === false) return refused(`Reading handwriting with AI is not included in this workspace's plan (${ep.plan.name}).`);
  return OK;
}

/** One free plan serves every workspace, so one business may use a part of the
 *  day's pages, not all of them. */
export const KHATA_PAGES_PER_DAY = 40;
export async function khataPagesLeftToday(distributorId: number): Promise<number> {
  const r = await getPool().query(`SELECT count(*) AS n FROM provider_usage_events WHERE distributor_id=$1 AND feature='khata_photo' AND status <> 'released'
    AND created_at >= (date_trunc('day', now() AT TIME ZONE 'Asia/Dhaka') AT TIME ZONE 'Asia/Dhaka')`, [distributorId]);
  return Math.max(0, KHATA_PAGES_PER_DAY - Number(r.rows[0].n));
}

/** THE monthly AI limit definition — the only one. max_ai_per_month
 *  counts provider_usage_events rows for the workspace in the
 *  current Asia/Dhaka calendar month: each AI provider request
 *  event (chat, ASR, or TTS — success or failure, since the provider
 *  was still called) counts exactly 1. It does NOT count call rows:
 *  one browser negotiation turn can spend a chat + ASR + TTS event,
 *  and a phone call's turns record chat events through runCallTurn,
 *  so the event count is the spend the cap exists to bound. The
 *  Enforcement is reserve-before-provider (reserveAiUsage below,
 *  v0.23.4): the usage row is inserted under the per-workspace lock
 *  before the provider call and counts from that moment, so
 *  concurrent requests near the cap cannot all pass, and a failed
 *  finalize write still leaves the spend counted. callLimitGate
 *  remains the cheap pre-check (phone/auto before dialling). */
export const AI_USAGE_LIMIT_DEFINITION =
  "max_ai_per_month counts provider_usage_events for the workspace in the current " +
  "Asia/Dhaka calendar month; each chat/ASR/TTS provider request event counts 1.";

/** AI provider request events recorded for a workspace this Dhaka
 *  calendar month — the counter behind AI_USAGE_LIMIT_DEFINITION. */
export async function countAiUsageThisMonth(distributorId: number): Promise<number> {
  const row = (
    await getPool().query(
      `SELECT COUNT(*) AS n FROM provider_usage_events
       WHERE distributor_id = $1 AND status <> 'released'
         AND date_trunc('month', created_at AT TIME ZONE 'Asia/Dhaka')
           = date_trunc('month', now() AT TIME ZONE 'Asia/Dhaka')`,
      [distributorId]
    )
  ).rows[0] as { n: number } | undefined;
  return Number(row?.n ?? 0);
}

/** The monthly AI cap on its own (see AI_USAGE_LIMIT_DEFINITION):
 *  refused once the workspace has recorded max_ai_per_month AI
 *  provider request events this Dhaka calendar month. Unlimited
 *  (null) plans are never capped. Kept separate from callingGate
 *  so the tick can report the limit as its skip reason and tests
 *  can prove the counter. */
export async function callLimitGate(distributorId: number): Promise<WorkspaceGate> {
  const ep = await effectivePlan(distributorId);
  const cap = ep.plan.max_ai_per_month;
  if (cap === null) return OK;
  const used = await countAiUsageThisMonth(distributorId);
  if (used >= cap) {
    return refused(
      ep.plan.code === "trial" && ep.source !== "assigned"
        ? `Trial limit reached: ${cap} AI requests per month. Approval lifts the limit.`
        : `Plan limit reached: ${cap} AI requests per month on the ${ep.plan.name} plan. ` +
          "Ask DueMate support about a larger plan."
    );
  }
  return OK;
}

export interface AiUsageReservation {
  ok: boolean;
  status: number;
  error: string;
  /** provider_usage_events id of the reservation row (ok only). */
  reservationId: number | null;
}

/** Atomically reserve one AI provider request against the monthly
 *  cap: under the per-workspace plan lock, count this Dhaka month's
 *  non-released usage rows and, if under the cap (or uncapped),
 *  insert the reservation row (status='reserved') BEFORE the
 *  provider is called. The row counts immediately, so N concurrent
 *  requests at cap-1 admit exactly one. Callers must then
 *  finalizeAiUsage with the actual outcome — success or failure,
 *  both count (the provider was called) — or releaseAiUsage only
 *  when the provider call provably never happened. If the finalize
 *  write fails, the reservation remains and still counts: a usage
 *  write failure can never silently uncount provider spend. */
export async function reserveAiUsage(
  distributorId: number,
  u: { provider: string; model: string; feature: string; requestType: string }
): Promise<AiUsageReservation> {
  const ep = await effectivePlan(distributorId);
  const cap = ep.plan.max_ai_per_month;
  return withPlanLock(distributorId, async () => {
    if (cap !== null) {
      const used = await countAiUsageThisMonth(distributorId);
      if (used >= cap) {
        const gate = refused(
          ep.plan.code === "trial" && ep.source !== "assigned"
            ? `Trial limit reached: ${cap} AI requests per month. Approval lifts the limit.`
            : `Plan limit reached: ${cap} AI requests per month on the ${ep.plan.name} plan. ` +
              "Ask DueMate support about a larger plan."
        );
        return { ...gate, reservationId: null };
      }
    }
    const rate = (await getPool().query(
      `SELECT id FROM provider_rate_cards WHERE provider=$1 AND model=$2 AND effective_from<=now() ORDER BY version DESC LIMIT 1`,
      [u.provider, u.model])).rows[0] as { id: number } | undefined;
    const row = (await getPool().query(
      `INSERT INTO provider_usage_events(distributor_id,provider,model,feature,request_type,success,rate_card_id,idempotency_key,status)
       VALUES($1,$2,$3,$4,$5,false,$6,$7,'reserved') RETURNING id`,
      [distributorId, u.provider, u.model, u.feature, u.requestType, rate?.id ?? null, randomUUID()]
    )).rows[0] as { id: number };
    return { ok: true, status: 200, error: "", reservationId: Number(row.id) };
  });
}

/** Finalize a reservation with the actual provider outcome and
 *  measured usage (null = unknown, never zero). Idempotent: only a
 *  still-reserved row transitions. Returns false when the row was
 *  not reserved (already finalized/released) — the spend counted
 *  either way. */
export async function finalizeAiUsage(
  reservationId: number,
  u: { success: boolean; model?: string; inputTokens?: number | null; outputTokens?: number | null; audioSeconds?: number | null;
       /** v0.26.0: why it failed (lib/groq.ts GroqErrorKind); null on success. */
       errorKind?: string | null }
): Promise<boolean> {
  const r = await getPool().query(
    `UPDATE provider_usage_events
        SET status='finalized', finalized_at=now(), success=$2,
            model=COALESCE($3,model), input_tokens=$4, output_tokens=$5, audio_seconds=$6, error_kind=$7
      WHERE id=$1 AND status='reserved'`,
    [reservationId, !!u.success, u.model ?? null, u.inputTokens ?? null, u.outputTokens ?? null, u.audioSeconds ?? null,
     u.success ? null : (u.errorKind ?? null)]);
  return (r.rowCount ?? 0) > 0;
}

/** Release a reservation whose provider call provably never
 *  happened (e.g. local validation failed after reserving).
 *  Released rows do not count against the cap. Never use this for
 *  a provider call that was attempted — finalize that as failure. */
export async function releaseAiUsage(reservationId: number): Promise<boolean> {
  const r = await getPool().query(
    `UPDATE provider_usage_events SET status='released', finalized_at=now()
      WHERE id=$1 AND status='reserved'`, [reservationId]);
  return (r.rowCount ?? 0) > 0;
}

/** May this workspace do bookkeeping? Semantics (v0.23.5, wired at
 *  every ledger-mutation route): bookkeeping = creating or changing
 *  ledger records — shops, invoices, imports, cash record/confirm/
 *  allocate/reject, reversals and their review, credit notes,
 *  promises and their close/delay, deliveries, disputes open/resolve,
 *  historical decisions, routes/credit limits/delivery rules, SR
 *  cash/visits, retailer agreement/confirm/cap/dispute, adjustment
 *  policy. NOT bookkeeping (never blocked by this gate): reading and
 *  exports, sign-in/password, staff/invite management, consent
 *  grant/withdrawal and transcript deletion (protective retailer
 *  rights), escalation hand-off, snapshot capture. The plan's
 *  bookkeeping feature governs: every seeded/status-derived plan has
 *  it on (trial included — open from day one), so this only refuses
 *  when a platform admin assigns a plan with bookkeeping explicitly
 *  off, or the workspace is suspended. Refusal never deletes or
 *  hides existing records. Suspension additionally revokes staff
 *  sessions, retailer sessions/links (setWorkspaceStatus) and pauses
 *  partner keys + webhook delivery until restored. */
export async function bookkeepingGate(distributorId: number): Promise<WorkspaceGate> {
  const ep = await effectivePlan(distributorId);
  if (ep.status === "suspended") {
    return refused("This workspace is suspended — bookkeeping changes are off. Contact DueMate support.");
  }
  if (ep.plan.features.bookkeeping === false) {
    return refused(
      `Bookkeeping is not included in this workspace's plan (${ep.plan.name}). ` +
        "Existing records stay readable — contact DueMate support to change plans."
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
    // Counted in SQL, not from the owner's 50-row invite list, and
    // counted for direct creation too (v0.23.5): pending invites hold
    // seats, so direct creates cannot walk past the cap around them.
    const row = (await getPool().query(
      "SELECT count(*)::int AS n FROM staff_invites WHERE distributor_id=$1 AND used_at IS NULL AND expires_at > now()",
      [distributorId])).rows[0] as { n: number };
    used += Number(row?.n ?? 0);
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
