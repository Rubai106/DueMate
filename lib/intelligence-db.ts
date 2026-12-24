import { NO_CONTACT_SQL } from "./consent.ts";
import { resolveContactWindow, asQuiet, contactMinutes } from "./contact-window.ts";
import { ageingReport, getPool, isDemoSeedData, isDisposableDemo, isSampleWorkspace, withTx } from "./db.ts";
import { POLICY_GATED_EVENT_TYPES } from "./impact.ts";
import { collectionPolicy, closeOut, type Intent } from "./intelligence.ts";
const q = async <T>(sql: string, p: unknown[] = []) => (await getPool().query(sql, p)).rows as T[];
const one = async <T>(sql: string, p: unknown[] = []) => (await q<T>(sql, p))[0] ?? null;
const n = (v: unknown) => Number(v ?? 0);

export async function captureSnapshot(
  distributorId: number,
  businessDate: string,
  source = "opportunistic",
  // Test seam for the consistency proof: runs after the ageing read,
  // inside the transaction, so a test can mutate the ledger from a
  // second connection and prove the snapshot still reads one view.
  opts?: { afterConsistentRead?: () => Promise<void>; refresh?: boolean }
) {
  try {
    // ONE transaction at REPEATABLE READ: ageing buckets, shop /
    // promise / write-off extras and the insert all see the same
    // database view. A payment landing mid-capture can no longer
    // split the snapshot (buckets from before, extras from after).
    return await withTx(async (client) => {
      const rows = await ageingReport(distributorId, { asOf: businessDate }, client);
      if (opts?.afterConsistentRead) await opts.afterConsistentRead();
      // Definition v2 (v0.23.5): total_outstanding and each bucket are
      // EVERY non-settled remainder (undisputed + disputed + historical
      // review + held); the components stay in their own columns, so
      // total = outstanding + disputed + in_review + held exactly.
      const buckets: Record<string, number> = {}; let tot = 0, disputed = 0, review = 0, held = 0, pc = 0, pcr = 0, va = 0, ac = 0, inv = 0;
      for (const r of rows) { buckets[r.bucket] = r.total_remainder; tot += r.total_remainder; disputed += r.disputed; review += r.in_review; held += r.held; pc += r.pending_cash; pcr += r.pending_credits; va += r.verified_paid; ac += r.approved_credits; inv += r.invoices; }
      const extra = (await client.query(`SELECT
        (SELECT count(DISTINCT shop_id)::int FROM invoice_financial_state f JOIN shops s ON s.id=f.shop_id WHERE s.distributor_id=$1 AND f.status IN('OPEN','DISPUTED','HISTORICAL_REVIEW','ALLOCATION_REVIEW','DELIVERY_REVIEW','RETAILER_HOLD')) shops,
        (SELECT coalesce(sum(p.amount),0)::bigint FROM promises p JOIN invoices i ON i.id=p.invoice_id JOIN shops s ON s.id=i.shop_id WHERE s.distributor_id=$1 AND p.status='LOCKED') promised,
        (SELECT coalesce(sum(f.written_off),0)::bigint FROM invoice_financial_state f JOIN shops s ON s.id=f.shop_id WHERE s.distributor_id=$1) written`, [distributorId])).rows[0];
      // Idempotent + concurrency-safe: unique (distributor,date), DO NOTHING.
      // Explicit refresh (v0.23.8, live test: ageing/close-out showed
      // 6000 while the dashboard showed 7650 - today's snapshot was
      // captured early and never moved): today's row is updated in
      // place so current figures reconcile with the live ledger.
      // Callers only refresh today; default capture stays immutable.
      const conflict = opts?.refresh
        ? `DO UPDATE SET captured_at=now(),definition_version=EXCLUDED.definition_version,capture_source=EXCLUDED.capture_source,total_outstanding=EXCLUDED.total_outstanding,current_debt=EXCLUDED.current_debt,buckets=EXCLUDED.buckets,disputed=EXCLUDED.disputed,in_review=EXCLUDED.in_review,held=EXCLUDED.held,pending_cash=EXCLUDED.pending_cash,pending_credits=EXCLUDED.pending_credits,verified_allocated=EXCLUDED.verified_allocated,approved_credits=EXCLUDED.approved_credits,outstanding_invoices=EXCLUDED.outstanding_invoices,shops_with_debt=EXCLUDED.shops_with_debt,promised_open=EXCLUDED.promised_open,written_off=EXCLUDED.written_off`
        : `DO NOTHING`;
      const r = await client.query(`INSERT INTO receivables_snapshots(distributor_id,business_date,capture_source,definition_version,total_outstanding,current_debt,buckets,disputed,in_review,held,pending_cash,pending_credits,verified_allocated,approved_credits,outstanding_invoices,shops_with_debt,promised_open,written_off)
        VALUES($1,$2,$3,2,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17) ON CONFLICT(distributor_id,business_date) ${conflict} RETURNING *`,
        [distributorId, businessDate, source, tot, buckets.not_due ?? 0, JSON.stringify(buckets), disputed, review, held, pc, pcr, va, ac, inv, n(extra?.shops), n(extra?.promised), n(extra?.written)]);
      if (r.rows[0]) return r.rows[0];
      // Already captured for this date: return the stored row. In
      // REPEATABLE READ this read uses the transaction view, which
      // is fine — the row existed before we started or we would
      // have inserted it.
      return (await client.query(`SELECT * FROM receivables_snapshots WHERE distributor_id=$1 AND business_date=$2`, [distributorId, businessDate])).rows[0] ?? null;
    }, { isolation: "repeatable read" }).then(async (row) =>
      // Concurrent winner inserted after our transaction view was
      // taken: our in-transaction re-read cannot see it yet.
      row ?? one(`SELECT * FROM receivables_snapshots WHERE distributor_id=$1 AND business_date=$2`, [distributorId, businessDate])
    );
  } catch (e) {
    // A concurrent capture of the same date can surface as a
    // serialization failure under REPEATABLE READ. The winner's row
    // is the snapshot; return it instead of failing the page.
    const code = (e as { code?: string })?.code;
    if (code === "40001" || code === "23505") {
      const existing = await one(`SELECT * FROM receivables_snapshots WHERE distributor_id=$1 AND business_date=$2`, [distributorId, businessDate]);
      if (existing) return existing;
    }
    throw e;
  }
}
export const listSnapshots = (d: number, limit = 50, offset = 0, search = "") =>
  // Clamped (v0.23.5): a negative limit/offset from the query string
  // used to reach Postgres and 500 the route.
  q<any>(`SELECT * FROM receivables_snapshots WHERE distributor_id=$1 AND ($4='' OR business_date::text LIKE '%'||$4||'%') ORDER BY business_date DESC LIMIT $2 OFFSET $3`,
    [d, Math.min(200, Math.max(1, Math.floor(limit) || 50)), Math.max(0, Math.floor(offset) || 0), search]);
