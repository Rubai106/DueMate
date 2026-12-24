"use client";
import { Fragment, useState } from "react";
import { formatTaka } from "@/lib/format";

// The unpaid bills of a statement. On screen: one bar of where the money stands,
// parts that narrow the list, and rows that open. On paper: always every bill,
// with all columns, whatever was chosen on screen.
export interface StatementBill { id: number; number: string; due: string; late: number; disputed: boolean; amount: number; paid: number; credit: number; waiting: number; left: number; payments: { id: string; on: string; how: string; amount: number }[] }
type Key = "all" | "late" | "waiting" | "paid" | "credit";
const T = {
  en: { bill: "Bill", due: "Due date", amount: "Amount", paid: "Paid", credit: "Credit", left: "Still owed", disputed: "Under dispute", waiting: "Waiting", late: "Late", all: "All unpaid bills", show: "Show bills", count: (n: number, of: number) => `Showing ${n} of ${of} unpaid bills`, days: (n: number) => `${n} day${n === 1 ? "" : "s"} late`, noPay: "No confirmed payment on this bill yet.", older: "Older payments on this bill are in Paid but not listed here.", got: "Confirmed payments on this bill" },
  bn: { bill: "বিল", due: "শেষ তারিখ", amount: "টাকা", paid: "দেওয়া হয়েছে", credit: "ছাড়", left: "বাকি", disputed: "আপত্তি চলছে", waiting: "অপেক্ষায়", late: "দেরি হয়েছে", all: "বাকি থাকা সব বিল", show: "বিল দেখুন", count: (n: number, of: number) => `বাকি থাকা ${of}টির মধ্যে ${n}টি বিল`, days: (n: number) => `${n} দিন দেরি`, noPay: "এই বিলে এখনও নিশ্চিত হওয়া কোনো টাকা নেই।", older: "এই বিলের পুরোনো টাকা মোট হিসাবে আছে, এখানে আলাদা করে দেখানো হয়নি।", got: "এই বিলে নিশ্চিত হওয়া টাকা" },
};
const FILL: Record<string, string> = { all: "bg-[#33423b]", late: "", waiting: "bg-[#e0a21b]", paid: "bg-[#0b7a54]", credit: "bg-[#b7c3bd]" };
/** Keep a normal bill number in one piece; only a very long one may break. */
const keepWhole = (n: string) => (n.length <= 18 ? "whitespace-nowrap" : "[overflow-wrap:anywhere]");

