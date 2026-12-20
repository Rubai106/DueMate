// Impact framework (v0.23.0 follow-up): measured outcomes with their
// definitions attached, so a number can never travel without the
// formula, period, source and limitations that produced it.
//
// Every metric is computed from canonical records of ONE workspace.
// Demo data is excluded two ways: (1) payment-based metrics only ever
// count environment = 'operational' rows, so demo/sandbox/simulation
// payments cannot enter them even in a disposable database; and
// (2) when the whole dataset is a disposable demo (or the workspace
// is exactly the demo seed), measured values are suppressed entirely
// and only the definitions are shown — synthetic records must never
// be presented as operational performance.
//
// These are outcomes, not causation: nothing here claims DueMate
// caused a change, and no improvement percentage is computed without
// a valid comparison period (which this module deliberately does not
// invent). A rate with a zero denominator is null ("not measured"),
// never 0%.

import { getPool, isDemoSeedData, isDisposableDemo, isSampleWorkspace } from "./db.ts";

export interface ImpactMetricDefinition {
  key: string;
  label: string;
  /** Plain-language formula. */
  formula: string;
  numerator: string;
  /** Null for plain totals, where a denominator would be invented. */
  denominator: string | null;
  period: string;
  /** Canonical tables / views read. */
  source: string;
  exclusions: string;
  limitations: string;
  unit: "percent" | "taka" | "count" | "days";
}

/** Contact event types that pass through a policy/gate decision
 *  (evaluateCollectionPolicy channels, plus the phone call gate which
 *  records the same phone_call/auto_call blocked rows). Everything
 *  else in contact_events is a protective/evidence record that was
 *  never policy-gated — contact_withdrawn, human_help,
 *  follow_up_blocked (negotiation stopped by retailer intent) and
 *  sr_visit (a visit that already happened, recorded as evidence and
 *  never blocked) — and must not enter the policy-block rate on
 *  either side. Shared with the business dashboard impactReport so
 *  both surfaces count "blocked by policy" identically. */
export const POLICY_GATED_EVENT_TYPES = [
  "phone_call", "auto_call", "retailer_link", "sr_retailer_link",
  "browser_negotiation", "follow_up",
] as const;
/** Outcomes a gated attempt can carry. 'unreached' was allowed by
 *  policy, then re-marked when the retailer was never reached — it
 *  was still a gated attempt, so it stays in the denominator. */
export const POLICY_GATED_OUTCOMES = ["allowed", "blocked", "unreached"] as const;

export const IMPACT_PERIOD_LABEL =
  "Chosen period (Dhaka dates, inclusive); current-state metrics say “as of today” instead.";

