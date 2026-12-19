"use client";
import { useState } from "react";
import { PHONE_WARNING } from "../lib/phones";
import { formatTaka } from "@/lib/format";

export interface LedgerCard {
  shopId?: number;
  shopName: string;
  invoices?: { number: string; amount: number; remaining: number; status: string; dueDate: string }[];
  amount: number;
  pill: string;
  pillCls: string;
  meta: string;
  detail: string;
  // Where the row's detail lives on its own page (v0.11.11, review
  // item 7): DISPUTED → /dashboard/disputes, LOCKED → /dashboard/promises,
  // OPEN → /dashboard/queue. A card with no detail page has no href.
  href?: string;
  hrefLabel?: string;
  // v0.14.0, Batch 3, audit J-P1-14: the shop has no usable phone —
  // the row flags it ("No usable phone — calls + WhatsApp off")
  // instead of failing at call time, mid-queue.
  phoneWarning?: boolean;
}

// Design 1 "Vault Sidebar" ledger (v0.11.8): flat rows, not tilt cards —
// the premium-dashboard research is explicit that a working ledger stays
// flat. Row: name + meta left, pill + Manrope amount right. Clicking a
// row expands its detail directly underneath it (v0.11.11, review item
// 7 — the detail used to appear below the whole list, past the fold,
// so a click looked like it did nothing), with a link to the section
// that owns the detail.
export default function LedgerCards({ cards }: { cards: LedgerCard[] }) {
  const [sel, setSel] = useState(0);
  // One search only (design apply): the ledger page's server search
  // (shop name or phone, across every page) is the search. This list
  // used to carry a second client-side filter box under it, which
  // read as a duplicate and only searched the rows already rendered.
  return (
    <div>
      <div>
        {cards.map((c, i) => (
          <div key={c.shopId ?? c.shopName}>
            <button
              type="button"
              onClick={() => setSel(i)}
              aria-expanded={sel === i}
              aria-controls={`ledger-detail-${i}`}
              className={`flex w-full cursor-pointer items-center gap-3 border-b border-hairline px-2 py-[13px] text-left last:border-b-0 ${
                sel === i ? "bg-accent-soft/50" : ""
              }`}
            >
              <span className="min-w-0 flex-1">
                <span className="block break-words text-[0.95rem] font-semibold text-vault-ink">{c.shopName}</span>
                <span className="mt-0.5 block break-words text-[0.8rem] leading-relaxed text-vault-muted">{c.meta}</span>
                {c.phoneWarning && (
                  <span className="mt-0.5 block text-[0.8rem] font-semibold text-[#9a6a00]">{PHONE_WARNING}</span>
                )}
              </span>
              <span className={`hidden shrink-0 rounded-full border border-hairline px-2.5 py-1 font-mono text-[0.6rem] uppercase tracking-[0.1em] min-[641px]:inline-block ${c.pillCls}`}>
                {c.pill}
              </span>
              <b className="shrink-0 whitespace-nowrap font-vault text-[1.15rem] font-semibold text-vault-ink">
                {formatTaka(c.amount)}
              </b>
            </button>
            {sel === i && (
              <div
                id={`ledger-detail-${i}`}
                className="rounded-xl border border-hairline border-l-4 border-l-accent bg-surface px-5 py-4 text-left"
              >
                <p className="break-words text-[15px] leading-relaxed text-vault-ink/75">{c.detail}</p>
                {c.invoices && c.invoices.length > 0 && (
                  <ul className="mt-3 space-y-1 text-sm" aria-label={`Invoices for ${c.shopName}`}>
                    {c.invoices.map((inv) => (
                      <li key={inv.number} className="flex flex-wrap justify-between gap-2 border-t border-hairline pt-1">
                        <span>{inv.number} · due {inv.dueDate} · {inv.status}</span>
                        <span className="font-mono">{formatTaka(inv.remaining)} still owed of {formatTaka(inv.amount)}</span>
                      </li>
                    ))}
                  </ul>
                )}
                {c.shopId && (
                  <p className="mt-3">
                    <a href={`/dashboard/shops/${c.shopId}`} className="inline-flex min-h-11 items-center font-semibold text-vault-gold hover:text-vault-goldsoft">
                      Open retailer profile — invoices, history and commitments
                    </a>
                  </p>
                )}
                {c.href && (
                  <p className="mt-3">
                    <a
                      href={c.href}
                      className="inline-flex items-center rounded-lg bg-accent px-4 py-2 text-sm font-bold text-white transition-colors hover:bg-accent-deep"
                    >
                      {c.hrefLabel ?? "Open in its section →"}
                    </a>
                  </p>
                )}
              </div>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}
