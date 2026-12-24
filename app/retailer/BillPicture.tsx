"use client";
import { useId, useState } from "react";
import { formatTaka } from "@/lib/format";

// All the shop's bills as one bar. Each part is a button: it says in plain words
// what that money is and which bills it is on. Reported cash is drawn INSIDE what
// is still owed, because it is not received until the distributor confirms it.
type Key = "owed" | "waiting" | "paid" | "credit";
export interface PictureBill { id: number; number: string; owed: number; waiting: number; paid: number; credit: number }
const DOT: Record<Key, string> = { owed: "bg-[#33423b]", waiting: "bg-[#e0a21b]", paid: "bg-[#0b7a54]", credit: "bg-[#b7c3bd]" };
const LABEL: Record<Key, [string, string]> = { owed: ["বাকি", "Still owed"], waiting: ["অপেক্ষায়", "Waiting"], paid: ["পরিশোধ", "Paid"], credit: ["ফেরত/ছাড়", "Credit"] };
const SAY: Record<Key, [string, string]> = {
  owed: ["এই টাকা এখনও দিতে হবে। শুধু যাচাই করা পরিশোধ বাদ দেওয়া হয়েছে।", "You still have to pay this. Only verified payments are deducted."],
  waiting: ["নগদ দেওয়া হয়েছে বলে লেখা আছে। পরিবেশক মিলিয়ে দেখলে তবেই বাকি কমবে; ততক্ষণ এটা বাকির মধ্যেই আছে।", "Reported as handed over in cash. It is still part of what you owe until your distributor confirms it."],
  paid: ["পরিবেশক এই টাকা পেয়েছেন এবং মিলিয়ে দেখেছেন।", "Your distributor received this and checked it."],
  credit: ["মাল ফেরত, নষ্ট বা ছাড়ের জন্য বাদ দেওয়া হয়েছে।", "Taken off for returns, damage or a discount."],
};
const NONE: Record<Key, [string, string]> = {
  owed: ["কিছু বাকি নেই।", "You owe nothing."], waiting: ["যাচাইয়ের অপেক্ষায় কোনো টাকা নেই।", "No money is waiting to be checked."],
  paid: ["এখনও কোনো যাচাই করা পরিশোধ নেই।", "No verified payment yet."], credit: ["", ""],
};

export default function BillPicture({ bills, bn }: { bills: PictureBill[]; bn: boolean }) {
  const [on, setOn] = useState<Key>("owed"), id = useId(), w = (p: [string, string]) => p[bn ? 0 : 1];
  const sum = (k: Key) => bills.reduce((n, b) => n + b[k], 0);
  const total: Record<Key, number> = { owed: sum("owed"), waiting: sum("waiting"), paid: sum("paid"), credit: sum("credit") };
  const keys: Key[] = ["owed", "waiting", "paid", ...(total.credit > 0 ? (["credit"] as const) : [])];
  // Left to right: taken off already, then what is left, the reported part last.
  const bar: [Key, number][] = [["paid", total.paid], ["credit", total.credit], ["waiting", total.waiting], ["owed", total.owed - total.waiting]];
  const all = Math.max(1, bar.reduce((n, [, v]) => n + v, 0)), lit = (k: Key) => k === on || (on === "owed" && k === "waiting");
  const here = bills.filter((b) => b[on] > 0);
  return (
    <div className="mt-4">
      <div aria-hidden="true" className="flex h-4 gap-0.5 overflow-hidden rounded-full bg-hairline">
        {bar.filter(([, v]) => v > 0).map(([k, v]) => <span key={k} onClick={() => setOn(k)} className={`h-full min-w-1.5 cursor-pointer transition-opacity ${DOT[k]} ${lit(k) ? "" : "opacity-30"}`} style={{ width: `${(v / all) * 100}%` }} />)}
      </div>
      <div role="group" aria-label={bn ? "টাকার ভাগ" : "Parts of your bills"} className={`mt-3 grid gap-2 ${keys.length === 4 ? "grid-cols-2 sm:grid-cols-4" : "grid-cols-3"}`}>
        {keys.map((k) => (
          <button key={k} type="button" aria-pressed={on === k} aria-controls={id} onClick={() => setOn(k)}
            className={`min-h-[3.75rem] min-w-0 rounded-lg border px-2.5 py-2 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-vault-gold focus-visible:ring-offset-2 ${on === k ? "border-vault-ink bg-[#f3f7f5]" : "border-hairline hover:border-vault-gold"}`}>
            <span className="flex items-center gap-1.5 text-[0.82rem] leading-snug text-vault-muted"><span aria-hidden="true" className={`h-2.5 w-2.5 shrink-0 rounded-full ${DOT[k]}`} />{w(LABEL[k])}</span>
            <span className="mt-0.5 block whitespace-nowrap font-semibold tabular-nums">{formatTaka(total[k])}</span>
          </button>
        ))}
      </div>
      <div id={id} role="status" className="mt-3 min-h-[4.5rem] text-sm leading-relaxed">
        <p>{here.length ? w(SAY[on]) : w(NONE[on])}</p>
        {here.length > 0 && <ul className="mt-1 flex flex-wrap gap-x-4">{here.map((b) => <li key={b.id}><a href={`#bill-${b.id}`} className="inline-flex min-h-11 items-center gap-1.5 font-semibold text-vault-gold">{b.number}<span className="font-normal tabular-nums text-vault-ink">{formatTaka(b[on])}</span></a></li>)}</ul>}
      </div>
    </div>
  );
}