export async function promisePerformance(d: number) {
  const r = await one<any>(`SELECT count(*) FILTER(WHERE p.status='KEPT')::int kept, count(*) FILTER(WHERE p.status='BROKEN')::int broken,
    count(*) FILTER(WHERE p.expired_at IS NOT NULL)::int expired, count(*) FILTER(WHERE p.status='LOCKED')::int open, count(*)::int total
    FROM promises p JOIN invoices i ON i.id=p.invoice_id JOIN shops s ON s.id=i.shop_id WHERE s.distributor_id=$1`, [d]);
  return r ?? { kept: 0, broken: 0, expired: 0, open: 0, total: 0 };
}
export async function disputeAgeing(d: number) {
  // Duration semantics (v0.23.4 audit): open disputes age to now;
  // resolved disputes stop ageing at resolved_at; a resolved
  // dispute whose resolved_at is unknown (pre-0023 history) has
  // unknown duration — excluded from avg/oldest and counted in
  // unknown_duration, never silently aged to now.
  const dur = `CASE WHEN ds.status='OPEN' THEN extract(epoch FROM now()-ds.created_at)/86400
                     WHEN ds.resolved_at IS NOT NULL THEN extract(epoch FROM ds.resolved_at-ds.created_at)/86400
                     ELSE NULL END`;
  const rows = await q<any>(`SELECT ds.status, count(*)::int n,
    avg(${dur}) avg_days, max(${dur}) oldest_days,
    count(*) FILTER (WHERE ds.status<>'OPEN' AND ds.resolved_at IS NULL)::int unknown_duration
    FROM disputes ds JOIN invoices i ON i.id=ds.invoice_id JOIN shops s ON s.id=i.shop_id
    WHERE s.distributor_id=$1 GROUP BY ds.status`, [d]);
  return rows.map((r: any) => ({ ...r,
    avg_days: r.avg_days === null ? null : Number(r.avg_days),
    oldest_days: r.oldest_days === null ? null : Number(r.oldest_days) }));
}
// Close-out period convention (v0.23.4 audit): every source is
// bucketed by Asia/Dhaka business date in (from, to]. Invoices and
// credits convert their timestamptz with AT TIME ZONE 'Asia/Dhaka';
// allocations use paid_at, which is a DATE already recorded as the
// Dhaka business date at insert (recordPaymentTx defaults it to
// dhakaTodayISO()) — compared explicitly as ::date so no session
// timezone can shift a midnight-boundary payment between periods.
// v0.28.0 (FIN-7): the same rules as periodSourcesBetween. Verified counts
// every allocation made in the period, including later-reversed ones (the
// reversal is its own line), and rejected cash that was never matched is
// not a reversal. An owner re-application (REVIEW_ALLOCATION) or a
// substantiated old payment (HISTORICAL_ALLOCATION) keeps the
// original money date in paid_at, so it is bucketed by when it was
// re-applied; otherwise its money would count twice in the first period. The
// same holds for cash put on a bill again after a reversal: a receipt kept
// from an owner review, or another line of a receipt that had one reversed.
export async function periodSources(d: number, from: string, to: string) {
  const r = await one<any>(`SELECT
   (SELECT coalesce(sum(amount),0)::bigint FROM invoices WHERE distributor_id=$1 AND (created_at AT TIME ZONE 'Asia/Dhaka')::date>$2 AND (created_at AT TIME ZONE 'Asia/Dhaka')::date<=$3) new_invoices,
   (SELECT coalesce(sum(p.amount),0)::bigint FROM payments p JOIN invoices i ON i.id=p.invoice_id JOIN shops s ON s.id=i.shop_id
      CROSS JOIN dataset_settings ds
      CROSS JOIN LATERAL (SELECT coalesce(
        (SELECT max(ca.created_at AT TIME ZONE 'Asia/Dhaka')::date FROM cash_assignments ca
          WHERE (ca.allocation_payment_id=p.id OR (ca.payment_id=p.id AND ca.allocation_payment_id IS NULL))
            AND (EXISTS (SELECT FROM allocation_reviews v WHERE v.remainder_payment=ca.payment_id)
              OR EXISTS (SELECT FROM cash_assignments o JOIN allocation_reversals r ON r.payment_id=o.allocation_payment_id
                          WHERE o.payment_id=ca.payment_id AND r.created_at<=ca.created_at))),
        CASE WHEN p.source IN ('REVIEW_ALLOCATION','HISTORICAL_ALLOCATION') THEN (p.matched_at AT TIME ZONE 'Asia/Dhaka')::date ELSE p.paid_at END) AS day) b
      WHERE s.distributor_id=$1 AND p.matched_at IS NOT NULL
        AND (p.environment='operational' OR ((ds.disposable OR EXISTS (SELECT FROM distributors dist WHERE dist.id=s.distributor_id AND dist.is_demo)) AND p.environment IN ('demo','sandbox')))
        AND b.day>$2::date AND b.day<=$3::date) verified,
   (SELECT coalesce(sum(amount),0)::bigint FROM invoice_adjustments WHERE distributor_id=$1 AND status='approved' AND (decided_at AT TIME ZONE 'Asia/Dhaka')::date>$2 AND (decided_at AT TIME ZONE 'Asia/Dhaka')::date<=$3) credits`, [d, from, to]);
  const extra = await one<any>(`SELECT
   (SELECT coalesce(sum(ar.original_amount),0)::bigint FROM allocation_reversals ar JOIN payments p ON p.id=ar.payment_id LEFT JOIN invoices i ON i.id=p.invoice_id JOIN shops s ON s.id=COALESCE(i.shop_id,p.shop_id) WHERE s.distributor_id=$1 AND p.matched_at IS NOT NULL AND (ar.created_at AT TIME ZONE 'Asia/Dhaka')::date>$2 AND (ar.created_at AT TIME ZONE 'Asia/Dhaka')::date<=$3) reversals,
   (SELECT coalesce(sum(hr.remainder),0)::bigint FROM historical_reconciliations hr JOIN invoices i ON i.id=hr.invoice_id JOIN shops s ON s.id=i.shop_id WHERE s.distributor_id=$1 AND hr.decision='write_off' AND (hr.created_at AT TIME ZONE 'Asia/Dhaka')::date>$2 AND (hr.created_at AT TIME ZONE 'Asia/Dhaka')::date<=$3) write_offs`, [d, from, to]);
  return { newInvoices: n(r?.new_invoices), verifiedAllocations: n(r?.verified), approvedCredits: n(r?.credits), reversals: n(extra?.reversals), writeOffs: n(extra?.write_offs) };
}
/** Movement sources between two snapshot capture timestamps
 *  (v0.23.5): (fromTs, toTs]. A snapshot is an intraday point-in-time
 *  capture, so date-bucketed movements could never reconcile against
 *  it — a same-day payment after capture was counted as a movement
 *  but absent from the closing snapshot. Bounding movements by the
 *  captures' own timestamps makes opening + movements = closing hold
 *  by construction, and status transitions (dispute/hold) net to zero
 *  because opening/closing count every non-settled remainder.
 *  Allocations are timed by when they became allocated (matched_at,
 *  or the cash-assignment moment for assigned/split cash), including
 *  allocations later reversed (the reversal is its own line). */
