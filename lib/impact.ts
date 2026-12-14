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

import { getPool, isDemoSeedData, isDisposableDemo } from "./db.ts";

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
  unit: "percent" | "taka" | "count";
}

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
    exclusions: "Pending/unconfirmed cash, promises, credit notes, reversed allocations and every non-operational environment (demo, sandbox, simulation, legacy-review) are excluded.",
    limitations: "paid_at is the recorded payment date; cash confirmed late is counted on its recorded date, not the confirmation date.",
    unit: "taka",
  },
  {
    key: "balance_confirmation_rate",
    label: "Invoices with a retailer-confirmed balance",
    formula: "distinct invoices confirmed in the period ÷ invoices issued in the period × 100",
    numerator: "Distinct invoices with at least one confirmations row created in the period",
    denominator: "Invoices created in the period",
    period: IMPACT_PERIOD_LABEL,
    source: "confirmations, invoices",
    exclusions: "Confirmations of invoices issued before the period count in the numerator only, which the limitation below names.",
    limitations: "Numerator and denominator are period cohorts, not the same invoices, so the rate can exceed 100% when old invoices are confirmed; read it as activity, not coverage.",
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
    limitations: "Disputes carry no resolved-at timestamp, so resolution speed cannot be measured from records; only the current resolved share is shown.",
    unit: "percent",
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
    formula: "blocked contact events ÷ all contact events in the period × 100",
    numerator: "contact_events with outcome 'blocked' or event_type 'follow_up_blocked' in the period",
    denominator: "All contact_events for this workspace in the period",
    period: IMPACT_PERIOD_LABEL,
    source: "contact_events",
    exclusions: "Channels that are recorded but not policy-gated (e.g. recording a visit that already happened) still appear in the denominator.",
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
    formula: "Sum of accounting remainder for OPEN invoices past their due date, as of today",
    numerator: "invoice_financial_state accounting_remainder where status OPEN and due_date before today (Dhaka)",
    denominator: null,
    period: "As of today (current state, not the chosen period).",
    source: "invoice_financial_state view joined to shops of this workspace",
    exclusions: "Disputed and historical-review invoices are excluded (not chased as ordinary debt); pending cash and pending credit notes are not subtracted.",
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
  pendingCash: number;
  pendingCashCount: number;
  creditNotesApproved: number;
  creditNotesDecided: number;
  reversals: number;
  verifiedPayments: number;
  contactBlocked: number;
  contactEvents: number;
  fieldVisitsReviewed: number;
  fieldVisits: number;
  overdueOutstanding: number;
  overdueInvoices: number;
}

export interface ImpactMetricValue {
  definition: ImpactMetricDefinition;
  numerator: number;
  denominator: number | null;
  /** Percent (0–100+, one decimal) or the taka/count total.
   *  Null when a rate's denominator is zero: not measured. */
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
      numerator: counts.contactBlocked, denominator: counts.contactEvents,
      value: rate(counts.contactBlocked, counts.contactEvents), note: null,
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
  const base = { distributorId, from, to, definitions: IMPACT_METRICS };
  if ((await isDisposableDemo()) || (await isDemoSeedData(distributorId))) {
    return {
      ...base,
      demoExcluded: true,
      demoNote:
        "This workspace's records are demo/synthetic data, so measured impact values are excluded. " +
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
        (SELECT count(DISTINCT c.invoice_id)::int FROM confirmations c
           JOIN invoices i ON i.id = c.invoice_id
          WHERE i.distributor_id = $1
            AND (c.created_at AT TIME ZONE 'Asia/Dhaka')::date BETWEEN $2::date AND $3::date) AS confirmed_invoices,
        (SELECT count(*)::int FROM invoices
          WHERE distributor_id = $1
            AND (created_at AT TIME ZONE 'Asia/Dhaka')::date BETWEEN $2::date AND $3::date) AS invoices_issued,
        (SELECT count(*)::int FROM disputes d JOIN invoices i ON i.id = d.invoice_id
          WHERE i.distributor_id = $1
            AND (d.created_at AT TIME ZONE 'Asia/Dhaka')::date BETWEEN $2::date AND $3::date) AS disputes_opened,
        (SELECT count(*)::int FROM disputes d JOIN invoices i ON i.id = d.invoice_id
          WHERE i.distributor_id = $1 AND d.status = 'RESOLVED'
            AND (d.created_at AT TIME ZONE 'Asia/Dhaka')::date BETWEEN $2::date AND $3::date) AS disputes_resolved,
        (SELECT coalesce(sum(p.amount),0)::bigint FROM payments p
           JOIN invoices i ON i.id = p.invoice_id
          WHERE i.distributor_id = $1 AND p.source = 'CASH' AND NOT p.matched
            AND p.environment = 'operational'
            AND NOT EXISTS (SELECT FROM allocation_reversals r WHERE r.payment_id = p.id)) AS pending_cash,
        (SELECT count(*)::int FROM payments p
           JOIN invoices i ON i.id = p.invoice_id
          WHERE i.distributor_id = $1 AND p.source = 'CASH' AND NOT p.matched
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
            AND (outcome = 'blocked' OR event_type = 'follow_up_blocked')
            AND (created_at AT TIME ZONE 'Asia/Dhaka')::date BETWEEN $2::date AND $3::date) AS contact_blocked,
        (SELECT count(*)::int FROM contact_events
          WHERE distributor_id = $1
            AND (created_at AT TIME ZONE 'Asia/Dhaka')::date BETWEEN $2::date AND $3::date) AS contact_events,
        (SELECT count(*)::int FROM field_visits
          WHERE distributor_id = $1 AND reviewed_at IS NOT NULL
            AND (created_at AT TIME ZONE 'Asia/Dhaka')::date BETWEEN $2::date AND $3::date) AS visits_reviewed,
        (SELECT count(*)::int FROM field_visits
          WHERE distributor_id = $1
            AND (created_at AT TIME ZONE 'Asia/Dhaka')::date BETWEEN $2::date AND $3::date) AS visits,
        (SELECT coalesce(sum(f.accounting_remainder),0)::bigint
           FROM invoice_financial_state f JOIN shops s ON s.id = f.shop_id
          WHERE s.distributor_id = $1 AND f.status = 'OPEN'
            AND f.due_date < (now() AT TIME ZONE 'Asia/Dhaka')::date
            AND f.accounting_remainder > 0) AS overdue_outstanding,
        (SELECT count(*)::int
           FROM invoice_financial_state f JOIN shops s ON s.id = f.shop_id
          WHERE s.distributor_id = $1 AND f.status = 'OPEN'
            AND f.due_date < (now() AT TIME ZONE 'Asia/Dhaka')::date
            AND f.accounting_remainder > 0) AS overdue_invoices`,
      [distributorId, from, to]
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
    pendingCash: n(row.pending_cash),
    pendingCashCount: n(row.pending_cash_count),
    creditNotesApproved: n(row.credit_approved),
    creditNotesDecided: n(row.credit_decided),
    reversals: n(row.reversals),
    verifiedPayments: n(row.verified_payments),
    contactBlocked: n(row.contact_blocked),
    contactEvents: n(row.contact_events),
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
