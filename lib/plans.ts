// Plan administration (platform admin) + AI provider cost reporting.
//
// Schema is migration 0021: `plans` (versioned; a price/limit change
// is a NEW version row, never an edit — workspaces keep the version
// they were assigned until reassigned), `workspace_plans` (the
// explicit assignment, one per workspace), `plan_assignment_audit`
// (append-only who/why), `provider_rate_cards` (versioned provider
// pricing), `provider_usage_events` (metered AI usage, rate card
// attached at event time).
//
// Boundaries, by design:
// - Pricing is configurable and may stay UNSET (price_minor NULL =
//   "Pricing not yet set"). There is no billing integration, no
//   checkout, no invoice for a plan, and nothing here charges
//   anyone: assignment is a platform-admin entitlement decision.
// - A workspace with no explicit assignment derives its plan from
//   its status (trial -> latest 'trial' plan, otherwise latest
//   'approved' plan), which preserves the pre-plan behaviour
//   exactly: trial caps 20 shops / 100 invoices / 20 AI calls a
//   month, approved unlimited. An explicit assignment overrides the
//   caps/features, but never the approval gate itself: AI calling
//   and bKash links still require an approved (verified) workspace,
//   and suspension overrides every plan.
// - AI cost is reported only from metered usage × a configured rate
//   card. Events with no rate card, unknown token counts, or
//   unknown audio duration are counted as unpriced/unknown — never
//   silently costed as zero — and totals are grouped per currency
//   (cross-currency sums are refused, as in lib/market.ts).

import { getPool, withTx } from "./db.ts";
import { formatTaka } from "./format.ts";

const q = async <T>(sql: string, p: unknown[] = []) =>
  (await getPool().query(sql, p as never[])).rows as T[];
const one = async <T>(sql: string, p: unknown[] = []) => (await q<T>(sql, p))[0] ?? null;
const n = (v: unknown) => Number(v ?? 0);

export const PLAN_FEATURES = [
  "bookkeeping", "retailer_links", "ai_negotiation", "bkash_links",
] as const;
export type PlanFeature = (typeof PLAN_FEATURES)[number];

export interface PlanRow {
  id: number;
  code: string;
  version: number;
  name: string;
  max_shops: number | null;
  max_invoices: number | null;
  max_staff: number | null;
  max_ai_per_month: number | null;
  features: Record<string, boolean>;
  /** Integer minor units (paisa for BDT); null = pricing not set. */
  price_minor: number | null;
  currency: string;
  grace_days: number;
  effective_from: string;
  created_by: string;
}

const PLAN_COLS =
  "id,code,version,name,max_shops,max_invoices,max_staff,max_ai_per_month," +
  "features,price_minor,currency,grace_days,effective_from,created_by";

function normalizePlan(row: any): PlanRow {
  return {
    ...row,
    id: Number(row.id),
    version: Number(row.version),
    max_shops: row.max_shops === null ? null : Number(row.max_shops),
    max_invoices: row.max_invoices === null ? null : Number(row.max_invoices),
    max_staff: row.max_staff === null ? null : Number(row.max_staff),
    max_ai_per_month: row.max_ai_per_month === null ? null : Number(row.max_ai_per_month),
    features: (row.features ?? {}) as Record<string, boolean>,
    price_minor: row.price_minor === null ? null : Number(row.price_minor),
    grace_days: Number(row.grace_days ?? 7),
  };
}

/** "Pricing not yet set" while price_minor is NULL — never a fake 0. */
export function planPriceLabel(plan: Pick<PlanRow, "price_minor" | "currency">): string {
  if (plan.price_minor === null || plan.price_minor === undefined) return "Pricing not yet set";
  const major = plan.price_minor / 100;
  if (plan.currency === "BDT") {
    // Whole taka through the shared formatter; paisa shown as .NN.
    const whole = Math.trunc(major);
    const paisa = Math.round((major - whole) * 100);
    return `${formatTaka(whole)}${paisa ? `.${String(paisa).padStart(2, "0")}` : ""}/month`;
  }
  const amount = Number.isInteger(major) ? String(major) : major.toFixed(2);
  return `${amount} ${plan.currency}/month`;
}

