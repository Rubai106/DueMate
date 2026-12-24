import type { ReactNode } from "react";
import { formatDateBD } from "@/lib/dates";
import { dayWords, daysFrom } from "@/lib/day-words";
import { formatTaka } from "@/lib/format";
import { FILL } from "./dashboard/charts";
import { Avatar, moneyCls, tableCls, tdCls, thCls } from "./dashboard/kit";

// One table shape for every promise, so waiting, agreed and passed dates line
// up under each other. On a phone a row becomes two columns.
export function PromiseTable({ caption, children }: { caption: string; children: ReactNode }) {
  return (
    <table className={`${tableCls} sm:table-fixed`}>
      <caption className="sr-only">{caption}</caption>
      <thead className="max-sm:sr-only"><tr>
        <th scope="col" className={thCls + " pl-0"}>Shop and bill</th>
        <th scope="col" className={thCls + " w-36"}>Promised for</th>
        <th scope="col" className={thCls + " w-28 !text-right"}>Promised</th>
        <th scope="col" className={thCls + " w-44 max-lg:hidden"}>Still owed</th>
        <th scope="col" className={thCls + " w-52 pr-0"}><span className="sr-only">Action</span></th>
      </tr></thead>
      <tbody>{children}</tbody>
    </table>
  );
}

export function PromiseRow({ p, today, kind, on = false, notes, children }: {
  p: { shopId?: number; shopName: string; invoiceNumber: string; amount: number; promisedDate: string; outstanding: number | null };
  today: string; kind: "agreed" | "waiting" | "missed"; on?: boolean; notes?: ReactNode; children?: ReactNode;
}) {
  const cell = "max-sm:block max-sm:border-0 max-sm:p-0 align-middle";
  const near = daysFrom(p.promisedDate, today), part = p.outstanding ? Math.min(1, p.amount / p.outstanding) * 100 : 0;
  return (
    <tr className={`max-sm:grid max-sm:grid-cols-[minmax(0,1fr)_auto] max-sm:gap-x-3 max-sm:border-b max-sm:border-hairline max-sm:py-3 ${on ? "bg-accent-soft/40" : ""}`}>
      <td className={`${tdCls} ${cell} pl-0`}>
        <span className="flex items-center gap-3"><Avatar name={p.shopName} /><span className="min-w-0 [overflow-wrap:anywhere]">
          {p.shopId ? <a href={`/dashboard/shops/${p.shopId}`} className="block text-[0.98rem] font-semibold hover:text-vault-gold">{p.shopName}</a> : <b className="block text-[0.98rem] font-semibold">{p.shopName}</b>}
          <span className="block text-[0.85rem] text-vault-muted">{p.invoiceNumber}</span>{notes}</span></span>
      </td>
      <td className={`${tdCls} ${cell} max-sm:col-start-1 max-sm:row-start-2 max-sm:pl-[3.25rem]`}>
        <b className={`block font-semibold ${kind === "missed" ? "text-[#a1261b]" : near === 0 ? "text-[#8a5200]" : kind === "agreed" ? "text-[#24466b]" : ""}`}>{dayWords(p.promisedDate, today).replace(/^./, (c) => c.toUpperCase())}</b>
        <span className="block whitespace-nowrap text-[0.85rem] text-vault-muted">{formatDateBD(p.promisedDate)}</span>
      </td>
      <td className={`${tdCls} ${cell} ${moneyCls} text-[1.02rem] font-semibold max-sm:col-start-2 max-sm:row-start-1`}>{formatTaka(p.amount)}
        {p.outstanding !== null && <span className="block whitespace-nowrap font-vaultbody text-[0.82rem] font-normal text-vault-muted lg:hidden">of {formatTaka(p.outstanding)}</span>}</td>
      <td className={`${tdCls} ${cell} max-lg:!hidden`}>{p.outstanding !== null && <>
        <span aria-hidden="true" className="mb-1 block h-1.5 overflow-hidden rounded-full bg-[#e8eeeb]"><span className={`bar-x block h-full rounded-full ${FILL[kind === "agreed" ? "info" : kind === "missed" ? "stop" : "muted"]}`} style={{ width: `${part}%` }} /></span>
        <span className="tabular-nums text-vault-muted">{formatTaka(p.outstanding)}</span></>}</td>
      <td className={`${tdCls} ${cell} pr-0 text-right max-sm:col-start-2 max-sm:row-start-2 max-sm:self-center`}><span className="inline-flex flex-wrap justify-end gap-2">{children}</span></td>
    </tr>
  );
}
export const rowBtn = "inline-flex min-h-11 items-center whitespace-nowrap rounded-lg border border-hairline bg-surface px-3.5 text-sm font-semibold hover:border-vault-gold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-vault-gold disabled:cursor-not-allowed disabled:text-vault-muted/60";