export async function periodSourcesBetween(d: number, fromTs: string, toTs: string) {
  const r = await one<any>(`SELECT
   (SELECT coalesce(sum(amount),0)::bigint FROM invoices WHERE distributor_id=$1 AND created_at>$2::timestamptz AND created_at<=$3::timestamptz) new_invoices,
   (SELECT coalesce(sum(p.amount),0)::bigint FROM payments p JOIN invoices i ON i.id=p.invoice_id JOIN shops s ON s.id=i.shop_id
      CROSS JOIN dataset_settings ds
      WHERE s.distributor_id=$1 AND p.invoice_id IS NOT NULL AND p.matched_at IS NOT NULL
        AND (p.environment='operational' OR ((ds.disposable OR EXISTS (SELECT FROM distributors dist WHERE dist.id=s.distributor_id AND dist.is_demo)) AND p.environment IN ('demo','sandbox')))
        AND coalesce((SELECT max(ca.created_at) FROM cash_assignments ca
                        WHERE ca.allocation_payment_id=p.id
                           OR (ca.payment_id=p.id AND ca.allocation_payment_id IS NULL)),
                     p.matched_at) > $2::timestamptz
        AND coalesce((SELECT max(ca.created_at) FROM cash_assignments ca
                        WHERE ca.allocation_payment_id=p.id
                           OR (ca.payment_id=p.id AND ca.allocation_payment_id IS NULL)),
                     p.matched_at) <= $3::timestamptz) verified,
   (SELECT coalesce(sum(amount),0)::bigint FROM invoice_adjustments WHERE distributor_id=$1 AND status='approved' AND decided_at>$2::timestamptz AND decided_at<=$3::timestamptz) credits,
   (SELECT coalesce(sum(ar.original_amount),0)::bigint FROM allocation_reversals ar JOIN payments p ON p.id=ar.payment_id
      LEFT JOIN invoices i ON i.id=p.invoice_id JOIN shops s ON s.id=COALESCE(i.shop_id,p.shop_id)
      WHERE s.distributor_id=$1 AND p.matched_at IS NOT NULL
        AND ar.created_at>$2::timestamptz AND ar.created_at<=$3::timestamptz) reversals,
   (SELECT coalesce(sum(hr.remainder),0)::bigint FROM historical_reconciliations hr JOIN invoices i ON i.id=hr.invoice_id JOIN shops s ON s.id=i.shop_id
      WHERE s.distributor_id=$1 AND hr.decision='write_off' AND hr.created_at>$2::timestamptz AND hr.created_at<=$3::timestamptz) write_offs`,
    [d, fromTs, toTs]);
  return { newInvoices: n(r?.new_invoices), verifiedAllocations: n(r?.verified), approvedCredits: n(r?.credits), reversals: n(r?.reversals), writeOffs: n(r?.write_offs) };
}
export async function recordUsage(u: any) {
  const rate = await one<any>(`SELECT id FROM provider_rate_cards WHERE provider=$1 AND model=$2 AND effective_from<=now() ORDER BY version DESC LIMIT 1`, [u.provider, u.model]);
  const r = await getPool().query(`INSERT INTO provider_usage_events(distributor_id,provider,model,feature,request_type,success,input_tokens,output_tokens,audio_seconds,rate_card_id,idempotency_key)
   VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) ON CONFLICT(idempotency_key) DO NOTHING RETURNING id`,
   [u.distributorId ?? null, u.provider, u.model, u.feature, u.requestType, !!u.success, u.inputTokens ?? null, u.outputTokens ?? null, u.audioSeconds ?? null, rate?.id ?? null, u.idempotencyKey]);
  return r.rows[0] ?? null;
}
export async function workspaceUsage(d: number) {
  const r = await one<any>(`SELECT
   (SELECT count(*)::int FROM shops WHERE distributor_id=$1) shops,
   (SELECT count(*)::int FROM invoices WHERE distributor_id=$1) invoices,
   (SELECT count(*)::int FROM users WHERE distributor_id=$1) staff,
   (SELECT count(*)::int FROM import_batches WHERE distributor_id=$1) imports,
   (SELECT count(*)::int FROM provider_usage_events WHERE distributor_id=$1) ai_requests,
   (SELECT count(*)::int FROM provider_usage_events WHERE distributor_id=$1 AND date_trunc('month',created_at AT TIME ZONE 'Asia/Dhaka')=date_trunc('month',now() AT TIME ZONE 'Asia/Dhaka')) ai_month,
   (SELECT sum(audio_seconds) FROM provider_usage_events WHERE distributor_id=$1) audio_seconds,
   (SELECT count(*)::int FROM provider_usage_events WHERE distributor_id=$1 AND request_type='asr' AND audio_seconds IS NULL) audio_unknown`, [d]);
  // Audio duration is unknown (null), never zero, when any ASR event
  // carried no provider duration: a partial sum presented as the
  // total would understate usage. The known sum is kept separately.
  const audioUnknown = n(r?.audio_unknown);
  return { shops: n(r?.shops), invoices: n(r?.invoices), staff: n(r?.staff), imports: n(r?.imports), ai: n(r?.ai_month), aiRequests: n(r?.ai_requests),
    audioSeconds: audioUnknown > 0 ? null : r?.audio_seconds === null || r?.audio_seconds === undefined ? null : Number(r.audio_seconds),
    audioSecondsKnown: r?.audio_seconds === null || r?.audio_seconds === undefined ? null : Number(r.audio_seconds),
    audioUnknownEvents: audioUnknown };
}
export async function currentPlan(d: number) {
  // Assigned plan wins; otherwise the status-derived plan. The
  // trial end falls back to the workspace's own trial_ends_at so
  // the entitlement phase is honest for unassigned trials too.
  return one<any>(`SELECT p.*, coalesce(wp.trial_ends_at, dist.trial_ends_at) trial_ends_at
    FROM workspace_plans wp JOIN plans p ON p.id=wp.plan_id
    JOIN distributors dist ON dist.id=wp.distributor_id WHERE wp.distributor_id=$1`, [d])
    ?? one<any>(`SELECT p.*, dist.trial_ends_at FROM plans p
      JOIN distributors dist ON dist.id=$1
      WHERE p.code=(CASE WHEN dist.status='trial' THEN 'trial' ELSE 'approved' END)
      ORDER BY p.version DESC LIMIT 1`, [d]);
}
export const recordContact = (d: number, shopId: number | null, invoiceId: number | null, type: string, actor: string, outcome = "attempted", policy = "", client?: { query: (sql: string, p?: unknown[]) => Promise<any> }) =>
  (client ?? getPool()).query(`INSERT INTO contact_events(distributor_id,shop_id,invoice_id,event_type,actor,outcome,policy_result) VALUES($1,$2,$3,$4,$5,$6,$7) RETURNING id`, [d, shopId, invoiceId, type, actor, outcome, policy]);
export const contactHistory = (d: number, limit = 50) => q<any>(`SELECT * FROM contact_events WHERE distributor_id=$1 ORDER BY created_at DESC LIMIT $2`, [d, Math.min(200, limit)]);
export const recordTrace = (t: any) => getPool().query(`INSERT INTO ai_decision_traces(distributor_id,invoice_id,ruleset_version,event_type,intent,clarification,confirmed,financial_action,policy_result,provider,model,actor,source_hash) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)`,
  [t.distributorId ?? null, t.invoiceId ?? null, t.rulesetVersion ?? "v1", t.eventType, t.intent, !!t.clarification, !!t.confirmed, t.financialAction ?? "none", t.policyResult ?? "", t.provider ?? null, t.model ?? null, t.actor, t.sourceHash ?? ""]);