export const IMPACT_METRICS: ImpactMetricDefinition[] = [
  {
    key: "promise_kept_rate",
    label: "Promises kept",
    formula: "kept promises ÷ decided promises (kept + broken) × 100",
    numerator: "Promises with status KEPT and promised_date in the period",
    denominator: "Promises KEPT or BROKEN with promised_date in the period (expired-unpaid promises count as broken)",
    period: IMPACT_PERIOD_LABEL,
    source: "promises joined to invoices of this workspace",
    exclusions: "Still-open (LOCKED) promises are excluded from both sides — undecided is not kept or broken.",
    limitations: "A promise is marked kept by the collection flow, not by bank settlement; small counts swing the rate.",
    unit: "percent",
  },
  {
    key: "verified_received",
    label: "Verified money received",
    formula: "Sum of verified allocated payments with paid_at in the period",
    numerator: "Taka in allocated_payments (matched, operational environment) for this workspace's invoices",
    denominator: null,
    period: IMPACT_PERIOD_LABEL,
    source: "allocated_payments view joined to invoices",
    exclusions: "Pending/unconfirmed cash, promises, credit notes, reversed allocations and every non-operational environment (sample, sandbox, simulation, legacy-review) are excluded.",
    limitations: "paid_at is the recorded payment date; cash confirmed late is counted on its recorded date, not the confirmation date.",
    unit: "taka",
  },
  {
    key: "balance_confirmation_rate",
    label: "Invoices issued and confirmed in the period",
    formula: "invoices issued in the period with a retailer confirmation in the period ÷ invoices issued in the period × 100",
    numerator: "Invoices created in the period that have at least one confirmations row also created in the period",
    denominator: "Invoices created in the period (the same cohort the numerator is drawn from)",
    period: IMPACT_PERIOD_LABEL,
    source: "confirmations, invoices",
    exclusions: "Confirmations of invoices issued before the period, and period invoices confirmed after the period ends, count on neither side.",
    limitations: "Same cohort and same period on both sides, so the rate is a true share and can never exceed 100%; invoices confirmed late (after the period) lower it even though the retailer did eventually confirm.",
    unit: "percent",
  },
  {
    key: "dispute_rate",
    label: "Disputes opened per invoice issued",
    formula: "disputes opened in the period ÷ invoices issued in the period × 100",
    numerator: "Disputes created in the period on this workspace's invoices",
    denominator: "Invoices created in the period",
    period: IMPACT_PERIOD_LABEL,
    source: "disputes, invoices",
    exclusions: "None beyond the workspace scope.",
    limitations: "Disputes usually concern older invoices, so this is a workload ratio, not the share of invoices that were ever disputed.",
    unit: "percent",
  },
  {
    key: "dispute_resolved_share",
    label: "Period disputes now resolved",
    formula: "disputes opened in the period with status RESOLVED today ÷ disputes opened in the period × 100",
    numerator: "Period disputes whose current status is RESOLVED",
    denominator: "Disputes created in the period",
    period: IMPACT_PERIOD_LABEL,
    source: "disputes",
    exclusions: "None beyond the workspace scope.",
    limitations: "Current status of the period cohort, whenever resolution happened; how long resolution took is the separate metric below.",
    unit: "percent",
  },
  {
    key: "dispute_resolution_time",
    label: "Median dispute resolution time",
    formula: "median of (resolved_at − created_at) in days, over period disputes resolved with a known resolved_at",
    numerator: "Period disputes now RESOLVED whose resolved_at is recorded (the coverage behind the median)",
    denominator: "Period disputes now RESOLVED (numerator ÷ denominator is the known-time coverage)",
    period: IMPACT_PERIOD_LABEL,
    source: "disputes (created_at, resolved_at)",
    exclusions: "Resolved disputes with no recorded resolved_at — legacy rows resolved before migration 0023 whose resolution moment could not be proven from the invoice audit trail — are excluded from the median, never estimated.",
    limitations: "Unknown when no period dispute has a recorded resolved_at: shown as not measured, never as zero days. A median over few disputes, or over only the provable legacy subset, may not represent all resolutions.",
    unit: "days",
  },
  {
    key: "pending_cash_now",
    label: "Cash waiting for owner check",
    formula: "Sum (and count) of cash payments recorded but not yet owner-confirmed, as of today",
    numerator: "Unmatched CASH payments with no allocation reversal, on this workspace's invoices",
    denominator: null,
    period: "As of today (current state, not the chosen period).",
    source: "payments joined to invoices; allocation_reversals checked for exclusion",
    exclusions: "Reversed payments and non-cash sources are excluded; pending cash is never counted as received.",
    limitations: "A snapshot: it falls as the owner confirms cash and says nothing about how long each item has waited.",
    unit: "taka",
  },
  {
    key: "credit_note_approval_rate",
    label: "Credit notes approved",
    formula: "approved credit notes ÷ decided credit notes (approved + rejected) × 100, by decision date",
    numerator: "invoice_adjustments approved with decided_at in the period",
    denominator: "invoice_adjustments approved or rejected with decided_at in the period",
    period: IMPACT_PERIOD_LABEL,
    source: "invoice_adjustments",
    exclusions: "Draft, submitted and withdrawn notes are excluded — undecided is not decided.",
    limitations: "Counts notes, not taka; one large return and one small discount weigh the same.",
    unit: "percent",
  },
  {
    key: "reversal_rate",
    label: "Allocations reversed",
    formula: "allocation reversals in the period ÷ verified payments paid in the period × 100",
    numerator: "allocation_reversals created in the period on this workspace's invoices",
    denominator: "Verified allocated operational payments with paid_at in the period (count)",
    period: IMPACT_PERIOD_LABEL,
    source: "allocation_reversals, allocated_payments",
    exclusions: "Historical-review reversals handled through their own case flow are not in allocation_reversals and are not counted here.",
    limitations: "A reversal in the period may undo a payment from an earlier period, so this is an activity ratio, not an error rate for period payments.",
    unit: "percent",
  },
  {
    key: "contact_policy_block_rate",
    label: "Follow-ups blocked by collection policy",
    formula: "policy-blocked attempts ÷ policy-gated attempts in the period × 100",
    numerator: "Policy-gated contact attempts (phone/auto call, retailer link, browser negotiation, follow-up) with outcome 'blocked' in the period",
    denominator: "Policy-gated contact attempts in the period with outcome allowed, blocked or unreached (unreached was allowed, then never reached the retailer)",
    period: IMPACT_PERIOD_LABEL,
    source: "contact_events",
    exclusions: "Records that never went through a policy decision are excluded from both sides: contact withdrawals, human-help routing, negotiations stopped by retailer intent (follow_up_blocked), and SR visits recorded after they happened.",
    limitations: "Measures the safeguard firing, not retailer harm avoided; a high rate can mean over-eager follow-up attempts rather than good outcomes.",
    unit: "percent",
  },
  {
    key: "field_visit_review_rate",
    label: "Field visits reviewed",
    formula: "field visits with a review stamp ÷ field visits recorded in the period × 100",
    numerator: "field_visits created in the period with reviewed_at set",
    denominator: "field_visits created in the period",
    period: IMPACT_PERIOD_LABEL,
    source: "field_visits",
    exclusions: "None beyond the workspace scope.",
    limitations: "Review is an owner/accountant stamp; it shows the record was looked at, not that the proposed amount was agreed by the retailer.",
    unit: "percent",
  },
  {
    key: "overdue_outstanding_now",
    label: "Overdue amount still owed",
    formula: "Sum of collectible balance for OPEN invoices past their due date with no human-help hold, as of today — the same overdue figure as Today",
    numerator: "invoice_financial_state collectible where status OPEN, due_date before today (Dhaka), and no open human-help escalation",
    denominator: null,
    period: "As of today (current state, not the chosen period).",
    source: "invoice_financial_state view joined to shops of this workspace",
    exclusions: "Disputed, historical-review and human-help-held invoices are excluded (collection paused, not chased as ordinary debt); pending cash and pending credit notes are not subtracted.",
    limitations: "A snapshot of recorded debt; it cannot see payments made outside DueMate and never recorded.",
    unit: "taka",
  },
];