// --- Validation ---------------------------------------------------------

function optLimit(v: unknown, field: string): number | null {
  if (v === null || v === undefined || v === "") return null;
  const num = Number(v);
  if (!Number.isInteger(num) || num < 0 || num > 1_000_000) {
    throw new PlanAdminError(`${field} must be a whole number between 0 and 1000000, or empty for unlimited`);
  }
  return num;
}

export class PlanAdminError extends Error {
  readonly status: number;
  constructor(message: string, status = 400) {
    super(message);
    this.status = status;
  }
}

function validateFeatures(input: Record<string, unknown> | undefined): Record<string, boolean> {
  const features: Record<string, boolean> = {
    bookkeeping: true, retailer_links: true, ai_negotiation: false, bkash_links: false,
  };
  for (const [k, v] of Object.entries(input ?? {})) {
    if (!(PLAN_FEATURES as readonly string[]).includes(k)) {
      throw new PlanAdminError(`unknown plan feature: ${k} (known: ${PLAN_FEATURES.join(", ")})`);
    }
    if (typeof v !== "boolean") throw new PlanAdminError(`feature ${k} must be true or false`);
    features[k] = v;
  }
  return features;
}

// --- Plan catalogue -------------------------------------------------------

/** Latest version of every plan code, with its version count. */
export async function listPlans(): Promise<(PlanRow & { versions: number })[]> {
  const rows = await q<any>(
    `SELECT ${PLAN_COLS.split(",").map((c) => `p.${c}`).join(",")},
            (SELECT count(*)::int FROM plans WHERE code = p.code) versions
     FROM plans p
     WHERE p.version = (SELECT max(version) FROM plans WHERE code = p.code)
     ORDER BY p.code`
  );
  return rows.map((r) => ({ ...normalizePlan(r), versions: Number(r.versions) }));
}

export async function getPlanById(planId: number): Promise<PlanRow | null> {
  const row = await one<any>(`SELECT ${PLAN_COLS} FROM plans WHERE id=$1`, [planId]);
  return row ? normalizePlan(row) : null;
}

export async function latestPlanByCode(code: string): Promise<PlanRow | null> {
  const row = await one<any>(
    `SELECT ${PLAN_COLS} FROM plans WHERE code=$1 ORDER BY version DESC LIMIT 1`, [code]);
  return row ? normalizePlan(row) : null;
}

/** Create the next version of a plan code (or version 1 of a new
 *  code). Existing assignments keep pointing at their version;
 *  status-derived workspaces pick the new version up immediately
 *  for 'trial'/'approved'. Price may stay unset (null). */
export async function createPlanVersion(input: {
  code: string;
  name: string;
  maxShops?: number | null;
  maxInvoices?: number | null;
  maxStaff?: number | null;
  maxAiPerMonth?: number | null;
  features?: Record<string, unknown>;
  priceMinor?: number | null;
  currency?: string;
  graceDays?: number;
  createdBy: string;
}): Promise<PlanRow> {
  const code = String(input.code ?? "").trim().toLowerCase();
  if (!/^[a-z][a-z0-9_-]{1,40}$/.test(code)) {
    throw new PlanAdminError("plan code must be lowercase letters, digits, - or _ (2-41 chars)");
  }
  const name = String(input.name ?? "").trim();
  if (!name || name.length > 80) throw new PlanAdminError("plan name is required (max 80 chars)");
  const currency = String(input.currency ?? "BDT").trim().toUpperCase();
  if (!/^[A-Z]{3}$/.test(currency)) throw new PlanAdminError("currency must be a 3-letter code");
  const graceDays = input.graceDays === undefined ? 7 : Number(input.graceDays);
  if (!Number.isInteger(graceDays) || graceDays < 0 || graceDays > 90) {
    throw new PlanAdminError("graceDays must be a whole number between 0 and 90");
  }
  const priceMinor = optLimit(input.priceMinor, "priceMinor");
  const features = validateFeatures(input.features);
  return withTx(async (client) => {
    await client.query("SELECT pg_advisory_xact_lock(hashtext($1))", [`duemate:plan:${code}`]);
    const next = Number((await client.query(
      "SELECT coalesce(max(version),0)+1 v FROM plans WHERE code=$1", [code])).rows[0].v);
    const row = (await client.query(
      `INSERT INTO plans(code,version,name,max_shops,max_invoices,max_staff,max_ai_per_month,
         features,price_minor,currency,grace_days,created_by)
       VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) RETURNING ${PLAN_COLS}`,
      [code, next, name, optLimit(input.maxShops, "maxShops"),
       optLimit(input.maxInvoices, "maxInvoices"), optLimit(input.maxStaff, "maxStaff"),
       optLimit(input.maxAiPerMonth, "maxAiPerMonth"), JSON.stringify(features),
       priceMinor, currency, graceDays, input.createdBy]
    )).rows[0];
    return normalizePlan(row);
  });
}