export async function impactReport(d: number) {
  // Same demo-data suppression as the impact page (lib/impact.ts
  // measuredImpact): on a disposable demo dataset, or when the
  // workspace is exactly the demo seed, measured values are withheld
  // (null, never zero) — synthetic records must not be presented as
  // operational performance on the business dashboard either.
  if ((await isDisposableDemo()) || (await isSampleWorkspace(d)) || (await isDemoSeedData(d))) {
    return {
      confirmed_balances: null, verified_received: null, blocked: null,
      withdrawals: null, human_help: null,
      demoExcluded: true,
      demoNote:
        "This workspace's records are sample/synthetic data, so measured impact values are excluded. " +
        "See the impact framework for the definitions that will be measured on operational records.",
    };
  }
  const r = await one<any>(`SELECT
   (SELECT count(*)::int FROM confirmations c JOIN invoices i ON i.id=c.invoice_id JOIN shops s ON s.id=i.shop_id WHERE s.distributor_id=$1) confirmed_balances,
   (SELECT coalesce(sum(a.amount),0)::bigint FROM allocated_payments a JOIN invoices i ON i.id=a.invoice_id JOIN shops s ON s.id=i.shop_id WHERE s.distributor_id=$1 AND a.environment='operational') verified_received,
   (SELECT count(*)::int FROM contact_events WHERE distributor_id=$1 AND event_type=ANY($2::text[]) AND outcome='blocked') blocked,
   (SELECT count(*)::int FROM contact_events WHERE distributor_id=$1 AND event_type='contact_withdrawn') withdrawals,
   (SELECT count(*)::int FROM escalations e JOIN invoices i ON i.id=e.invoice_id JOIN shops s ON s.id=i.shop_id WHERE s.distributor_id=$1) human_help`,
    [d, [...POLICY_GATED_EVENT_TYPES]]);
  return { ...r, demoExcluded: false, demoNote: null };
}
export async function exportWorkspace(d: number) {
  // Complete tenant-scoped financial + audit export (v0.23.3). Every
  // table that carries this workspace's ledger or its audit trail is
  // included, scoped by distributor_id directly or through the
  // invoice/shop it belongs to. Secret-bearing columns are never
  // selected: password hashes, session/link/invite token hashes,
  // partner key hashes, webhook signing secrets (ciphertext or
  // prefix), call stream tokens, receipt/agreement verification
  // codes and idempotency keys are excluded column-by-column below.
  // Ephemeral/global state (sessions, login attempts, rate limits,
  // leases/reservations, browser-negotiation sessions, simulation
  // previews, platform catalogue/rate cards, delivery photo bytes)
  // is excluded entirely; DATA-DICTIONARY.md lists both sets.
  const inv = (t: string) =>
    `JOIN invoices i ON i.id=${t}.invoice_id JOIN shops s ON s.id=i.shop_id WHERE s.distributor_id=$1`;
  const payCols = "id,invoice_id,shop_id,amount,source,reference,matched,attempt_id,paid_at,created_at,environment";
  const tables: Record<string, string> = {
    workspace: `SELECT id,name,created_at,status,owner_name,owner_mobile,owner_mobile_verified_at,trial_ends_at,approved_at,suspended_at,onboarding_dismissed_at,adjustment_approval,owner_self_approval FROM distributors WHERE id=$1`,
    users: `SELECT id,username,role,distributor_id,display_name,is_platform_admin,active,password_changed_at,created_at FROM users WHERE distributor_id=$1 ORDER BY id`,
    shops: `SELECT * FROM shops WHERE distributor_id=$1 ORDER BY id`,
    businesses: `SELECT DISTINCT b.* FROM businesses b JOIN shops s ON s.business_id=b.id WHERE s.distributor_id=$1 ORDER BY b.id`,
    invoices: `SELECT * FROM invoices WHERE distributor_id=$1 ORDER BY id`,
    promises: `SELECT p.* FROM promises p ${inv("p")} ORDER BY p.id`,
    instalment_plans: `SELECT t.* FROM instalment_plans t ${inv("t")} ORDER BY t.id`,
    disputes: `SELECT ds.* FROM disputes ds ${inv("ds")} ORDER BY ds.id`,
    escalations: `SELECT e.* FROM escalations e ${inv("e")} ORDER BY e.id`,
    confirmations: `SELECT c.* FROM confirmations c ${inv("c")} ORDER BY c.id`,
    payments: `SELECT ${payCols.split(",").map((c) => "p." + c).join(",")} FROM payments p LEFT JOIN invoices i ON i.id=p.invoice_id JOIN shops s ON s.id=COALESCE(i.shop_id,p.shop_id) WHERE s.distributor_id=$1 ORDER BY p.id`,
    allocated_payments: `SELECT ${payCols.split(",").map((c) => "a." + c).join(",")} FROM allocated_payments a ${inv("a")} ORDER BY a.id`,
    cash_assignments: `SELECT ca.* FROM cash_assignments ca JOIN shops s ON s.id=ca.shop_id WHERE s.distributor_id=$1 ORDER BY ca.id`,
    allocation_reversals: `SELECT r.* FROM allocation_reversals r JOIN payments p ON p.id=r.payment_id LEFT JOIN invoices i ON i.id=p.invoice_id JOIN shops s ON s.id=COALESCE(i.shop_id,p.shop_id) WHERE s.distributor_id=$1 ORDER BY r.payment_id`,
    allocation_reviews: `SELECT ar.* FROM allocation_reviews ar JOIN payments p ON p.id=ar.original_payment LEFT JOIN invoices i ON i.id=p.invoice_id JOIN shops s ON s.id=COALESCE(i.shop_id,p.shop_id) WHERE s.distributor_id=$1 ORDER BY ar.original_payment`,
    credit_notes: `SELECT id,distributor_id,invoice_id,shop_id,reference,category,description,quantity,amount,reason,supporting_ref,status,created_by,created_at,submitted_at,submitted_balance_version,decided_by,decided_at,decision_note FROM invoice_adjustments WHERE distributor_id=$1 ORDER BY id`,
    adjustment_events: `SELECT ae.* FROM adjustment_events ae JOIN invoice_adjustments a ON a.id=ae.adjustment_id WHERE a.distributor_id=$1 ORDER BY ae.id`,
    invoice_events: `SELECT e.* FROM invoice_events e ${inv("e")} ORDER BY e.id`,
    payment_attempts: `SELECT t.id,t.invoice_id,t.amount,t.bkash_payment_id,t.bkash_trx_id,t.status,t.reserved_until,t.created_at,t.environment FROM payment_attempts t ${inv("t")} ORDER BY t.id`,
    payment_reconciliations: `SELECT t.* FROM payment_reconciliations t ${inv("t")} ORDER BY t.id`,
    bkash_trx_notes: `SELECT t.* FROM bkash_trx_notes t ${inv("t")} ORDER BY t.id`,
    provider_postings: `SELECT pp.* FROM provider_postings pp JOIN payment_attempts t ON t.id=pp.attempt_id ${inv("t")} ORDER BY pp.transaction_id`,
    receipts: `SELECT r.id,r.promise_id,r.hash,r.issued_at FROM receipts r JOIN promises p ON p.id=r.promise_id ${inv("p")} ORDER BY r.id`,
    agreement_evidence: `SELECT e.kind,e.invoice_id,e.promise_id,e.payment_id,e.amount,e.currency,e.effective_date,e.provenance,e.environment,e.fingerprint,e.issued_at FROM agreement_evidence e ${inv("e")} ORDER BY e.issued_at`,
    deliveries: `SELECT dl.* FROM deliveries dl JOIN promises p ON p.id=dl.promise_id ${inv("p")} ORDER BY dl.id`,
    historical_cases: `SELECT hc.* FROM historical_cases hc LEFT JOIN invoices i ON i.id=hc.invoice_id LEFT JOIN shops s ON s.id=i.shop_id WHERE hc.tenant_id=$1 OR s.distributor_id=$1 ORDER BY hc.id`,
    historical_decisions: `SELECT hd.* FROM historical_decisions hd JOIN historical_cases hc ON hc.id=hd.case_id LEFT JOIN invoices i ON i.id=hc.invoice_id LEFT JOIN shops s ON s.id=i.shop_id WHERE hc.tenant_id=$1 OR s.distributor_id=$1 ORDER BY hd.id`,
    historical_provider_claims: `SELECT hpc.* FROM historical_provider_claims hpc JOIN historical_cases hc ON hc.id=hpc.case_id LEFT JOIN invoices i ON i.id=hc.invoice_id LEFT JOIN shops s ON s.id=i.shop_id WHERE hc.tenant_id=$1 OR s.distributor_id=$1 ORDER BY hpc.transaction_id`,
    historical_reconciliations: `SELECT hr.* FROM historical_reconciliations hr ${inv("hr")} ORDER BY hr.id`,
    shop_permissions: `SELECT sp.* FROM shop_permissions sp JOIN shops s ON s.id=sp.shop_id WHERE s.distributor_id=$1 ORDER BY sp.shop_id`,
    consent_events: `SELECT ce.* FROM consent_events ce JOIN shops s ON s.id=ce.shop_id WHERE s.distributor_id=$1 ORDER BY ce.id`,
    capacity_events: `SELECT ce.* FROM capacity_events ce JOIN shops s ON s.id=ce.shop_id WHERE s.distributor_id=$1 ORDER BY ce.id`,
    contact_assignments: `SELECT ca.* FROM contact_assignments ca JOIN shops s ON s.id=ca.shop_id WHERE s.distributor_id=$1 ORDER BY ca.id`,
    contact_corrections: `SELECT cc.* FROM contact_corrections cc JOIN shops s ON s.id=cc.shop_id WHERE s.distributor_id=$1 ORDER BY cc.id`,
    calls: `SELECT c.id,c.invoice_id,c.shop_id,c.twilio_sid,c.status,c.outcome,c.duration,c.history,c.no_input,c.source,c.created_at FROM calls c JOIN shops s ON s.id=c.shop_id WHERE s.distributor_id=$1 ORDER BY c.id`,
    ai_calls: `SELECT id,shop_id,invoice_id,scheduled_by,scheduled_for,status,status_note,events,brief,dialled_at,connected_at,ended_at,transcript,outcome,outcome_amount,outcome_date,outcome_words,protected_at,review,reviewed_by,reviewed_at,created_at FROM ai_calls WHERE distributor_id=$1 ORDER BY id`,
    contact_events: `SELECT * FROM contact_events WHERE distributor_id=$1 ORDER BY id`,
    ai_decision_traces: `SELECT t.* FROM ai_decision_traces t LEFT JOIN invoices i ON i.id=t.invoice_id LEFT JOIN shops s ON s.id=i.shop_id WHERE t.distributor_id=$1 OR s.distributor_id=$1 ORDER BY t.id`,
    provider_usage_events: `SELECT id,distributor_id,provider,model,feature,request_type,success,input_tokens,output_tokens,audio_seconds,rate_card_id,status,finalized_at,created_at FROM provider_usage_events WHERE distributor_id=$1 ORDER BY id`,
    snapshots: `SELECT * FROM receivables_snapshots WHERE distributor_id=$1 ORDER BY business_date`,
    field_visits: `SELECT * FROM field_visits WHERE distributor_id=$1 ORDER BY id`,
    routes: `SELECT * FROM routes WHERE distributor_id=$1 ORDER BY id`,
    import_batches: `SELECT * FROM import_batches WHERE distributor_id=$1 ORDER BY id`,
    auto_call_settings: `SELECT * FROM auto_call_settings WHERE distributor_id=$1`,
    collection_policy_settings: `SELECT * FROM collection_policy_settings WHERE distributor_id=$1`,
    workspace_plans: `SELECT * FROM workspace_plans WHERE distributor_id=$1`,
    plans: `SELECT p.* FROM plans p JOIN workspace_plans wp ON wp.plan_id=p.id WHERE wp.distributor_id=$1 ORDER BY p.id`,
    plan_assignment_audit: `SELECT * FROM plan_assignment_audit WHERE distributor_id=$1 ORDER BY id`,
    workspace_consents: `SELECT * FROM workspace_consents WHERE distributor_id=$1 ORDER BY id`,
    workspace_status_events: `SELECT * FROM workspace_status_events WHERE distributor_id=$1 ORDER BY id`,
    workspace_verifications: `SELECT * FROM workspace_verifications WHERE distributor_id=$1 ORDER BY id`,
    staff_invites: `SELECT id,distributor_id,mobile,role,expires_at,used_at,created_by,created_at FROM staff_invites WHERE distributor_id=$1 ORDER BY id`,
    retailer_links: `SELECT rl.id,rl.shop_id,rl.expires_at,rl.used_at,rl.created_at FROM retailer_links rl JOIN shops s ON s.id=rl.shop_id WHERE s.distributor_id=$1 ORDER BY rl.id`,
    partner_keys: `SELECT id,distributor_id,label,key_prefix,scopes,created_by,created_at,last_used_at,expires_at,revoked_at FROM partner_keys WHERE distributor_id=$1 ORDER BY id`,
    webhook_endpoints: `SELECT id,distributor_id,url,events,active,created_by,created_at,disabled_at FROM webhook_endpoints WHERE distributor_id=$1 ORDER BY id`,
    webhook_deliveries: `SELECT * FROM webhook_deliveries WHERE distributor_id=$1 ORDER BY id`,
    funnel_events: `SELECT * FROM funnel_events WHERE distributor_id=$1 ORDER BY occurred_at`,
  };
  const out: Record<string, string> = {};
  for (const [k, sql] of Object.entries(tables)) out[k + ".json"] = JSON.stringify(await q(sql, [d]));
  const files = Object.keys(tables).map((k) => `- \`${k}.json\``).join("\n");
  out["DATA-DICTIONARY.md"] = `# DueMate workspace export v1

Each JSON file is tenant-scoped rows for this workspace only. Money is
integer taka. Promises/pending cash are not payments; approved credits
reduce debt, not cash received. \`credit_notes.json\` is the
\`invoice_adjustments\` table; \`snapshots.json\` is
\`receivables_snapshots\`; \`workspace.json\` is this workspace's
\`distributors\` row; \`allocated_payments.json\` is the verified-allocation
view over \`payments\` (matched, invoice-linked, operational — or
demo/sandbox on a disposable demo dataset).

## Reconstructing outstanding

For each invoice in \`invoices.json\` whose status is not \`SETTLED\` and
which has no unresolved historical-review hold (see
\`historical_cases.json\`): outstanding += max(amount − allocated −
credited_total, 0), where allocated is the sum of that invoice's rows in
\`allocated_payments.json\`. A reversed allocation
(\`allocation_reversals.json\`) has already been un-matched in
\`payments.json\`, so it is absent from \`allocated_payments.json\` and
needs no further subtraction. \`cash_assignments.json\` explains which
confirmed cash receipt funded which allocation line;
\`confirmations.json\` records retailer balance confirmations (evidence,
not money).

## Files

${files}
- \`DATA-DICTIONARY.md\` (this file)

## Excluded

Secret-bearing columns are never exported: password hashes,
session/retailer-link/staff-invite/capacity-invitation token hashes,
partner key hashes, webhook signing secrets (ciphertext and prefix),
call stream tokens, receipt and agreement verification codes, and
idempotency keys. Excluded tables: sessions and retailer sessions,
login/signup attempts, AI rate limits, manual call leases and auto-call
reservations, command windows, browser-negotiation sessions, retailer
proposals, simulation previews, capacity invitations, delivery photo
bytes (\`deliveries.json\` keeps the evidence metadata and path),
platform admin audit, maintenance runs, dataset settings, and the
global plan/rate-card catalogues (only this workspace's assigned plan
is included, in \`plans.json\`).
`;
  return out;
}

