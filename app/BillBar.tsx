import { formatTaka } from "@/lib/format";

/** What a bill owes now, and what it will owe once a person confirms the cash
 *  or approves the note. The striped end is the part that has not happened
 *  yet: yellow for reported cash, grey for a credit note (never green). */
export default function BillBar({ owes, less, kind, then, className = "" }: { owes: number; less: number; kind: "cash" | "credit"; then: string; className?: string }) {
  const after = Math.max(0, owes - less), part = owes > 0 ? Math.min(1, less / owes) * 100 : 0;
  const stripe = kind === "cash" ? "#e0a21b 0 4px, #f3cf74 4px 8px" : "#8d9a94 0 4px, #cfd8d3 4px 8px";
  return (
    <div className={`min-w-0 ${className}`}>
      <div aria-hidden="true" className="flex h-2.5 gap-0.5 overflow-hidden rounded-full bg-[#e8eeeb]">
        <span className="bar-x h-full bg-[#34574a] transition-[width]" style={{ width: `${100 - part}%` }} />
        {part > 0 && <span className="h-full flex-1" style={{ background: `repeating-linear-gradient(135deg, ${stripe})` }} />}
      </div>
      <p className="mt-1.5 text-[0.85rem] text-vault-muted">
        Owes <b className="font-semibold tabular-nums text-vault-ink">{formatTaka(owes)}</b>
        {less > 0 && <>, would owe <b className="font-semibold tabular-nums text-vault-ink">{formatTaka(after)}</b> {then}</>}
      </p>
    </div>
  );
}
