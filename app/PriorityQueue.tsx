"use client";
import { useMemo, useState } from "react";
import PhoneCallButton, { type LatestCall } from "./PhoneCallButton";

export interface QueueRow {
  shopName: string;
  number: string;
  amount: number;
  dueDate: string;
  score: number;
  reason: string;
  disputed: boolean;
  invoiceId: number;
  permission: boolean;
  latestCall: LatestCall | null;
}

type Mode = "rule" | "amount" | "due";
const fmt = (n: number) => "৳" + n.toLocaleString("en-IN");

export default function PriorityQueue({ rows }: { rows: QueueRow[] }) {
  const [mode, setMode] = useState<Mode>("rule");
  const sorted = useMemo(() => {
    const live = rows.filter((r) => !r.disputed);
    const held = rows.filter((r) => r.disputed);
    if (mode === "amount") live.sort((a, b) => b.amount - a.amount);
    if (mode === "due") live.sort((a, b) => a.dueDate.localeCompare(b.dueDate));
    return [...live, ...held];
  }, [rows, mode]);

  return (
    <div>
      <div className="flex justify-center gap-2">
        {(
          [
            ["rule", "Rule order"],
            ["amount", "Biggest first"],
            ["due", "Due first"],
          ] as [Mode, string][]
        ).map(([m, label]) => (
          <button
            key={m}
            onClick={() => setMode(m)}
            className={`rounded-full px-4 py-1.5 text-xs font-semibold transition-colors ${
              mode === m ? "bg-gold text-[#231600]" : "border border-white/20 text-white/70 hover:border-gold"
            }`}
          >
            {label}
          </button>
        ))}
      </div>
      <div className="mt-4 space-y-2 text-left">
        {sorted.map((r, i) => (
          <div
            key={r.number}
            className={`flex items-center gap-4 rounded-2xl border px-5 py-3.5 backdrop-blur-md ${
              r.disputed
                ? "border-red-400/30 bg-navy-900/50 opacity-70"
                : "border-white/12 bg-navy-900/70"
            }`}
          >
            <b className="font-display text-2xl font-black text-gold">{r.disputed ? "—" : i + 1 - sorted.slice(0, i).filter((x) => x.disputed).length}</b>
            <div className="min-w-0 flex-1">
              <b className="block truncate font-display text-lg font-black">{r.shopName}</b>
              <p className={`truncate text-xs ${r.disputed ? "text-red-300" : "text-white/50"}`}>{r.reason}</p>
              {!r.disputed && (
                <PhoneCallButton invoiceId={r.invoiceId} permission={r.permission} latestCall={r.latestCall} />
              )}
            </div>
            <div className="text-right">
              <b className="block whitespace-nowrap">{fmt(r.amount)}</b>
              <span className="whitespace-nowrap font-mono text-[11px] text-white/45">{r.number}</span>
            </div>
          </div>
        ))}
        {sorted.length === 0 && <p className="text-center text-sm text-white/50">Nothing outstanding.</p>}
      </div>
    </div>
  );
}
