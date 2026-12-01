"use client";
import { useState } from "react";

export interface LedgerCard {
  shopName: string;
  amount: number;
  pill: string;
  pillCls: string;
  meta: string;
  detail: string;
}

// Design 1 "Vault Sidebar" ledger (v0.11.8): flat rows, not tilt cards —
// the premium-dashboard research is explicit that a working ledger stays
// flat. Row: name + meta left, pill + Spectral amount right. Clicking a
// row selects it and shows its detail line below.
export default function LedgerCards({ cards }: { cards: LedgerCard[] }) {
  const [sel, setSel] = useState(0);

  return (
    <div>
      <div>
        {cards.map((c, i) => (
          <article
            key={c.shopName}
            onClick={() => setSel(i)}
            className={`flex cursor-pointer items-center gap-3 border-b border-[rgba(169,178,204,0.1)] py-[13px] text-left last:border-b-0 ${
              sel === i ? "bg-[rgba(233,185,73,0.06)]" : ""
            }`}
          >
            <div className="min-w-0 flex-1">
              <h3 className="break-words text-[0.95rem] font-semibold text-vault-ink">{c.shopName}</h3>
              <p className="mt-0.5 break-words text-[0.8rem] leading-relaxed text-vault-muted">{c.meta}</p>
            </div>
            <span className={`shrink-0 rounded-full border border-[rgba(169,178,204,0.28)] px-2.5 py-1 font-mono text-[0.6rem] uppercase tracking-[0.1em] ${c.pillCls}`}>
              {c.pill}
            </span>
            <b className="shrink-0 whitespace-nowrap font-vault text-[1.15rem] font-semibold text-vault-goldsoft">
              ৳{c.amount.toLocaleString("en-IN")}
            </b>
          </article>
        ))}
        {cards.length === 0 && (
          <p className="py-3 text-sm text-vault-muted">No shops yet — add one below.</p>
        )}
      </div>
      {cards[sel] && (
        <div className="mt-4 rounded-xl border border-[rgba(169,178,204,0.18)] border-l-4 border-l-vault-gold bg-vault-navy3 px-5 py-4 text-left">
          <p className="break-words text-[15px] leading-relaxed text-vault-ink/75">{cards[sel]?.detail}</p>
        </div>
      )}
    </div>
  );
}