// --- Assignment -----------------------------------------------------------

export interface EffectivePlan {
  plan: PlanRow;
  /** 'assigned' = explicit workspace_plans row; 'status' = derived
   *  from trial/approved status; 'fallback' = built-in constants
   *  (plan tables/rows missing, e.g. pre-0021 database). */
  source: "assigned" | "status" | "fallback";
  status: "trial" | "approved" | "suspended";
  trialEndsAt: string | null;
  assignedAt: string | null;
  assignedBy: string | null;
}

function fallbackPlan(status: string): PlanRow {
  const trial = status === "trial";
  return {
    id: 0, code: trial ? "trial" : "approved", version: 0,
    name: trial ? "Trial" : "Approved (pricing not set)",
    max_shops: trial ? 20 : null, max_invoices: trial ? 100 : null,
    max_staff: null, max_ai_per_month: trial ? 20 : null,
    features: { bookkeeping: true, retailer_links: true, ai_negotiation: !trial, bkash_links: !trial },
    price_minor: null, currency: "BDT", grace_days: 7,
    effective_from: "", created_by: "fallback",
  };
}

/** The plan whose caps/features govern this workspace right now. */
export async function effectivePlan(distributorId: number): Promise<EffectivePlan> {
  const ws = await one<any>(
    "SELECT status,trial_ends_at FROM distributors WHERE id=$1", [distributorId]);
  const status = ws?.status === "trial" || ws?.status === "suspended" ? ws.status : "approved";
  const trialEndsAt = ws?.trial_ends_at ? new Date(ws.trial_ends_at).toISOString() : null;
  try {
    const assigned = await one<any>(
      `SELECT ${PLAN_COLS.split(",").map((c) => `p.${c}`).join(",")},
              wp.assigned_at, wp.assigned_by, wp.trial_ends_at AS wp_trial_ends_at
       FROM workspace_plans wp JOIN plans p ON p.id = wp.plan_id
       WHERE wp.distributor_id=$1`, [distributorId]);
    if (assigned) {
      return {
        plan: normalizePlan(assigned), source: "assigned", status,
        trialEndsAt: assigned.wp_trial_ends_at
          ? new Date(assigned.wp_trial_ends_at).toISOString() : trialEndsAt,
        assignedAt: assigned.assigned_at ? new Date(assigned.assigned_at).toISOString() : null,
        assignedBy: assigned.assigned_by ?? null,
      };
    }
    const derived = await latestPlanByCode(status === "trial" ? "trial" : "approved");
    if (derived) {
      return { plan: derived, source: "status", status, trialEndsAt, assignedAt: null, assignedBy: null };
    }
  } catch (e) {
    // Pre-0021 database: plan tables do not exist yet. Entitlement
    // falls back to the status constants rather than failing open
    // or closed differently from the old behaviour.
    if ((e as { code?: string })?.code !== "42P01") throw e;
  }
  return { plan: fallbackPlan(status), source: "fallback", status, trialEndsAt, assignedAt: null, assignedBy: null };
}

