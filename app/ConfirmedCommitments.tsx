"use client";
import { useEffect, useState } from "react";
import { dhakaTodayISO, formatDateBD } from "@/lib/dates";
import { applyDeliveryShift, type DeliveryShiftDetail } from "@/lib/delivery-shift";
import { PromiseRow, PromiseTable, rowBtn } from "./PromiseTable";

// v0.27.2 (P1) — the confirmed-commitments list as a client component
// for one reason: when PromisePanel records a late delivery, the
// shifted date must show here immediately, not after a manual
// refresh (live E2E 22 Dec: banner updated, this list still showed
// the old date). PromisePanel broadcasts "duemate:delivery-shift"
// with the server's own shift answer; this list applies it at once
// and drops the override once refreshed props catch up.
//
// "Update" chooses that commitment in PromisePanel (deliveries and closing).
export interface ConfirmedRow {
  id: number;
  shopId?: number;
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

// The first ones are drawn; the rest open under them. Every one is in the
// PromisePanel list either way.
const FIRST = 50;
export default function ConfirmedCommitments({ rows }: { rows: ConfirmedRow[] }) {
  const [all, setAll] = useState(false);
  const [overrides, setOverrides] = useState<Record<number, DeliveryShiftDetail>>({});
  const [picked, setPicked] = useState<number | null>(null);
  useEffect(() => {
    const onShift = (e: Event) => {
      const detail = (e as CustomEvent<DeliveryShiftDetail>).detail;
      if (!detail || typeof detail.promiseId !== "number") return;
      setOverrides((prev) => ({ ...prev, [detail.promiseId]: detail }));
    };
    const onPick = (e: Event) => setPicked((e as CustomEvent<number>).detail);
    window.addEventListener("duemate:delivery-shift", onShift);
    window.addEventListener("duemate:pick-commitment", onPick);
    return () => {
      window.removeEventListener("duemate:delivery-shift", onShift);
      window.removeEventListener("duemate:pick-commitment", onPick);
    };
  }, []);
  if (rows.length === 0) {
    return <p className="py-4 text-[0.95rem] text-vault-muted">No shop has agreed a date yet. Open Follow-up, talk with the shop and save the date they choose. It appears here when they say yes.</p>;
  }
  const today = dhakaTodayISO();
  function pick(id: number) {
    window.dispatchEvent(new CustomEvent("duemate:pick-commitment", { detail: id }));
  }
  return (
    <div>
      <PromiseTable caption="Confirmed commitments">
        {(all ? rows : rows.slice(0, FIRST)).map((row) => {
          const p = applyDeliveryShift(row, overrides[row.id]);
          const on = picked === p.id;
          return (
            <PromiseRow key={p.id} p={p} today={today} kind="agreed" on={on} notes={<>
              {p.originalPromisedDate && p.originalPromisedDate !== p.promisedDate && <span className="block text-[0.85rem] text-vault-muted">moved from {formatDateBD(p.originalPromisedDate)} because the delivery was late</span>}
              {p.deliveryId !== null && (p.deliveryHasEvidence
                ? <span className="block text-[0.85rem] text-vault-muted">Delivery evidence: {p.deliveryEvidenceText || "Photo evidence"}{p.deliveryHasPhoto && <a href={`/api/deliveries/${p.deliveryId}/photo`} className="ml-2 font-semibold text-vault-gold hover:text-vault-goldsoft">View photo →</a>}</span>
                : <span className="block text-[0.85rem] font-semibold text-[#7a5500]">No evidence recorded for this delivery</span>)}</>}>
              <button type="button" aria-pressed={on} onClick={() => pick(p.id)} aria-label={`Update ${p.shopName} ${p.invoiceNumber}`} className={rowBtn}>Update</button>
            </PromiseRow>
          );
        })}
      </PromiseTable>
      {rows.length > FIRST && <button type="button" aria-expanded={all} onClick={() => setAll(!all)} className="min-h-11 text-sm font-semibold text-vault-gold hover:text-vault-goldsoft">{all ? "Show fewer" : `Show all ${rows.length}`}</button>}
    </div>
  );
}