/** Raw measured counts, one field per numerator/denominator above. */
export interface ImpactCounts {
  promisesKept: number;
  promisesDecided: number;
  verifiedReceived: number;
  confirmedInvoices: number;
  invoicesIssued: number;
  disputesOpened: number;
  disputesResolved: number;
  /** Period disputes resolved with a recorded resolved_at. */
  disputesResolvedKnownTime: number;
  /** Median created→resolved days over those; null = unknown. */
  disputeResolutionMedianDays: number | null;
  pendingCash: number;
  pendingCashCount: number;
  creditNotesApproved: number;
  creditNotesDecided: number;
  reversals: number;
  verifiedPayments: number;
  contactBlocked: number;
  /** Policy-gated attempts only (see POLICY_GATED_EVENT_TYPES). */
  contactPolicyGated: number;
  fieldVisitsReviewed: number;
  fieldVisits: number;
  overdueOutstanding: number;
  overdueInvoices: number;
}

export interface ImpactMetricValue {
  definition: ImpactMetricDefinition;
  numerator: number;
  denominator: number | null;
  /** Percent (one decimal; cohort shares are 0–100 by construction,
   *  activity ratios may exceed 100), median days, or the taka/count
   *  total. Null when not measured (zero denominator, or a resolution
   *  time no record can prove). */
  value: number | null;
  /** Extra plain-language context, e.g. the count behind a total. */
  note: string | null;
}

const rate = (num: number, den: number): number | null =>
  den > 0 ? Math.round((num / den) * 1000) / 10 : null;