/** Assign a plan version to a workspace (platform-admin action).
 *  Transactional with its audit row; reassigning records the old
 *  plan. There is deliberately no unassign: assign the 'trial' or
 *  'approved' plan to return a workspace to status-like terms, so
 *  the audit trail always names the governing plan. */
export async function assignPlan(input: {
  distributorId: number;
  planId?: number;
  planCode?: string;
  actor: string;
  reason?: string;
  trialEndsAt?: string | null;
}): Promise<EffectivePlan> {
  const plan = input.planId
    ? await getPlanById(Number(input.planId))
    : input.planCode
      ? await latestPlanByCode(String(input.planCode).trim().toLowerCase())
      : null;
  if (!plan) throw new PlanAdminError("plan not found — pass planId or an existing planCode", 404);
  const reason = String(input.reason ?? "").trim().slice(0, 500);
  await withTx(async (client) => {
    const ws = (await client.query(
      "SELECT id,trial_ends_at FROM distributors WHERE id=$1 FOR UPDATE", [input.distributorId])).rows[0];
    if (!ws) throw new PlanAdminError("workspace not found", 404);
    const old = (await client.query(
      "SELECT plan_id FROM workspace_plans WHERE distributor_id=$1", [input.distributorId])).rows[0];
    const trialEndsAt = input.trialEndsAt !== undefined ? input.trialEndsAt : ws.trial_ends_at;
    await client.query(
      `INSERT INTO workspace_plans(distributor_id,plan_id,assigned_at,assigned_by,trial_ends_at)
       VALUES($1,$2,now(),$3,$4)
       ON CONFLICT(distributor_id) DO UPDATE
         SET plan_id=EXCLUDED.plan_id, assigned_at=now(),
             assigned_by=EXCLUDED.assigned_by, trial_ends_at=EXCLUDED.trial_ends_at`,
      [input.distributorId, plan.id, input.actor, trialEndsAt]);
    await client.query(
      `INSERT INTO plan_assignment_audit(distributor_id,old_plan_id,new_plan_id,actor,reason)
       VALUES($1,$2,$3,$4,$5)`,
      [input.distributorId, old?.plan_id ?? null, plan.id, input.actor, reason]);
  });
  return effectivePlan(input.distributorId);
}

export async function planAssignmentHistory(distributorId: number) {
  const rows = await q<any>(
    `SELECT a.id,a.old_plan_id,a.new_plan_id,a.actor,a.reason,a.created_at,
            np.code AS new_code, np.version AS new_version, np.name AS new_name,
            op.code AS old_code, op.version AS old_version
     FROM plan_assignment_audit a
     JOIN plans np ON np.id = a.new_plan_id
     LEFT JOIN plans op ON op.id = a.old_plan_id
     WHERE a.distributor_id=$1 ORDER BY a.id DESC LIMIT 100`, [distributorId]);
  return rows.map((r) => ({
    id: Number(r.id),
    oldPlan: r.old_plan_id ? { id: Number(r.old_plan_id), code: r.old_code, version: Number(r.old_version) } : null,
    newPlan: { id: Number(r.new_plan_id), code: r.new_code, version: Number(r.new_version), name: r.new_name },
    actor: r.actor, reason: r.reason,
    createdAt: r.created_at ? new Date(r.created_at).toISOString() : null,
  }));
}

// --- Provider rate cards + AI cost reporting ------------------------------

export interface RateCardRow {
  id: number; provider: string; model: string; version: number;
  currency: string; source: string;
  input_per_million_minor: number | null;
  output_per_million_minor: number | null;
  audio_per_hour_minor: number | null;
  effective_from: string; created_by: string;
}

export async function listRateCards(): Promise<RateCardRow[]> {
  const rows = await q<any>(
    `SELECT * FROM provider_rate_cards rc
     WHERE rc.version = (SELECT max(version) FROM provider_rate_cards
                         WHERE provider=rc.provider AND model=rc.model)
     ORDER BY provider, model`);
  return rows.map((r) => ({
    ...r, id: Number(r.id), version: Number(r.version),
    input_per_million_minor: r.input_per_million_minor === null ? null : Number(r.input_per_million_minor),
    output_per_million_minor: r.output_per_million_minor === null ? null : Number(r.output_per_million_minor),
    audio_per_hour_minor: r.audio_per_hour_minor === null ? null : Number(r.audio_per_hour_minor),
  }));
}

