import { formatTaka } from "@/lib/format";

/** One cash entry, two accounts of it: what staff wrote down and what the shop
 *  says it gave. `said` 0: nothing was given; null: no clear amount. */
export function BothSides({ wrote, by, said, how, className = "" }: { wrote: number; by?: string; said: number | null; how: string; className?: string }) {
  const same = said === wrote, gap = said === null ? 0 : Math.abs(said - wrote);
  const cell = "min-w-0 rounded-lg border px-3 py-2.5", label = "block text-xs font-semibold", big = "mt-0.5 block font-mono text-[1.25rem] font-bold tracking-[-0.03em] tabular-nums";
  return (
    <div className={className}>
      <dl className="grid grid-cols-2 gap-2">
        <div className={`${cell} border-[#ecd894] bg-[#fdf6e2] text-[#5c4200]`}><dt className={label}>{by ? `${by} wrote` : "Written down"}</dt><dd className={big}>{formatTaka(wrote)}</dd></div>
        <div className={`${cell} ${same ? "border-[#bcd0ee] bg-[#eff4fc] text-[#234a86]" : "border-[#f0c4bd] bg-[#fdf1ef] text-[#8e2318]"}`}><dt className={label}>The shop says</dt><dd className={big}>{said === null ? "Not this" : said === 0 ? "Nothing" : formatTaka(said)}</dd></div>
      </dl>
      <p className="mt-1.5 text-[0.85rem] text-vault-muted">{same ? "Both say the same." : said === null ? "They gave no clear amount." : <><b className="font-semibold text-[#8e2318]">{formatTaka(gap)} {said > wrote ? "is missing from the entry" : "more was written than given"}</b>, by the shop&apos;s account.</>} {how}</p>
    </div>
  );
}
