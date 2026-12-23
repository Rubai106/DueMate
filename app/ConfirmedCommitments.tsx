"use client";
import { useEffect, useState } from "react";
import { dhakaTodayISO, formatDateBD } from "@/lib/dates";
import { formatTaka } from "@/lib/format";
import { applyDeliveryShift, type DeliveryShiftDetail } from "@/lib/delivery-shift";
import { Chip, moneyCls, tableCls, tdCls, thCls } from "./dashboard/kit";

// v0.27.2 (P1) — the confirmed-commitments list as a client component
// for one reason: when PromisePanel records a late delivery, the
// shifted date must show here immediately, not after a manual
// refresh (live E2E 22 Dec: banner updated, this list still showed
// the old date). PromisePanel broadcasts "duemate:delivery-shift"
// with the server's own shift answer; this list applies it at once
// and drops the override once refreshed props catch up.
//
// v0.28.0 — a table, and each row's "Update" chooses that commitment in
// PromisePanel (deliveries and closing), so nobody hunts for it in a select.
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
  const [picked, setPicked] = useState<number | null>(rows[0]?.id ?? null);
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
    return <p className="text-sm text-vault-muted">No shop has agreed a date yet. Open Follow-up, talk with the shop and save the date they choose. It appears here when they say yes.</p>;
  }
  const today = dhakaTodayISO();
  function pick(id: number) {
    window.dispatchEvent(new CustomEvent("duemate:pick-commitment", { detail: id }));
    // Beside the table on a wide screen; below it on a phone.
    const panel = document.getElementById("deliveries");
    const top = panel?.getBoundingClientRect().top ?? 0;
    if (panel && (top < 0 || top > window.innerHeight - 300)) panel.scrollIntoView({ block: "start" });
    document.getElementById("commitment-pick")?.focus({ preventScroll: true });
  }
  return (
    <div className="-mx-4 -my-3">
      <table className={tableCls}>
        <caption className="sr-only">Confirmed commitments</caption>
        <thead><tr>
          <th scope="col" className={thCls + " pl-4"}>Retailer</th>
          <th scope="col" className={thCls + " hidden sm:table-cell"}>Bill</th>
          <th scope="col" className={thCls + " text-right"}>Promised</th>
          <th scope="col" className={thCls + " hidden sm:table-cell"}>Promised for</th>
          <th scope="col" className={thCls + " hidden text-right sm:table-cell"}>Still owed</th>
          <th scope="col" className={thCls + " pr-4"}><span className="sr-only">Action</span></th>
        </tr></thead>
        <tbody>
          {rows.map((row) => {
            const p = applyDeliveryShift(row, overrides[row.id]);
            const on = picked === p.id;
            const moved = p.originalPromisedDate && p.originalPromisedDate !== p.promisedDate
              ? <span className="mt-0.5 block text-xs text-vault-muted">moved from {formatDateBD(p.originalPromisedDate)} because the delivery was late</span> : null;
            return (
              <tr key={p.id} className={`[&:last-child>td]:border-b-0 ${on ? "bg-accent-soft/40" : ""}`}>
                <td className={tdCls + " pl-4 align-middle"}>
                  <span className="font-semibold">{p.shopName}</span>
                  <span className="block text-xs text-vault-muted sm:hidden">{p.invoiceNumber}</span><span className="block text-xs text-vault-muted sm:hidden">{formatTaka(p.outstanding)} still owed</span>
                  {p.deliveryId !== null && (p.deliveryHasEvidence
                    ? <span className="block text-xs text-vault-muted">Delivery evidence: {p.deliveryEvidenceText || "Photo evidence"}{p.deliveryHasPhoto && <a href={`/api/deliveries/${p.deliveryId}/photo`} className="ml-2 font-semibold text-vault-gold hover:text-vault-goldsoft">View photo →</a>}</span>
                    : <span className="block text-xs font-semibold text-[#7a5500]">No evidence recorded for this delivery</span>)}
                </td>
                <td className={tdCls + " hidden whitespace-nowrap align-middle text-vault-muted sm:table-cell"}>{p.invoiceNumber}</td>
                <td className={`${tdCls} ${moneyCls} align-middle font-semibold`}>{formatTaka(p.amount)}
                  <span className="block font-vaultbody text-xs font-normal text-vault-muted sm:hidden"><span className="whitespace-nowrap">by {formatDateBD(p.promisedDate)}</span>{moved}</span></td>
                <td className={tdCls + " hidden align-middle sm:table-cell"}>
                  <span className="inline-flex flex-wrap items-center gap-2 whitespace-nowrap">{formatDateBD(p.promisedDate)}{p.promisedDate === today && <Chip tone="warn">Today</Chip>}</span>{moved}</td>
                <td className={`${tdCls} ${moneyCls} hidden align-middle text-vault-muted sm:table-cell`}>{formatTaka(p.outstanding)}</td>
                <td className={tdCls + " w-px pr-4 text-right align-middle"}>
                  <button type="button" aria-pressed={on} onClick={() => pick(p.id)} aria-label={`Update ${p.shopName} ${p.invoiceNumber}`}
                    className="min-h-11 rounded-lg px-2 text-sm font-semibold text-vault-gold hover:bg-accent-soft focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-vault-gold sm:min-h-9">Update</button></td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
