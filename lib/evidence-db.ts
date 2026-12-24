// Tenant-scoped queries for the Invoice Resolution Evidence Timeline.
//
// Every query is scoped to the signed-in workspace (distributor_id):
// the invoice is looked up by (distributor_id, number) — invoice
// numbers are only unique per workspace (migration 0013) — and each
// record list joins back to that invoice and re-checks the workspace,
// so one distributor can never read another's evidence by guessing a
// number. A number that exists only in another workspace returns
// null, exactly like a number that does not exist.
//
// This module only reads canonical records and hands them to the pure
// builder in lib/evidence.ts. It writes nothing and keeps no balance
// of its own.

import { getPool } from "./db.ts";
import {
  buildInvoiceEvidence,
  type EvidenceRecords,
  type InvoiceEvidence,
} from "./evidence.ts";

const q = async <T>(sql: string, p: unknown[] = []) =>
  (await getPool().query(sql, p)).rows as T[];
const one = async <T>(sql: string, p: unknown[] = []) =>
  (await q<T>(sql, p))[0] ?? null;
const n = (v: unknown) => Number(v ?? 0);
const iso = (v: unknown): string =>
  v instanceof Date ? v.toISOString() : v === null || v === undefined ? "" : String(v);
const isoOrNull = (v: unknown): string | null => (v ? iso(v) : null);

/** Per-table read cap. One invoice's history is small; the cap only
 *  guards against a pathological record count, and hitting it is
 *  reported (`truncated`) rather than silently dropping evidence. */
export const EVIDENCE_ROW_LIMIT = 1000;

export interface InvoiceSearchRow {
  id: number;
  number: string;
  shopName: string;
  amount: number;
  dueDate: string;
  status: string;
  stillOwed: number;
  verifiedReceived: number;
  creditedTotal: number;
  pendingCash: number;
}

/** Search this workspace's invoices by number or shop name. */
export async function searchInvoicesForEvidence(
  distributorId: number,
  query: string,
  limit = 25
): Promise<InvoiceSearchRow[]> {
  const term = query.trim().slice(0, 80);
  if (!term) return [];
  const rows = await q<any>(
    `SELECT i.id, i.number, s.name AS shop_name, i.amount, i.due_date,
            f.status, f.accounting_remainder - coalesce(f.written_off,0) AS accounting_remainder, f.allocated_total,
            f.credited_total, f.pending_declarations
       FROM invoices i
       JOIN shops s ON s.id = i.shop_id
       JOIN invoice_financial_state f ON f.id = i.id
      WHERE i.distributor_id = $1 AND s.distributor_id = $1
        AND (i.number ILIKE '%' || $2 || '%' OR s.name ILIKE '%' || $2 || '%')
      ORDER BY i.due_date, i.id
      LIMIT $3`,
    [distributorId, term, Math.min(100, Math.max(1, limit))]
  );
  return rows.map((r) => ({
    id: n(r.id),
    number: String(r.number),
    shopName: String(r.shop_name),
    amount: n(r.amount),
    dueDate: iso(r.due_date).slice(0, 10),
    status: String(r.status),
    stillOwed: n(r.accounting_remainder),
    verifiedReceived: n(r.allocated_total),
    creditedTotal: n(r.credited_total),
    pendingCash: n(r.pending_declarations),
  }));
}

export interface InvoiceEvidenceResult {
  evidence: InvoiceEvidence;
  /** True when any record list hit EVIDENCE_ROW_LIMIT. */
  truncated: boolean;
}

/** Full evidence timeline for one invoice number in this workspace,
 *  or null when the workspace has no such invoice. */