/** Configure provider pricing as a new rate-card version. Rates are
 *  integer minor units; leave a component null when the provider
 *  does not price it that way (events needing it stay unpriced).
 *  `source` records where the numbers came from (provider price
 *  page + date) — rates are operator-entered facts, never invented
 *  by the app. Applies to usage recorded from now on; earlier
 *  events keep the card (or absence) they were recorded with. */
export async function createRateCard(input: {
  provider: string; model: string; currency?: string; source: string;
  inputPerMillionMinor?: number | null;
  outputPerMillionMinor?: number | null;
  audioPerHourMinor?: number | null;
  createdBy: string;
}): Promise<RateCardRow> {
  const provider = String(input.provider ?? "").trim().toLowerCase();
  const model = String(input.model ?? "").trim();
  const source = String(input.source ?? "").trim();
  if (!provider || provider.length > 60) throw new PlanAdminError("provider is required");
  if (!model || model.length > 120) throw new PlanAdminError("model is required");
  if (source.length < 5 || source.length > 300) {
    throw new PlanAdminError("source is required (where these rates came from, 5-300 chars)");
  }
  const currency = String(input.currency ?? "USD").trim().toUpperCase();
  if (!/^[A-Z]{3}$/.test(currency)) throw new PlanAdminError("currency must be a 3-letter code");
  const rates = {
    input: optLimit(input.inputPerMillionMinor, "inputPerMillionMinor"),
    output: optLimit(input.outputPerMillionMinor, "outputPerMillionMinor"),
    audio: optLimit(input.audioPerHourMinor, "audioPerHourMinor"),
  };
  if (rates.input === null && rates.output === null && rates.audio === null) {
    throw new PlanAdminError("at least one rate component is required");
  }
  return withTx(async (client) => {
    await client.query("SELECT pg_advisory_xact_lock(hashtext($1))",
      [`duemate:rate:${provider}:${model}`]);
    const next = Number((await client.query(
      "SELECT coalesce(max(version),0)+1 v FROM provider_rate_cards WHERE provider=$1 AND model=$2",
      [provider, model])).rows[0].v);
    const row = (await client.query(
      `INSERT INTO provider_rate_cards(provider,model,version,currency,source,
         input_per_million_minor,output_per_million_minor,audio_per_hour_minor,created_by)
       VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING *`,
      [provider, model, next, currency, source, rates.input, rates.output, rates.audio, input.createdBy]
    )).rows[0];
    return {
      ...row, id: Number(row.id), version: Number(row.version),
      input_per_million_minor: row.input_per_million_minor === null ? null : Number(row.input_per_million_minor),
      output_per_million_minor: row.output_per_million_minor === null ? null : Number(row.output_per_million_minor),
      audio_per_hour_minor: row.audio_per_hour_minor === null ? null : Number(row.audio_per_hour_minor),
    };
  });
}

export interface AiCostReport {
  distributorId: number | null;
  from: string | null;
  to: string | null;
  totalEvents: number;
  successfulEvents: number;
  failedEvents: number;
  /** Events fully costed from metered usage × a rate card. */
  pricedEvents: number;
  /** Events that cannot be costed (no rate card, unknown tokens or
   *  audio, or a missing rate component). Never costed as zero. */
  unpricedEvents: number;
  /** Known-free usage (gTTS speech synthesis: no provider charge). */
  knownFreeEvents: number;
  unknownTokenEvents: number;
  unknownAudioEvents: number;
  /** True only when every non-free event is priced. */
  complete: boolean;
  /** Priced cost per currency, integer minor units. No cross-
   *  currency total is ever produced. */
  totalsByCurrency: { currency: string; costMinor: number }[];
  byProviderModel: {
    provider: string; model: string; requestType: string;
    events: number; pricedEvents: number; unpricedEvents: number;
    inputTokens: number | null; outputTokens: number | null;
    audioSeconds: number | null; currency: string | null; costMinor: number | null;
  }[];
  note: string;
}