// ---------------------------------------------------------------------------
// Central collection policy gate (v0.23.0 follow-up wiring).
//
// EVERY retailer-contact initiation goes through evaluateCollectionPolicy
// server-side: manual queue call, auto-call dial, retailer-link minting
// (staff and SR), browser-negotiation start, and generic follow-up.
// There is no alternate route around it — the entry points call this
// before minting/dialling/starting, and every decision (allowed AND
// blocked) is recorded in contact_events.
//
// Frequency counts allowed phone/auto calls, SR field visits and
// follow-ups across channels (3 per 7 days by default). Cooldown
// governs generic follow-up/visit cadence; calls keep their designed
// daily caps (manual 1/day/shop, auto maxPerDay/invoice). Failed or
// unreached calls are re-marked and consume neither. Two channels
// are evaluated and recorded but do not themselves start a cooldown:
//  - link minting (minting is not sending; a lost/expired link must be
//    re-issuable without locking the retailer out for the cooldown).
//    Link mints still have their own 7-day cap, so links cannot be
//    spammed around the frequency limit.
//  - browser-negotiation start (the retailer is present with staff;
//    prior counted attempts can still block the start).
// Recording an SR visit that already happened is evidence, not an
// initiation, so it is recorded (and counts) but never blocked —
// blocking the record would destroy the audit trail. Escalations are
// the human-review path itself and are recorded, not blocked.
// ---------------------------------------------------------------------------
export type ContactChannel =
  | "phone_call" | "auto_call" | "retailer_link" | "sr_retailer_link"
  | "browser_negotiation" | "sr_visit" | "follow_up";
const COUNTED_CHANNELS = ["phone_call", "auto_call", "sr_visit", "follow_up"];
const LINK_CHANNELS = ["retailer_link", "sr_retailer_link"];
export interface PolicyDecision {
  allowed: boolean; reason: string; reconsider: string; humanReview: boolean; channel: ContactChannel;
  contactEventId?: number;
}

/** Quiet window: an explicit per-workspace policy row wins; otherwise
 *  the operator's CALL_HOURS window (the same window manual calls
 *  already obey, so the two gates can never disagree); otherwise the
 *  responsible default 20:00–09:00 Asia/Dhaka. */
function quietWindow(settings: any, channel?: ContactChannel): { start: number; end: number } {
  // v0.26.0: one contact window for every channel (lib/contact-window.ts).
  // Bill links used to be exempt when the workspace had no policy row,
  // so "Send bill link" stayed live at 20:50 while calls were refused.
  // Only a retailer-present practice conversation and the frozen
  // auto-call path (its own window, enforced at selection) are exempt,
  // and only without an explicit workspace row.
  if (!settings && (channel === "auto_call" || channel === "browser_negotiation")) return { start: 0, end: 0 };
  return asQuiet(resolveContactWindow(settings));
}

