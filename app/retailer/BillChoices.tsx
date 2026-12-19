"use client";
import { useState } from "react";

// v0.25.0 — one bill, a few clear choices. Each form opens only when the
// retailer picks what they want to do, so a phone screen shows the bill
// first, not five forms.
export default function BillChoices({ options, bn }: { options: { key: string; label: string; node: React.ReactNode }[]; bn: boolean }) {
  const [open, setOpen] = useState("");
  if (options.length === 0) return null;
  return (
    <div className="mt-4">
      <p className="text-sm font-semibold">{bn ? "আপনি কী করতে চান?" : "What would you like to do?"}</p>
      <div className="mt-2 grid gap-2">
        {options.map((o) => (
          <div key={o.key}>
            <button type="button" aria-expanded={open === o.key} onClick={() => setOpen(open === o.key ? "" : o.key)}
              className={`flex min-h-12 w-full items-center justify-between rounded-md border px-4 text-left text-[0.95rem] font-semibold ${open === o.key ? "border-vault-gold bg-vault-navy3" : "border-hairline bg-white/40"}`}>
              <span>{o.label}</span><span aria-hidden>{open === o.key ? "−" : "+"}</span>
            </button>
            {open === o.key && <div className="rounded-b-md border border-t-0 border-hairline px-3 pb-3">{o.node}</div>}
          </div>
        ))}
      </div>
    </div>
  );
}