/** Pure: turn measured counts into metric values with definitions. */
export function computeImpactMetrics(counts: ImpactCounts): ImpactMetricValue[] {
  const byKey: Record<string, Omit<ImpactMetricValue, "definition">> = {
    promise_kept_rate: {
      numerator: counts.promisesKept, denominator: counts.promisesDecided,
      value: rate(counts.promisesKept, counts.promisesDecided), note: null,
    },
    verified_received: {
      numerator: counts.verifiedReceived, denominator: null,
      value: counts.verifiedReceived,
      note: `${counts.verifiedPayments} verified payment(s) in the period.`,
    },
    balance_confirmation_rate: {
      numerator: counts.confirmedInvoices, denominator: counts.invoicesIssued,
      value: rate(counts.confirmedInvoices, counts.invoicesIssued), note: null,
    },
    dispute_rate: {
      numerator: counts.disputesOpened, denominator: counts.invoicesIssued,
      value: rate(counts.disputesOpened, counts.invoicesIssued), note: null,
    },
    dispute_resolved_share: {
      numerator: counts.disputesResolved, denominator: counts.disputesOpened,
      value: rate(counts.disputesResolved, counts.disputesOpened), note: null,
    },
    dispute_resolution_time: {
      numerator: counts.disputesResolvedKnownTime, denominator: counts.disputesResolved,
      // Honest unknown: no recorded resolved_at in the cohort means
      // the median does not exist — null, never 0 days.
      value: counts.disputesResolvedKnownTime > 0 ? counts.disputeResolutionMedianDays : null,
      note: counts.disputesResolved === 0
        ? "No period disputes are resolved yet."
        : counts.disputesResolvedKnownTime === 0
          ? `Resolution time unknown for all ${counts.disputesResolved} resolved period dispute(s) — no resolved_at recorded.`
          : `Median over ${counts.disputesResolvedKnownTime} of ${counts.disputesResolved} resolved period dispute(s) with a recorded resolved_at.`,
    },
    pending_cash_now: {
      numerator: counts.pendingCash, denominator: null,
      value: counts.pendingCash,
      note: `${counts.pendingCashCount} cash payment(s) waiting.`,
    },
    credit_note_approval_rate: {
      numerator: counts.creditNotesApproved, denominator: counts.creditNotesDecided,
      value: rate(counts.creditNotesApproved, counts.creditNotesDecided), note: null,
    },
    reversal_rate: {
      numerator: counts.reversals, denominator: counts.verifiedPayments,
      value: rate(counts.reversals, counts.verifiedPayments), note: null,
    },
    contact_policy_block_rate: {
      numerator: counts.contactBlocked, denominator: counts.contactPolicyGated,
      value: rate(counts.contactBlocked, counts.contactPolicyGated), note: null,
    },
    field_visit_review_rate: {
      numerator: counts.fieldVisitsReviewed, denominator: counts.fieldVisits,
      value: rate(counts.fieldVisitsReviewed, counts.fieldVisits), note: null,
    },
    overdue_outstanding_now: {
      numerator: counts.overdueOutstanding, denominator: null,
      value: counts.overdueOutstanding,
      note: `${counts.overdueInvoices} overdue open invoice(s).`,
    },
  };
  return IMPACT_METRICS.map((definition) => ({
    definition,
    ...(byKey[definition.key] ?? { numerator: 0, denominator: null, value: null, note: null }),
  }));
}

export interface ImpactReport {
  distributorId: number;
  from: string;
  to: string;
  /** True when values were suppressed because the data is demo. */
  demoExcluded: boolean;
  demoNote: string | null;
  /** Null exactly when demoExcluded — definitions still render. */
  metrics: ImpactMetricValue[] | null;
  definitions: ImpactMetricDefinition[];
}

const n = (v: unknown) => Number(v ?? 0);

/** Measured impact for one workspace over [from, to] Dhaka dates
 *  (inclusive). Demo datasets return definitions only. */