// An event is priced when its rate card prices every component the
// event actually consumed. A zero-token component needs no rate.
const PRICED_SQL = `(
  rc.id IS NOT NULL AND (
    (e.request_type = 'chat'
      AND e.input_tokens IS NOT NULL AND e.output_tokens IS NOT NULL
      AND (e.input_tokens = 0 OR rc.input_per_million_minor IS NOT NULL)
      AND (e.output_tokens = 0 OR rc.output_per_million_minor IS NOT NULL))
    OR
    (e.request_type = 'asr'
      AND e.audio_seconds IS NOT NULL
      AND (e.audio_seconds = 0 OR rc.audio_per_hour_minor IS NOT NULL))
  ))`;
const COST_SQL = `(
  CASE WHEN e.request_type = 'chat' THEN
    coalesce(e.input_tokens,0) * coalesce(rc.input_per_million_minor,0) / 1000000.0
    + coalesce(e.output_tokens,0) * coalesce(rc.output_per_million_minor,0) / 1000000.0
  WHEN e.request_type = 'asr' THEN
    coalesce(e.audio_seconds,0) / 3600.0 * coalesce(rc.audio_per_hour_minor,0)
  ELSE 0 END)`;
const KNOWN_FREE_SQL = `(e.provider = 'gtts')`;

/** AI provider cost + completeness for one workspace, or platform-
 *  wide when distributorId is null (platform-admin reporting). */
export async function aiCostReport(opts: {
  distributorId?: number | null;
  from?: string | null;
  to?: string | null;
} = {}): Promise<AiCostReport> {
  const distributorId = opts.distributorId ?? null;
  const from = opts.from ?? null;
  const to = opts.to ?? null;
  const params = [distributorId, from, to];
  const where = `($1::int IS NULL OR e.distributor_id = $1)
    AND ($2::timestamptz IS NULL OR e.created_at >= $2)
    AND ($3::timestamptz IS NULL OR e.created_at < $3)`;
  const agg = await one<any>(
    `SELECT count(*)::int total,
       count(*) FILTER (WHERE e.success)::int successful,
       count(*) FILTER (WHERE NOT e.success)::int failed,
       count(*) FILTER (WHERE ${PRICED_SQL})::int priced,
       count(*) FILTER (WHERE ${KNOWN_FREE_SQL})::int known_free,
       count(*) FILTER (WHERE e.request_type='chat'
         AND (e.input_tokens IS NULL OR e.output_tokens IS NULL))::int unknown_tokens,
       count(*) FILTER (WHERE e.request_type='asr' AND e.audio_seconds IS NULL)::int unknown_audio
     FROM provider_usage_events e
     LEFT JOIN provider_rate_cards rc ON rc.id = e.rate_card_id
     WHERE ${where}`, params);
  const totals = await q<any>(
    `SELECT rc.currency, sum(${COST_SQL}) cost
     FROM provider_usage_events e
     JOIN provider_rate_cards rc ON rc.id = e.rate_card_id
     WHERE ${where} AND ${PRICED_SQL}
     GROUP BY rc.currency ORDER BY rc.currency`, params);
  const breakdown = await q<any>(
    `SELECT e.provider, e.model, e.request_type,
       count(*)::int events,
       count(*) FILTER (WHERE ${PRICED_SQL})::int priced,
       sum(e.input_tokens) input_tokens, sum(e.output_tokens) output_tokens,
       sum(e.audio_seconds) audio_seconds,
       max(rc.currency) currency,
       sum(${COST_SQL}) FILTER (WHERE ${PRICED_SQL}) cost
     FROM provider_usage_events e
     LEFT JOIN provider_rate_cards rc ON rc.id = e.rate_card_id
     WHERE ${where}
     GROUP BY e.provider, e.model, e.request_type
     ORDER BY e.provider, e.model, e.request_type`, params);
  const total = n(agg?.total), priced = n(agg?.priced), knownFree = n(agg?.known_free);
  const unpriced = total - priced - knownFree;
  return {
    distributorId, from, to,
    totalEvents: total,
    successfulEvents: n(agg?.successful),
    failedEvents: n(agg?.failed),
    pricedEvents: priced,
    unpricedEvents: unpriced,
    knownFreeEvents: knownFree,
    unknownTokenEvents: n(agg?.unknown_tokens),
    unknownAudioEvents: n(agg?.unknown_audio),
    complete: unpriced === 0,
    totalsByCurrency: totals.map((t) => ({
      currency: t.currency, costMinor: Math.round(Number(t.cost ?? 0)),
    })),
    byProviderModel: breakdown.map((r) => {
      const free = r.provider === "gtts";
      return {
        provider: r.provider, model: r.model, requestType: r.request_type,
        events: n(r.events), pricedEvents: n(r.priced),
        unpricedEvents: free ? 0 : n(r.events) - n(r.priced),
        inputTokens: r.input_tokens === null ? null : Number(r.input_tokens),
        outputTokens: r.output_tokens === null ? null : Number(r.output_tokens),
        audioSeconds: r.audio_seconds === null ? null : Number(r.audio_seconds),
        currency: free ? null : r.currency ?? null,
        costMinor: free ? 0 : r.cost === null ? null : Math.round(Number(r.cost)),
      };
    }),
    note: unpriced === 0
      ? "Every metered AI event in scope is priced from a configured rate card (gTTS synthesis is known-free). Telephony (Twilio) and local OCR are not AI provider usage and are excluded."
      : `${unpriced} event(s) cannot be costed yet (no rate card configured at event time, unknown token counts, or unknown audio duration) and are excluded from the totals — the totals understate true provider cost until rate cards are configured. Telephony (Twilio) and local OCR are excluded.`,
  };
}