export async function evaluateCollectionPolicy(input: {
  distributorId: number; shopId: number; invoiceId?: number | null;
  actor: string; channel: ContactChannel; intent?: Intent;
  now?: Date; record?: boolean;
  /** Read inside the caller's transaction (record:false only), so the
   *  verdict and the write it guards commit or roll back together. */
  client?: { query: (sql: string, p?: unknown[]) => Promise<any> };
  /** Recording an outcome of contact that already happened: a scheduled
   *  review date governs initiating contact, not recording it. */
  ignoreAwaitingReview?: boolean;
}): Promise<PolicyDecision> {
  // v0.23.5: evaluate+record under a per-shop advisory lock — the
  // frequency cap counted attempts and recorded the new one as
  // separate statements, so concurrent initiations all saw the same
  // count and all passed. Read-only evaluations (record:false) skip
  // the lock; they record nothing and consume no attempt.
  if (input.record === false) return evaluateCollectionPolicyInner(input, input.client);
  return withTx(async (client) => {
    await client.query("SELECT pg_advisory_xact_lock(hashtext('duemate:policy:' || $1::text))", [input.shopId]);
    return evaluateCollectionPolicyInner(input, client);
  });
}
async function evaluateCollectionPolicyInner(input: {
  distributorId: number; shopId: number; invoiceId?: number | null;
  actor: string; channel: ContactChannel; intent?: Intent;
  now?: Date; record?: boolean; ignoreAwaitingReview?: boolean;
}, client?: { query: (sql: string, p?: unknown[]) => Promise<any> }): Promise<PolicyDecision> {
  const now = input.now ?? new Date();
  const invoiceId = input.invoiceId ?? null;
  const isLink = LINK_CHANNELS.includes(input.channel);
  const attemptTypes = isLink ? LINK_CHANNELS : COUNTED_CHANNELS;
  const row = await (client
    ? client.query(`SELECT
    (SELECT row_to_json(s) FROM collection_policy_settings s WHERE s.distributor_id=$1) settings,
    EXISTS(SELECT 1 FROM follow_up_reviews f WHERE f.distributor_id=$1 AND f.invoice_id=$3
      AND f.review_on > ($5::timestamptz AT TIME ZONE 'Asia/Dhaka')::date
      AND f.id=(SELECT max(id) FROM follow_up_reviews WHERE distributor_id=$1 AND invoice_id=$3)) awaiting_review,
    (SELECT ${NO_CONTACT_SQL} FROM shop_permissions p WHERE p.shop_id=$2) withdrawn,
    EXISTS(SELECT 1 FROM disputes ds JOIN invoices i ON i.id=ds.invoice_id
      WHERE i.shop_id=$2 AND ds.status='OPEN' AND ($3::int IS NULL OR ds.invoice_id=$3)) open_dispute,
    EXISTS(SELECT 1 FROM invoices i WHERE i.shop_id=$2 AND i.status='DISPUTED'
      AND ($3::int IS NULL OR i.id=$3)) invoice_disputed,
    EXISTS(SELECT 1 FROM invoices i WHERE i.shop_id=$2 AND i.status='HISTORICAL_REVIEW'
      AND ($3::int IS NULL OR i.id=$3)) historical_review,
    EXISTS(SELECT 1 FROM escalations e JOIN invoices i ON i.id=e.invoice_id
      WHERE i.shop_id=$2 AND e.status='OPEN' AND ($3::int IS NULL OR e.invoice_id=$3)) human_help,
    (SELECT count(*)::int FROM contact_events
      WHERE distributor_id=$1 AND shop_id=$2 AND outcome IN ('allowed','reported')
        AND event_type = ANY($4::text[]) AND created_at > $5::timestamptz - interval '7 days'
        AND created_at <= $5::timestamptz) attempts_7d,
    (SELECT max(created_at) FROM contact_events
      WHERE distributor_id=$1 AND shop_id=$2 AND outcome IN ('allowed','reported')
        AND event_type = $6 AND created_at <= $5::timestamptz) last_counted_at`,
    [input.distributorId, input.shopId, invoiceId, attemptTypes, now.toISOString(), input.channel]).then((r: any) => r.rows[0] ?? null)
    : one<any>(`SELECT
    (SELECT row_to_json(s) FROM collection_policy_settings s WHERE s.distributor_id=$1) settings,
    EXISTS(SELECT 1 FROM follow_up_reviews f WHERE f.distributor_id=$1 AND f.invoice_id=$3
      AND f.review_on > ($5::timestamptz AT TIME ZONE 'Asia/Dhaka')::date
      AND f.id=(SELECT max(id) FROM follow_up_reviews WHERE distributor_id=$1 AND invoice_id=$3)) awaiting_review,
    (SELECT ${NO_CONTACT_SQL} FROM shop_permissions p WHERE p.shop_id=$2) withdrawn,
    EXISTS(SELECT 1 FROM disputes ds JOIN invoices i ON i.id=ds.invoice_id
      WHERE i.shop_id=$2 AND ds.status='OPEN' AND ($3::int IS NULL OR ds.invoice_id=$3)) open_dispute,
    EXISTS(SELECT 1 FROM invoices i WHERE i.shop_id=$2 AND i.status='DISPUTED'
      AND ($3::int IS NULL OR i.id=$3)) invoice_disputed,
    EXISTS(SELECT 1 FROM invoices i WHERE i.shop_id=$2 AND i.status='HISTORICAL_REVIEW'
      AND ($3::int IS NULL OR i.id=$3)) historical_review,
    EXISTS(SELECT 1 FROM escalations e JOIN invoices i ON i.id=e.invoice_id
      WHERE i.shop_id=$2 AND e.status='OPEN' AND ($3::int IS NULL OR e.invoice_id=$3)) human_help,
    (SELECT count(*)::int FROM contact_events
      WHERE distributor_id=$1 AND shop_id=$2 AND outcome IN ('allowed','reported')
        AND event_type = ANY($4::text[]) AND created_at > $5::timestamptz - interval '7 days'
        AND created_at <= $5::timestamptz) attempts_7d,
    (SELECT max(created_at) FROM contact_events
      WHERE distributor_id=$1 AND shop_id=$2 AND outcome IN ('allowed','reported')
        AND event_type = $6 AND created_at <= $5::timestamptz) last_counted_at`,
    [input.distributorId, input.shopId, invoiceId, attemptTypes, now.toISOString(), input.channel]));
  const settings = row?.settings ?? null;
  const quiet = quietWindow(settings, input.channel);
  const lastAt = row?.last_counted_at ? new Date(row.last_counted_at).getTime() : null;
  const decision = collectionPolicy({
    intent: input.intent ?? "normal",
    openDispute: !!(row?.open_dispute || row?.invoice_disputed),
    historicalReview: !!row?.historical_review,
    withdrawn: !!row?.withdrawn,
    humanHelp: !!row?.human_help,
    dhakaHour: Math.floor(contactMinutes(now) / 60),
    dhakaMinutes: contactMinutes(now),
    quietStartMinutes: quiet.start, quietEndMinutes: quiet.end,
    attempts7d: n(row?.attempts_7d),
    // Cooldown governs generic follow-up / field-visit cadence.
    // Calls keep their designed daily caps (manual 1/day/shop,
    // auto maxPerDay/invoice) and link re-issue / retailer-present
    // browser starts must not lock the retailer out; the 7-day
    // frequency cap above still counts every counted channel, so
    // no channel can be spammed around it. Failed/unreached calls
    // are re-marked and never count.
    hoursSinceLast: !["follow_up", "sr_visit"].includes(input.channel) || lastAt === null
      ? null : (now.getTime() - lastAt) / 3600000,
    maxAttempts7d: settings ? Number(settings.max_attempts_7d) : undefined,
    cooldownHours: settings ? Number(settings.cooldown_hours) : undefined,
  });
  const out: PolicyDecision = { ...decision, channel: input.channel };
  if (out.allowed && !input.ignoreAwaitingReview && row?.awaiting_review && attemptTypes === COUNTED_CHANNELS && (input.intent ?? "normal")==="normal") {
    out.allowed=false;
    out.reason="Staff review scheduled";
    out.reconsider="on the agreed review date";
  }
  if (input.record !== false) {
    const inserted = await recordContact(input.distributorId, input.shopId, invoiceId, input.channel, input.actor,
      out.allowed ? "allowed" : "blocked", out.reason, client);
    out.contactEventId = inserted.rows[0]?.id;
  }
  return out;
}

/** Queue-page policy states for many invoices in a fixed number of
 *  queries (no per-row N+1). Read-only: rendering the queue records
 *  nothing. Channel semantics match a follow-up attempt. */
