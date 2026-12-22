"use client";
import { useEffect, useState } from "react";
import { formatDateBD } from "@/lib/dates";
import { formatTaka } from "@/lib/format";
import { applyDeliveryShift, type DeliveryShiftDetail } from "@/lib/delivery-shift";

// v0.27.2 (P1) — the confirmed-commitments list as a client component
// for one reason: when PromisePanel records a late delivery, the
// shifted date must show here immediately, not after a manual
// refresh (live E2E 22 Dec: banner updated, this list still showed
// the old date). PromisePanel broadcasts "duemate:delivery-shift"
// with the server's own shift answer; this list applies it at once
// and drops the override once refreshed props catch up.
export interface ConfirmedRow {
  id: number;
  shopName: string;
  invoiceNumber: string;
  amount: number;
  promisedDate: string;
  originalPromisedDate: string | null;
  outstanding: number;
  deliveryId: number | null;
  deliveryEvidenceText: string;
  deliveryHasPhoto: boolean;
  deliveryHasEvidence: boolean;
}

export default function ConfirmedCommitments({ rows }: { rows: ConfirmedRow[] }) {
  const [overrides, setOverrides] = useState<Record<number, DeliveryShiftDetail>>({});
  useEffect(() => {
    const onShift = (e: Event) => {
      const detail = (e as CustomEvent<DeliveryShiftDetail>).detail;
      if (!detail || typeof detail.promiseId !== "number") return;
      setOverrides((prev) => ({ ...prev, [detail.promiseId]: detail }));
    };
    window.addEventListener("duemate:delivery-shift", onShift);
    return () => window.removeEventListener("duemate:delivery-shift", onShift);
  }, []);
  if (rows.length === 0) {
    return <p className="text-sm text-vault-muted">None open. A commitment appears here after the retailer answers a proposal (their link, or staff-attested in person).</p>;
  }
  return (
    <ul className="mt-2 divide-y divide-hairline rounded-lg border border-hairline bg-vault-panel text-sm">
      {rows.map((row) => {
        const p = applyDeliveryShift(row, overrides[row.id]);
        return (
          <li key={p.id} className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 px-3 py-2">
            <span><b>{p.shopName}</b> · {p.invoiceNumber} · Promised <b>{formatTaka(p.amount)}</b> · Promised for <b>{formatDateBD(p.promisedDate)}</b>
              {p.originalPromisedDate && p.originalPromisedDate !== p.promisedDate ? <span className="text-vault-muted"> (moved from {formatDateBD(p.originalPromisedDate)} because the delivery was late)</span> : null}</span>
            <span className="text-vault-muted">Still owed on the invoice <b>{formatTaka(p.outstanding)}</b></span>
            {p.deliveryId !== null && (p.deliveryHasEvidence
              ? <span className="w-full text-xs text-vault-muted">Delivery evidence: <b className="text-vault-ink">{p.deliveryEvidenceText || "Photo evidence"}</b>{p.deliveryHasPhoto && <a href={`/api/deliveries/${p.deliveryId}/photo`} className="ml-2 font-semibold text-vault-gold hover:text-vault-goldsoft">View photo →</a>}</span>
              : <span className="w-full text-xs font-semibold text-[#7a5500]">No evidence recorded for this delivery</span>)}
          </li>
        );
      })}
    </ul>
  );
}