export async function getInvoiceEvidence(
  distributorId: number,
  invoiceNumber: string
): Promise<InvoiceEvidenceResult | null> {
  const number = invoiceNumber.trim().slice(0, 80);
  if (!number) return null;
  const inv = await one<any>(
    `SELECT i.id, i.number, i.amount, i.due_date, i.created_at,
            i.credited_total, f.status, f.written_off, s.name AS shop_name, s.id AS shop_id
       FROM invoices i
       JOIN shops s ON s.id = i.shop_id
       JOIN invoice_financial_state f ON f.id = i.id
      WHERE i.distributor_id = $1 AND s.distributor_id = $1 AND upper(i.number) = upper($2)`,
    [distributorId, number]
  );
  if (!inv) return null;
  const invoiceId = n(inv.id);
  const origDue = await one<any>(
    `SELECT d.decision->>'originalDueDate' AS original_due_date
       FROM deliveries d JOIN promises p ON p.id = d.promise_id
      WHERE p.invoice_id = $1 AND d.decision->>'originalDueDate' IS NOT NULL
      ORDER BY d.id LIMIT 1`,
    [invoiceId]
  );
  const lim = EVIDENCE_ROW_LIMIT;

  const [
    invoiceEvents, confirmations, disputes, promises, payments,
    cashAssignments, reversals, adjustments, fieldVisits, deliveries, contactEvents,
  ] = await Promise.all([
    q<any>(
      `SELECT e.id, e.actor, e.kind, e.details, e.effective_at
         FROM invoice_events e JOIN invoices i ON i.id = e.invoice_id
        WHERE e.invoice_id = $1 AND i.distributor_id = $2
        ORDER BY e.effective_at, e.id LIMIT $3`,
      [invoiceId, distributorId, lim]
    ),
    q<any>(
      `SELECT c.id, c.amount, c.note, c.balance_version, c.created_at
         FROM confirmations c JOIN invoices i ON i.id = c.invoice_id
        WHERE c.invoice_id = $1 AND i.distributor_id = $2
        ORDER BY c.created_at, c.id LIMIT $3`,
      [invoiceId, distributorId, lim]
    ),
    q<any>(
      `SELECT d.id, d.reason, d.category, d.status, d.resolution_note, d.created_at
         FROM disputes d JOIN invoices i ON i.id = d.invoice_id
        WHERE d.invoice_id = $1 AND i.distributor_id = $2
        ORDER BY d.created_at, d.id LIMIT $3`,
      [invoiceId, distributorId, lim]
    ),
    q<any>(
      `SELECT p.id, p.amount, p.promised_date, p.status, p.expired_at,
              p.original_promised_date, p.confirmation_source, p.created_at
         FROM promises p JOIN invoices i ON i.id = p.invoice_id
        WHERE p.invoice_id = $1 AND i.distributor_id = $2
        ORDER BY p.created_at, p.id LIMIT $3`,
      [invoiceId, distributorId, lim]
    ),
    q<any>(
      `SELECT p.id, p.amount, p.source, p.reference, p.matched, p.environment,
              p.paid_at, p.created_at,
              EXISTS (SELECT FROM allocated_payments a WHERE a.id = p.id) AS allocated,
              EXISTS (SELECT FROM allocation_reversals r WHERE r.payment_id = p.id) AS reversed,
              (SELECT e.code FROM agreement_evidence e WHERE e.payment_id = p.id AND e.kind = 'payment' ORDER BY e.issued_at DESC LIMIT 1) AS receipt_code
         FROM payments p JOIN invoices i ON i.id = p.invoice_id
        WHERE p.invoice_id = $1 AND i.distributor_id = $2
        ORDER BY p.created_at, p.id LIMIT $3`,
      [invoiceId, distributorId, lim]
    ),
    q<any>(
      `SELECT ca.id, ca.payment_id, ca.allocation_payment_id, ca.amount,
              ca.reason, ca.remaining, ca.created_at, u.username AS actor_name
         FROM cash_assignments ca
         JOIN invoices i ON i.id = ca.invoice_id
         LEFT JOIN users u ON u.id = ca.actor_id
        WHERE ca.invoice_id = $1 AND i.distributor_id = $2
        ORDER BY ca.created_at, ca.id LIMIT $3`,
      [invoiceId, distributorId, lim]
    ),
    q<any>(
      `SELECT r.payment_id, r.reason, r.original_amount, r.created_at,
              u.username AS actor_name
         FROM allocation_reversals r
         JOIN payments p ON p.id = r.payment_id
         JOIN invoices i ON i.id = p.invoice_id
         LEFT JOIN users u ON u.id = r.actor
        WHERE p.invoice_id = $1 AND i.distributor_id = $2
        ORDER BY r.created_at, r.payment_id LIMIT $3`,
      [invoiceId, distributorId, lim]
    ),
    q<any>(
      `SELECT a.id, a.reference, a.category, a.description, a.amount, a.reason,
              a.status, a.created_at, a.decided_at, a.decision_note
         FROM invoice_adjustments a
        WHERE a.invoice_id = $1 AND a.distributor_id = $2
        ORDER BY a.created_at, a.id LIMIT $3`,
      [invoiceId, distributorId, lim]
    ),
    q<any>(
      `SELECT v.id, v.outcome, v.proposed_amount, v.proposed_date, v.note,
              v.created_at, v.reviewed_at, v.review_note,
              u.username AS recorded_by_name
         FROM field_visits v
         LEFT JOIN users u ON u.id = v.recorded_by
        WHERE v.invoice_id = $1 AND v.distributor_id = $2
        ORDER BY v.created_at, v.id LIMIT $3`,
      [invoiceId, distributorId, lim]
    ),
    q<any>(
      `SELECT d.id, d.delivery_date, d.expected_delivery_date, d.products, d.decision, d.created_at
         FROM deliveries d JOIN promises p ON p.id=d.promise_id JOIN invoices i ON i.id=p.invoice_id
        WHERE p.invoice_id=$1 AND i.distributor_id=$2 ORDER BY d.created_at,d.id LIMIT $3`,
      [invoiceId, distributorId, lim]
    ),
    q<any>(
      `SELECT c.id, c.event_type, c.actor, c.outcome, c.policy_result, c.created_at
         FROM contact_events c
        WHERE c.invoice_id = $1 AND c.distributor_id = $2
        ORDER BY c.created_at, c.id LIMIT $3`,
      [invoiceId, distributorId, lim]
    ),
  ]);

  const lists = [
    invoiceEvents, confirmations, disputes, promises, payments,
    cashAssignments, reversals, adjustments, fieldVisits, contactEvents, deliveries,
  ];
  const truncated = lists.some((l) => l.length >= lim);

  const records: EvidenceRecords = {
    invoiceEvents: invoiceEvents.map((r) => ({
      id: n(r.id), actor: String(r.actor), kind: String(r.kind),
      details: (r.details ?? null) as Record<string, unknown> | null,
      effectiveAt: iso(r.effective_at),
    })),
    confirmations: confirmations.map((r) => ({
      id: n(r.id), amount: n(r.amount), note: String(r.note ?? ""),
      balanceVersion: r.balance_version === null ? null : n(r.balance_version),
      createdAt: iso(r.created_at),
    })),
    disputes: disputes.map((r) => ({
      id: n(r.id), reason: String(r.reason), category: String(r.category),
      status: String(r.status), resolutionNote: String(r.resolution_note ?? ""),
      createdAt: iso(r.created_at),
    })),
    promises: promises.map((r) => ({
      id: n(r.id), amount: n(r.amount),
      promisedDate: iso(r.promised_date).slice(0, 10),
      status: String(r.status), expiredAt: isoOrNull(r.expired_at),
      originalPromisedDate: r.original_promised_date
        ? iso(r.original_promised_date).slice(0, 10) : null,
      confirmationSource: String(r.confirmation_source ?? ""),
      createdAt: iso(r.created_at),
    })),
    payments: payments.map((r) => ({
      id: n(r.id), amount: n(r.amount), source: String(r.source),
      reference: String(r.reference ?? ""), matched: r.matched === true,
      environment: String(r.environment ?? ""),
      paidAt: iso(r.paid_at).slice(0, 10), createdAt: iso(r.created_at),
      allocated: r.allocated === true, reversed: r.reversed === true,
      receiptCode: r.receipt_code ?? null,
    })),
    cashAssignments: cashAssignments.map((r) => ({
      id: n(r.id), paymentId: n(r.payment_id),
      allocationPaymentId: r.allocation_payment_id === null ? null : n(r.allocation_payment_id),
      amount: n(r.amount), reason: String(r.reason),
      actorName: r.actor_name ? String(r.actor_name) : null,
      remaining: n(r.remaining), createdAt: iso(r.created_at),
    })),
    reversals: reversals.map((r) => ({
      paymentId: n(r.payment_id),
      actorName: r.actor_name ? String(r.actor_name) : null,
      reason: String(r.reason), originalAmount: n(r.original_amount),
      createdAt: iso(r.created_at),
    })),
    adjustments: adjustments.map((r) => ({
      id: n(r.id), reference: String(r.reference), category: String(r.category),
      description: String(r.description), amount: n(r.amount),
      reason: String(r.reason), status: String(r.status),
      createdAt: iso(r.created_at), decidedAt: isoOrNull(r.decided_at),
      decisionNote: String(r.decision_note ?? ""),
    })),
    fieldVisits: fieldVisits.map((r) => ({
      id: n(r.id), outcome: String(r.outcome),
      proposedAmount: r.proposed_amount === null ? null : n(r.proposed_amount),
      proposedDate: r.proposed_date ? iso(r.proposed_date).slice(0, 10) : null,
      note: String(r.note ?? ""),
      recordedByName: r.recorded_by_name ? String(r.recorded_by_name) : null,
      createdAt: iso(r.created_at), reviewedAt: isoOrNull(r.reviewed_at),
      reviewNote: String(r.review_note ?? ""),
    })),
    deliveries: deliveries.map((r) => ({
      id: n(r.id), deliveryDate: iso(r.delivery_date).slice(0,10),
      expectedDate: r.expected_delivery_date ? iso(r.expected_delivery_date).slice(0,10) : null,
      products: String(r.products ?? ""), decision: (r.decision ?? null) as Record<string, unknown> | null,
      createdAt: iso(r.created_at),
    })),
    contactEvents: contactEvents.map((r) => ({
      id: n(r.id), eventType: String(r.event_type), actor: String(r.actor),
      outcome: String(r.outcome), policyResult: String(r.policy_result ?? ""),
      createdAt: iso(r.created_at),
    })),
  };

  const evidence = buildInvoiceEvidence(
    {
      id: invoiceId,
      number: String(inv.number),
      shopName: String(inv.shop_name),
      shopId: n(inv.shop_id),
      amount: n(inv.amount),
      dueDate: iso(inv.due_date).slice(0, 10),
      originalDueDate: origDue?.original_due_date ? String(origDue.original_due_date).slice(0, 10) : null,
      status: String(inv.status),
      createdAt: iso(inv.created_at),
      creditedTotal: n(inv.credited_total),
      writtenOff: n(inv.written_off),
    },
    records
  );
  return { evidence, truncated };
}