export async function policyStatesForInvoices(
  distributorId: number,
  items: { invoiceId: number; shopId: number }[],
  now: Date = new Date()
): Promise<Map<number, PolicyDecision>> {
  const out = new Map<number, PolicyDecision>();
  if (!items.length) return out;
  const shopIds = [...new Set(items.map((i) => i.shopId))];
  const invoiceIds = items.map((i) => i.invoiceId);
  const [settings, perms, holds, attempts] = await Promise.all([
    one<any>(`SELECT * FROM collection_policy_settings WHERE distributor_id=$1`, [distributorId]),
    q<any>(`SELECT p.shop_id, ${NO_CONTACT_SQL} withdrawn
      FROM shop_permissions p WHERE p.shop_id = ANY($1::int[])`, [shopIds]),
    q<any>(`SELECT i.id,
        (i.status='DISPUTED' OR EXISTS(SELECT 1 FROM disputes ds WHERE ds.invoice_id=i.id AND ds.status='OPEN')) disputed,
        (i.status='HISTORICAL_REVIEW') historical,
        EXISTS(SELECT 1 FROM escalations e WHERE e.invoice_id=i.id AND e.status='OPEN') human
      FROM invoices i WHERE i.id = ANY($1::int[])`, [invoiceIds]),
    q<any>(`SELECT shop_id, count(*) FILTER (WHERE created_at > $3::timestamptz - interval '7 days')::int attempts_7d,
        max(created_at) last_at
      FROM contact_events WHERE distributor_id=$1 AND shop_id = ANY($2::int[])
        AND outcome IN ('allowed','reported') AND event_type = ANY($4::text[]) AND created_at <= $3::timestamptz
      GROUP BY shop_id`, [distributorId, shopIds, now.toISOString(), COUNTED_CHANNELS]),
  ]);
  const permBy = new Map(perms.map((r: any) => [r.shop_id, !!r.withdrawn]));
  const holdBy = new Map(holds.map((r: any) => [r.id, r]));
  const attBy = new Map(attempts.map((r: any) => [r.shop_id, r]));
  const quiet = quietWindow(settings), minutes = contactMinutes(now); // one clock for the whole list
  for (const item of items) {
    const hold = holdBy.get(item.invoiceId);
    const att = attBy.get(item.shopId);
    out.set(item.invoiceId, {
      ...collectionPolicy({
        intent: "normal",
        openDispute: !!hold?.disputed, historicalReview: !!hold?.historical,
        withdrawn: !!permBy.get(item.shopId), humanHelp: !!hold?.human,
        dhakaHour: Math.floor(minutes / 60), dhakaMinutes: minutes,
        quietStartMinutes: quiet.start, quietEndMinutes: quiet.end,
        attempts7d: n(att?.attempts_7d),
        // Queue rows are call follow-ups: daily caps + frequency
        // govern, generic cooldown does not (see gate header).
        hoursSinceLast: null,
        maxAttempts7d: settings ? Number(settings.max_attempts_7d) : undefined,
        cooldownHours: settings ? Number(settings.cooldown_hours) : undefined,
      }),
      channel: "phone_call",
    });
  }
  return out;
}

/** Record a contact that already happened (SR visit) or a protective
 *  event (withdrawal, human-help). Counted channels feed frequency. */
export const recordContactEvent = (
  distributorId: number, shopId: number | null, invoiceId: number | null,
  type: string, actor: string, outcome: string, policy = ""
) => recordContact(distributorId, shopId, invoiceId, type, actor, outcome, policy);

/** Tag an allowed call attempt with its provider SID so the status
 *  callback can re-mark it if the retailer was never reached. */
export const tagContactEventCall = (eventId: number, sid: string) =>
  getPool().query(
    `UPDATE contact_events SET policy_result = policy_result || $2 WHERE id=$1`,
    [eventId, ` [call:${sid}]`]
  );
/** A dial that never happened / never reached the retailer does not
 *  consume frequency or cooldown — same rule as the manual daily cap. */
export const markContactEventOutcome = (eventId: number, outcome: string) =>
  getPool().query(`UPDATE contact_events SET outcome=$2 WHERE id=$1`, [eventId, outcome]);
export const markCallContactUnreached = (sid: string) =>
  getPool().query(
    `UPDATE contact_events SET outcome='unreached'
     WHERE outcome='allowed' AND position('[call:' || $1 || ']' in policy_result) > 0`,
    [sid]
  );

// ---------------------------------------------------------------------------
// Period close-out (accountant view). Opening/actual-closing come from
// dated snapshots only — a missing snapshot is unknown (null), never
// reconstructed or invented. Movements are the real period sources.
// ---------------------------------------------------------------------------
export async function closeOutReport(distributorId: number, from: string, to: string) {
  const [openingSnap, closingSnap, dateSources, unallocatedRow, disputeRow] = await Promise.all([
    one<any>(`SELECT *, captured_at::text AS captured_at_text FROM receivables_snapshots WHERE distributor_id=$1 AND business_date<=$2
      ORDER BY business_date DESC LIMIT 1`, [distributorId, from]),
    one<any>(`SELECT *, captured_at::text AS captured_at_text FROM receivables_snapshots WHERE distributor_id=$1 AND business_date<=$2
      ORDER BY business_date DESC LIMIT 1`, [distributorId, to]),
    periodSources(distributorId, from, to),
    // Confirmed cash receipts not yet allocated to an invoice, minus
    // split-allocation lines already placed. Current figure (the
    // page labels it as of today); there is no dated history for it.
    one<any>(`SELECT coalesce(sum(p.amount),0)::bigint
        - coalesce((SELECT sum(child.amount) FROM cash_assignments ca
            JOIN payments child ON child.id=ca.allocation_payment_id
            JOIN payments parent ON parent.id=ca.payment_id
            JOIN shops s2 ON s2.id=parent.shop_id
            WHERE s2.distributor_id=$1 AND child.matched),0)::bigint AS unallocated
      FROM payments p JOIN shops s ON s.id=p.shop_id CROSS JOIN dataset_settings d
      WHERE s.distributor_id=$1 AND p.source='CASH' AND p.matched AND p.invoice_id IS NULL
        AND (p.environment='operational' OR (p.environment='demo' AND d.disposable))`, [distributorId]),
    one<any>(`SELECT count(*)::int open_disputes FROM disputes ds
      JOIN invoices i ON i.id=ds.invoice_id JOIN shops s ON s.id=i.shop_id
      WHERE s.distributor_id=$1 AND ds.status='OPEN'`, [distributorId]),
  ]);
  const snapDate = (s: any) => (s ? String(s.business_date).slice(0, 10) : null);
  const snapTs = (s: any) => (s?.captured_at ? new Date(s.captured_at).toISOString() : null);
  // Movement window bounds must keep Postgres microsecond precision:
  // JS Date truncates to milliseconds, so an invoice created in the
  // same millisecond as (but before) the opening capture would fall
  // after the truncated bound and be double-counted as a new invoice
  // (CI failure: discrepancy = -invoice amount). Use the raw text.
  const snapTsExact = (s: any) => (s?.captured_at_text ? String(s.captured_at_text) : snapTs(s));
  const opening = openingSnap && snapDate(openingSnap) === from ? Number(openingSnap.total_outstanding) : null;
  const actualClosing = closingSnap && snapDate(closingSnap) === to ? Number(closingSnap.total_outstanding) : null;
  // v0.23.5: when both snapshots are exact, movements are bounded by
  // the captures' timestamps (periodSourcesBetween) — the only window
  // that reconciles against intraday captures. Date-bucketed sources
  // remain the display fallback when a snapshot is missing.
  const sources = opening !== null && actualClosing !== null && snapTs(openingSnap) && snapTs(closingSnap)
    ? await periodSourcesBetween(distributorId, snapTsExact(openingSnap)!, snapTsExact(closingSnap)!)
    : dateSources;
  const base = opening === null ? null : closeOut({
    opening, actualClosing: actualClosing ?? undefined, ...sources,
    pendingCash: closingSnap ? Number(closingSnap.pending_cash) : 0,
    unallocated: n(unallocatedRow?.unallocated),
    disputes: closingSnap ? Number(closingSnap.disputed) : 0,
  });
  // Status breakdown of each snapshot (definition v2 totals count
  // every non-settled remainder, so a dispute/hold transition moves
  // money between these lines and nets to zero in the total).
  const breakdown = (snap: any, total: number | null) => total === null || !snap ? null : {
    undisputed: total - n(snap.disputed) - n(snap.in_review) - n(snap.held),
    disputed: n(snap.disputed), inReview: n(snap.in_review), held: n(snap.held),
  };
  return {
    from, to,
    opening, openingSnapshotDate: snapDate(openingSnap), openingCapturedAt: opening !== null ? snapTs(openingSnap) : null,
    ...sources,
    pendingCash: closingSnap && snapDate(closingSnap) === to ? Number(closingSnap.pending_cash) : null,
    pendingCredits: closingSnap && snapDate(closingSnap) === to ? Number(closingSnap.pending_credits) : null,
    expectedClosing: base ? base.closing : null,
    actualClosing, closingSnapshotDate: snapDate(closingSnap), closingCapturedAt: actualClosing !== null ? snapTs(closingSnap) : null,
    discrepancy: base ? base.discrepancy : null,
    reconciles: base && actualClosing !== null ? base.reconciles : null,
    unallocated: n(unallocatedRow?.unallocated),
    disputedOutstanding: closingSnap && snapDate(closingSnap) === to ? Number(closingSnap.disputed) : null,
    heldOutstanding: closingSnap && snapDate(closingSnap) === to ? n(closingSnap.held) : null,
    openingBreakdown: breakdown(openingSnap, opening),
    closingBreakdown: breakdown(closingSnap, actualClosing),
    statusTransitionNet: 0,
    openDisputes: n(disputeRow?.open_disputes),
  };
}
export type CloseOutReport = Awaited<ReturnType<typeof closeOutReport>>;