export async function measuredImpact(
  distributorId: number,
  from: string,
  to: string
): Promise<ImpactReport> {
  if (from > to)
    throw new Error(`From (${from}) is after To (${to}) — swap the dates to see results.`);
  const base = { distributorId, from, to, definitions: IMPACT_METRICS };
  if ((await isDisposableDemo()) || (await isSampleWorkspace(distributorId)) || (await isDemoSeedData(distributorId))) {
    return {
      ...base,
      demoExcluded: true,
      demoNote:
        "This workspace's records are sample/synthetic data, so measured impact values are excluded. " +
        "The definitions below are what will be measured on operational records.",
      metrics: null,
    };
  }

  const row = (
    await getPool().query(
      `SELECT
        (SELECT count(*)::int FROM promises p JOIN invoices i ON i.id = p.invoice_id
          WHERE i.distributor_id = $1 AND p.status = 'KEPT'
            AND p.promised_date BETWEEN $2::date AND $3::date) AS promises_kept,
        (SELECT count(*)::int FROM promises p JOIN invoices i ON i.id = p.invoice_id
          WHERE i.distributor_id = $1 AND p.status IN ('KEPT','BROKEN')
            AND p.promised_date BETWEEN $2::date AND $3::date) AS promises_decided,
        (SELECT coalesce(sum(a.amount),0)::bigint FROM allocated_payments a
           JOIN invoices i ON i.id = a.invoice_id
          WHERE i.distributor_id = $1 AND a.environment = 'operational'
            AND a.paid_at BETWEEN $2::date AND $3::date) AS verified_received,
        (SELECT count(*)::int FROM allocated_payments a
           JOIN invoices i ON i.id = a.invoice_id
          WHERE i.distributor_id = $1 AND a.environment = 'operational'
            AND a.paid_at BETWEEN $2::date AND $3::date) AS verified_payments,
        (SELECT count(*)::int FROM invoices i
          WHERE i.distributor_id = $1
            AND (i.created_at AT TIME ZONE 'Asia/Dhaka')::date BETWEEN $2::date AND $3::date
            AND EXISTS (SELECT FROM confirmations c
                         WHERE c.invoice_id = i.id
                           AND (c.created_at AT TIME ZONE 'Asia/Dhaka')::date BETWEEN $2::date AND $3::date)) AS confirmed_invoices,
        (SELECT count(*)::int FROM invoices
          WHERE distributor_id = $1
            AND (created_at AT TIME ZONE 'Asia/Dhaka')::date BETWEEN $2::date AND $3::date) AS invoices_issued,
        (SELECT count(*)::int FROM disputes d JOIN invoices i ON i.id = d.invoice_id
          WHERE i.distributor_id = $1
            AND (d.created_at AT TIME ZONE 'Asia/Dhaka')::date BETWEEN $2::date AND $3::date) AS disputes_opened,
        (SELECT count(*)::int FROM disputes d JOIN invoices i ON i.id = d.invoice_id
          WHERE i.distributor_id = $1 AND d.status = 'RESOLVED'
            AND (d.created_at AT TIME ZONE 'Asia/Dhaka')::date BETWEEN $2::date AND $3::date) AS disputes_resolved,
        (SELECT count(*)::int FROM disputes d JOIN invoices i ON i.id = d.invoice_id
          WHERE i.distributor_id = $1 AND d.status = 'RESOLVED' AND d.resolved_at IS NOT NULL
            AND (d.created_at AT TIME ZONE 'Asia/Dhaka')::date BETWEEN $2::date AND $3::date) AS disputes_resolved_known_time,
        (SELECT percentile_cont(0.5) WITHIN GROUP (ORDER BY extract(epoch FROM d.resolved_at - d.created_at) / 86400)
           FROM disputes d JOIN invoices i ON i.id = d.invoice_id
          WHERE i.distributor_id = $1 AND d.status = 'RESOLVED' AND d.resolved_at IS NOT NULL
            AND (d.created_at AT TIME ZONE 'Asia/Dhaka')::date BETWEEN $2::date AND $3::date) AS dispute_resolution_median_days,
        (SELECT coalesce(sum(p.amount),0)::bigint FROM payments p
           LEFT JOIN invoices i ON i.id = p.invoice_id
           JOIN shops s ON s.id = coalesce(i.shop_id, p.shop_id)
          WHERE s.distributor_id = $1 AND p.source = 'CASH' AND NOT p.matched
            AND p.environment = 'operational'
            AND NOT EXISTS (SELECT FROM allocation_reversals r WHERE r.payment_id = p.id)) AS pending_cash,
        (SELECT count(*)::int FROM payments p
           LEFT JOIN invoices i ON i.id = p.invoice_id
           JOIN shops s ON s.id = coalesce(i.shop_id, p.shop_id)
          WHERE s.distributor_id = $1 AND p.source = 'CASH' AND NOT p.matched
            AND p.environment = 'operational'
            AND NOT EXISTS (SELECT FROM allocation_reversals r WHERE r.payment_id = p.id)) AS pending_cash_count,
        (SELECT count(*)::int FROM invoice_adjustments
          WHERE distributor_id = $1 AND status = 'approved'
            AND (decided_at AT TIME ZONE 'Asia/Dhaka')::date BETWEEN $2::date AND $3::date) AS credit_approved,
        (SELECT count(*)::int FROM invoice_adjustments
          WHERE distributor_id = $1 AND status IN ('approved','rejected')
            AND (decided_at AT TIME ZONE 'Asia/Dhaka')::date BETWEEN $2::date AND $3::date) AS credit_decided,
        (SELECT count(*)::int FROM allocation_reversals r
           JOIN payments p ON p.id = r.payment_id
           JOIN invoices i ON i.id = p.invoice_id
          WHERE i.distributor_id = $1
            AND (r.created_at AT TIME ZONE 'Asia/Dhaka')::date BETWEEN $2::date AND $3::date) AS reversals,
        (SELECT count(*)::int FROM contact_events
          WHERE distributor_id = $1
            AND event_type = ANY($4::text[]) AND outcome = 'blocked'
            AND (created_at AT TIME ZONE 'Asia/Dhaka')::date BETWEEN $2::date AND $3::date) AS contact_blocked,
        (SELECT count(*)::int FROM contact_events
          WHERE distributor_id = $1
            AND event_type = ANY($4::text[]) AND outcome = ANY($5::text[])
            AND (created_at AT TIME ZONE 'Asia/Dhaka')::date BETWEEN $2::date AND $3::date) AS contact_policy_gated,
        (SELECT count(*)::int FROM field_visits
          WHERE distributor_id = $1 AND reviewed_at IS NOT NULL
            AND (created_at AT TIME ZONE 'Asia/Dhaka')::date BETWEEN $2::date AND $3::date) AS visits_reviewed,
        (SELECT count(*)::int FROM field_visits
          WHERE distributor_id = $1
            AND (created_at AT TIME ZONE 'Asia/Dhaka')::date BETWEEN $2::date AND $3::date) AS visits,
        (SELECT coalesce(sum(f.collectible),0)::bigint
           FROM invoice_financial_state f JOIN shops s ON s.id = f.shop_id
          WHERE s.distributor_id = $1 AND f.status = 'OPEN'
            AND f.due_date < (now() AT TIME ZONE 'Asia/Dhaka')::date
            AND f.collectible > 0
            AND NOT EXISTS (SELECT 1 FROM escalations e WHERE e.invoice_id = f.id AND e.status = 'OPEN')
            AND NOT EXISTS (SELECT 1 FROM disputes d WHERE d.invoice_id = f.id AND d.status = 'OPEN')) AS overdue_outstanding,
        (SELECT count(*)::int
           FROM invoice_financial_state f JOIN shops s ON s.id = f.shop_id
          WHERE s.distributor_id = $1 AND f.status = 'OPEN'
            AND f.due_date < (now() AT TIME ZONE 'Asia/Dhaka')::date
            AND f.collectible > 0
            AND NOT EXISTS (SELECT 1 FROM escalations e WHERE e.invoice_id = f.id AND e.status = 'OPEN')
            AND NOT EXISTS (SELECT 1 FROM disputes d WHERE d.invoice_id = f.id AND d.status = 'OPEN')) AS overdue_invoices`,
      [distributorId, from, to, [...POLICY_GATED_EVENT_TYPES], [...POLICY_GATED_OUTCOMES]]
    )
  ).rows[0];

  const counts: ImpactCounts = {
    promisesKept: n(row.promises_kept),
    promisesDecided: n(row.promises_decided),
    verifiedReceived: n(row.verified_received),
    confirmedInvoices: n(row.confirmed_invoices),
    invoicesIssued: n(row.invoices_issued),
    disputesOpened: n(row.disputes_opened),
    disputesResolved: n(row.disputes_resolved),
    disputesResolvedKnownTime: n(row.disputes_resolved_known_time),
    disputeResolutionMedianDays:
      row.dispute_resolution_median_days === null || row.dispute_resolution_median_days === undefined
        ? null
        : Math.round(Number(row.dispute_resolution_median_days) * 10) / 10,
    pendingCash: n(row.pending_cash),
    pendingCashCount: n(row.pending_cash_count),
    creditNotesApproved: n(row.credit_approved),
    creditNotesDecided: n(row.credit_decided),
    reversals: n(row.reversals),
    verifiedPayments: n(row.verified_payments),
    contactBlocked: n(row.contact_blocked),
    contactPolicyGated: n(row.contact_policy_gated),
    fieldVisitsReviewed: n(row.visits_reviewed),
    fieldVisits: n(row.visits),
    overdueOutstanding: n(row.overdue_outstanding),
    overdueInvoices: n(row.overdue_invoices),
  };

  return {
    ...base,
    demoExcluded: false,
    demoNote: null,
    metrics: computeImpactMetrics(counts),
  };
}
