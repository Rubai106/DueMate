"use client";
import { useId, useState } from "react";

// v0.25.0 — one bill, a few clear choices. Each form opens only when the
// retailer picks what they want to do, so a phone screen shows the bill
// first, not five forms.
// v0.28.0 — the three answers (right, wrong, when) sit side by side as large
// buttons, so four bills fit where two did. `short` is part of `label`, which
// stays the accessible name. `minor` options (bKash) get a quiet row below.
export interface BillChoice { key: string; label: string; short?: string; minor?: boolean; node: React.ReactNode }
/** Right is green, wrong is red, a date is blue: the same meaning as the
 *  owner's screens. The words carry it; colour only helps. */
const TINT: Record<string, string> = {
  confirm: "border-[#a9d8c3] bg-[#edf8f2] text-[#0b5c40] hover:border-vault-gold",
  problem: "border-[#f0c1ba] bg-[#fdf3f1] text-[#8a2318] hover:border-[#c65a4b]",
  plan: "border-[#bfd0ea] bg-[#f1f6fd] text-[#24466b] hover:border-[#6b93d6]",
};
export default function BillChoices({ options, bn }: { options: BillChoice[]; bn: boolean }) {
  const [open, setOpen] = useState("");
  const id = useId();
  if (options.length === 0) return null;
  const main = options.filter((o) => !o.minor), minor = options.filter((o) => o.minor);
  const current = options.find((o) => o.key === open);
  const button = (o: BillChoice, cls: string) => (
    <button key={o.key} type="button" aria-expanded={open === o.key} aria-controls={open === o.key ? id : undefined} aria-label={o.label} onClick={() => setOpen(open === o.key ? "" : o.key)}
      className={`rounded-lg border text-[0.95rem] font-semibold leading-snug transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-vault-gold focus-visible:ring-offset-2 ${cls} ${open === o.key ? "border-vault-gold bg-accent-soft text-accent" : TINT[o.key] ?? "border-[#c9d3cd] bg-surface text-vault-ink hover:border-vault-gold"}`}>
      {o.short ?? o.label}
    </button>
  );
  return (
    <div className="mt-4 border-t border-hairline pt-3">
      <p className="text-sm text-vault-muted">{bn ? "আপনি কী করতে চান?" : "What would you like to do?"}</p>
      <div className={`mt-2 grid gap-2 ${main.length > 1 ? "grid-cols-3" : "grid-cols-1"}`}>{main.map((o) => button(o, "min-h-[3.75rem] px-2 py-2 text-center"))}</div>
      {minor.length > 0 && <div className="mt-2 grid gap-2">{minor.map((o) => button(o, "min-h-12 px-4 text-center"))}</div>}
      {current && <div id={id} role="group" aria-label={current.label} className="mt-3 rounded-lg bg-[#f7f9f8] p-3 sm:p-4">{current.node}</div>}
    </div>
  );
}