// ---------------------------------------------------------------------------
// Guided onboarding (§12): workspace -> shops/import -> review ->
// opening balances -> staff/routes -> first retailer link -> first
// confirmed payment. Every step is derived from real records; demo
// seed data is labelled and never counts as progress.
// ---------------------------------------------------------------------------
export interface OnboardingStep {
  key: string; label: string; hint: string; href: string; done: boolean; evidence: string;
}
export async function onboardingProgress(distributorId: number) {
  const r = await one<any>(`SELECT
    (SELECT name FROM distributors WHERE id=$1) workspace_name,
    (SELECT status FROM distributors WHERE id=$1) workspace_status,
    (SELECT count(*)::int FROM shops WHERE distributor_id=$1) shops,
    (SELECT count(*)::int FROM shops WHERE distributor_id=$1 AND phone='') shops_no_phone,
    (SELECT count(*)::int FROM import_batches WHERE distributor_id=$1) imports,
    (SELECT coalesce(sum(rows_skipped),0)::int FROM import_batches WHERE distributor_id=$1) import_skipped,
    (SELECT count(*)::int FROM invoices WHERE distributor_id=$1) invoices,
    (SELECT coalesce(sum(amount),0)::bigint FROM invoices WHERE distributor_id=$1) invoice_total,
    (SELECT count(*)::int FROM invoices WHERE distributor_id=$1 AND status='HISTORICAL_REVIEW') in_review,
    (SELECT count(*)::int FROM users WHERE distributor_id=$1 AND active) users,
    (SELECT count(*)::int FROM routes WHERE distributor_id=$1) routes,
    (SELECT count(*)::int FROM retailer_links rl JOIN shops s ON s.id=rl.shop_id
      WHERE s.distributor_id=$1) retailer_links,
    (SELECT count(*)::int FROM allocated_payments a JOIN invoices i ON i.id=a.invoice_id
      JOIN shops s ON s.id=i.shop_id WHERE s.distributor_id=$1) confirmed_payments,
    (SELECT coalesce(sum(a.amount),0)::bigint FROM allocated_payments a JOIN invoices i ON i.id=a.invoice_id
      JOIN shops s ON s.id=i.shop_id WHERE s.distributor_id=$1) confirmed_total,
    (SELECT count(*)::int FROM follow_up_reviews WHERE distributor_id=$1) follow_ups,
    (SELECT count(*)::int FROM shops s WHERE s.distributor_id=$1 AND NOT EXISTS
      (SELECT 1 FROM shop_permissions p WHERE p.shop_id=s.id)) shops_no_consent_record`, [distributorId]);
  const demoData = distributorId > 0 ? await isDemoSeedData(distributorId) : false;
  // Sample contamination guard: on the disposable demo dataset the
  // seeded rows are not this workspace's progress.
  const real = (v: number) => (demoData ? 0 : v);
  const shops = real(n(r?.shops)), invoices = real(n(r?.invoices));
  // v0.26.2 wording: real plurals in setup evidence and warnings.
  const plural = (count: number, one: string, many: string) => `${count} ${count === 1 ? one : many}`;
  // v0.25.0 — four steps, in the order a distributor actually works:
  // business details, retailers + invoices, team (optional), first contact.
  const steps: OnboardingStep[] = [
    { key: "workspace", label: "Check your business details", href: "/dashboard/settings",
      hint: "Business name and the owner's mobile number.",
      done: !!r?.workspace_name && !demoData,
      evidence: demoData ? "Not checked for this workspace" : r?.workspace_name ? `${r.workspace_name} (${r.workspace_status ?? "approved"})` : "No workspace found" },
    { key: "records", label: "Add your retailers and their invoices", href: "/dashboard/add-records",
      hint: "Type them in, or import a CSV/Excel file or a khata photo. You review every row before it counts.",
      done: shops > 0 && invoices > 0,
      evidence: shops || invoices ? `${plural(shops, "retailer", "retailers")}, ${plural(invoices, "invoice", "invoices")}, ${plural(real(n(r?.imports)), "import", "imports")}` : "Nothing added yet" },
    { key: "team", label: "Add your team (optional)", href: "/dashboard/team",
      hint: "Accountant, staff and SR accounts, each with only the access their job needs. Skip it if you work alone.",
      done: real(n(r?.users)) > 1 || real(n(r?.routes)) > 0,
      evidence: `${plural(real(n(r?.users)), "active user", "active users")}, ${plural(real(n(r?.routes)), "route", "routes")}` },
    { key: "first-contact", label: "Contact your first retailer", href: "/dashboard/queue",
      hint: "Pick someone from Follow-up, call or visit them, and record what happened — or send them their bill link.",
      done: real(n(r?.follow_ups)) > 0 || real(n(r?.retailer_links)) > 0,
      evidence: real(n(r?.follow_ups)) || real(n(r?.retailer_links))
        ? `${plural(real(n(r?.follow_ups)), "follow-up", "follow-ups")} recorded, ${plural(real(n(r?.retailer_links)), "bill link", "bill links")} sent` : "No contact recorded yet" },
  ];
  const warnings: string[] = [];
  if (demoData) warnings.push("This is the disposable sample dataset. Seeded shops and invoices are sample data and do not count as onboarding progress.");
  if (r?.workspace_status === "trial") warnings.push("Workspace is on trial: bookkeeping is open, but AI-assisted browser negotiation and bKash payment links unlock after approval.");
  if (r?.workspace_status === "suspended") warnings.push("Workspace is suspended: AI-assisted negotiation is off. Contact DueMate support.");
  if (!process.env.RETAILER_LINK_SECRET?.trim()) warnings.push("RETAILER_LINK_SECRET is not set: retailer links use a per-process fallback secret and die on restart. Set it before sending real links.");
  if (shops > 0 && n(r?.shops_no_phone) > 0) warnings.push(`${plural(n(r.shops_no_phone), "shop has", "shops have")} no phone number — follow-up by phone is impossible until one is added.`);
  if (shops > 0 && n(r?.shops_no_consent_record) > 0) warnings.push(`${plural(n(r.shops_no_consent_record), "shop has", "shops have")} no call-permission record — calls stay blocked until the retailer grants permission.`);
  if (invoices > 0 && n(r?.in_review) > 0) warnings.push(`${plural(n(r.in_review), "invoice is", "invoices are")} held for historical review — follow-up on them is blocked until the owner decides.`);
  return { steps, warnings, demoData, doneCount: steps.filter((s) => s.done).length };
}