/** Effective plan summary for many workspaces in two queries —
 *  the platform console list. Keyed by distributor id. */
export async function effectivePlanSummaries(
  distributorIds: number[]
): Promise<Map<number, { code: string; name: string; version: number; source: string; priceLabel: string }>> {
  const out = new Map<number, { code: string; name: string; version: number; source: string; priceLabel: string }>();
  if (!distributorIds.length) return out;
  try {
    const [assigned, derived] = await Promise.all([
      q<any>(
        `SELECT wp.distributor_id, p.code, p.name, p.version, p.price_minor, p.currency
         FROM workspace_plans wp JOIN plans p ON p.id = wp.plan_id
         WHERE wp.distributor_id = ANY($1::int[])`, [distributorIds]),
      listPlans(),
    ]);
    const byCode = new Map(derived.map((p) => [p.code, p]));
    const assignedBy = new Map(assigned.map((r) => [Number(r.distributor_id), r]));
    const statuses = await q<any>(
      "SELECT id,status FROM distributors WHERE id = ANY($1::int[])", [distributorIds]);
    for (const ws of statuses) {
      const id = Number(ws.id);
      const a = assignedBy.get(id);
      if (a) {
        out.set(id, {
          code: a.code, name: a.name, version: Number(a.version), source: "assigned",
          priceLabel: planPriceLabel({ price_minor: a.price_minor === null ? null : Number(a.price_minor), currency: a.currency }),
        });
      } else {
        const plan = byCode.get(ws.status === "trial" ? "trial" : "approved") ?? fallbackPlan(ws.status);
        out.set(id, {
          code: plan.code, name: plan.name, version: plan.version, source: "status",
          priceLabel: planPriceLabel(plan),
        });
      }
    }
  } catch (e) {
    if ((e as { code?: string })?.code !== "42P01") throw e;
    for (const id of distributorIds) {
      const plan = fallbackPlan("approved");
      out.set(id, { code: plan.code, name: plan.name, version: 0, source: "fallback", priceLabel: planPriceLabel(plan) });
    }
  }
  return out;
}