export default function StatementBills({ bills, lang }: { bills: StatementBill[]; lang: "en" | "bn" }) {
  const t = T[lang], [on, setOn] = useState<Key>("all"), [open, setOpen] = useState<number | null>(null);
  const has = (b: StatementBill, k: Key) => k === "all" || (k === "late" ? b.late > 0 : b[k] > 0);
  const total = (k: Key) => bills.reduce((n, b) => n + (k === "all" || k === "late" ? (has(b, k) ? b.left : 0) : b[k]), 0);
  const parts = (["all", "late", "waiting", "paid", "credit"] as Key[]).filter((k) => k === "all" || total(k) > 0), shown = bills.filter((b) => has(b, on)).length;
  const label: Record<Key, string> = { all: t.all, late: t.late, waiting: t.waiting, paid: t.paid, credit: t.credit };
  const bar: [Key, number][] = [["paid", total("paid")], ["credit", total("credit")], ["waiting", total("waiting")], ["all", total("all") - total("waiting")]], sum = Math.max(1, bar.reduce((n, [, v]) => n + v, 0));
  const th = "border-b border-ink/40 py-2 pr-3 text-left text-[0.8rem] font-semibold last:pr-0", td = "py-2 pr-3 align-top last:pr-0", num = " whitespace-nowrap !text-right tabular-nums", wide = " max-sm:hidden print:table-cell";
  return (
    <>
      <div className="mt-3 print:hidden">
        <div aria-hidden="true" className="flex h-4 gap-0.5 overflow-hidden rounded-full bg-hairline">
          {bar.filter(([, v]) => v > 0).map(([k, v]) => <span key={k} onClick={() => setOn(k)} className={`h-full min-w-1.5 cursor-pointer transition-opacity ${FILL[k]} ${on === k || on === "all" || (on === "late" && k === "all") ? "" : "opacity-30"}`} style={{ width: `${(v / sum) * 100}%` }} />)}
        </div>
        <div role="group" aria-label={t.show} className="mt-3 grid grid-cols-2 gap-2 sm:flex sm:flex-wrap">
          {parts.map((k) => (
            <button key={k} type="button" aria-pressed={on === k} onClick={() => setOn(k)} className={`min-h-11 rounded-lg border px-3 py-1.5 text-left text-sm transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent ${k === "all" ? "max-sm:col-span-2" : ""} ${on === k ? "border-ink bg-[#f3f7f5]" : "border-hairline hover:border-accent"}`}>
              <span className="flex items-center gap-1.5 text-muted">{FILL[k] && <span aria-hidden="true" className={`h-2.5 w-2.5 shrink-0 rounded-full ${FILL[k]}`} />}{label[k]}</span><b className="font-semibold tabular-nums">{formatTaka(total(k))}</b>
            </button>
          ))}
        </div>
        <p role="status" className="mt-2 text-sm text-muted">{on === "all" ? "" : t.count(shown, bills.length)}</p>
      </div>
      <table className="mt-1 w-full border-collapse">
        <thead><tr><th scope="col" className={th}>{t.bill}</th><th scope="col" className={th + wide}>{t.due}</th><th scope="col" className={`${th}${num}${wide}`}>{t.amount}</th><th scope="col" className={`${th}${num}${wide}`}>{t.paid}</th><th scope="col" className={`${th}${num}${wide}`}>{t.credit}</th><th scope="col" className={th + num}>{t.left}</th></tr></thead>
        <tbody>
          {bills.map((b) => {
            const isOpen = open === b.id, hide = has(b, on) ? "" : "hidden print:table-row";
            return (
              <Fragment key={b.id}>
                <tr className={`break-inside-avoid border-b border-hairline ${hide}`}>
                  <td className={td}>
                    <button type="button" aria-expanded={isOpen} aria-controls={`bill-more-${b.id}`} onClick={() => setOpen(isOpen ? null : b.id)} className={`-my-2 inline-flex min-h-11 items-center gap-2 text-left font-semibold hover:text-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent print:hidden ${keepWhole(b.number)}`}>{b.number}<span aria-hidden="true" className={`text-accent transition-transform ${isOpen ? "rotate-90" : ""}`}>›</span></button>
                    <span className={`hidden print:inline ${keepWhole(b.number)}`}>{b.number}</span>
                    <span className="block text-sm text-muted sm:hidden print:hidden">{b.due}</span>
                    {b.disputed && <span className="block text-[0.82rem] text-[#8e2318]">{t.disputed}</span>}
                    {b.late > 0 && <span className="block text-[0.82rem] font-semibold text-[#6b4a00]">{t.days(b.late)}</span>}
                  </td>
                  <td className={`${td}${wide} whitespace-nowrap`}>{b.due}</td><td className={`${td}${num}${wide}`}>{formatTaka(b.amount)}</td><td className={`${td}${num}${wide}`}>{formatTaka(b.paid)}</td><td className={`${td}${num}${wide}`}>{formatTaka(b.credit)}</td><td className={`${td}${num} font-semibold`}>{formatTaka(b.left)}</td>
                </tr>
                {isOpen && has(b, on) && (
                  <tr id={`bill-more-${b.id}`} className="border-b border-hairline print:hidden"><td colSpan={6} className="pb-3">
                    <div className="rounded-lg bg-[#f3f7f5] px-4 py-3 text-sm">
                      <dl className="grid gap-y-1 sm:hidden">{([[t.amount, b.amount], [t.paid, b.paid], [t.credit, b.credit], [t.left, b.left]] as const).map(([k, v]) => <div key={k} className="flex justify-between gap-3"><dt className="text-muted">{k}</dt><dd className="tabular-nums">{formatTaka(v)}</dd></div>)}</dl>
                      {b.waiting > 0 && <p className="mt-1 flex justify-between gap-3 font-semibold text-[#6b4a00] sm:mt-0"><span>{t.waiting}</span><span className="tabular-nums">{formatTaka(b.waiting)}</span></p>}
                      {b.payments.length === 0 ? <p className="mt-1 text-muted">{b.paid > 0 ? t.older : t.noPay}</p> : <><p className="mt-2 font-semibold sm:mt-0">{t.got}</p><ul>{b.payments.map((x) => <li key={x.id} className="mt-1 flex justify-between gap-3"><span>{x.on} · {x.how}</span><span className="tabular-nums">{formatTaka(x.amount)}</span></li>)}</ul>{b.payments.reduce((n, x) => n + x.amount, 0) < b.paid && <p className="mt-1 text-muted">{t.older}</p>}</>}
                    </div>
                  </td></tr>
                )}
              </Fragment>
            );
          })}
        </tbody>
      </table>
    </>
  );
}
