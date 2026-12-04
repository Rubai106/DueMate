"use client";
import { useMemo, useState } from "react";
import { matchesQuery } from "../lib/search-filter";
import { PHONE_WARNING } from "../lib/phones";
// v0.16.0, P2 batch, audit J-P2-03: the filter input uses the
// shared atoms now (focus ring included).
import { inputCls } from "@/lib/ui";
import { formatTaka } from "@/lib/format";

export interface LedgerCard {
  shopName: string;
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
  // Search + filter (v0.14.0, Batch 3, audit J-P1-10): a plain
  // substring match on shop name and the invoice line (the meta
  // carries "Invoice INV-…"), over the rows already rendered — no
  // fetch, instant. Clearing the filter restores the list in its
  // original order. Changing the query resets the expanded row, so
  // the selection never points at a different shop after filtering.
  const [query, setQuery] = useState("");
  const visible = useMemo(
    () => cards.filter((c) => matchesQuery(`${c.shopName} ${c.meta}`, query)),
    [cards, query]
  );
  const onQuery = (q: string) => {
    setQuery(q);
    setSel(0);
  };

  return (
    <div>
      <label className="block">
        <span className="sr-only">Search shops or invoices</span>
        <input
          type="search"
          value={query}
          onChange={(e) => onQuery(e.target.value)}
          placeholder="Search shop or invoice…"
          aria-label="Search shops or invoices"
          className={inputCls}
        />
      </label>
      {query.trim() !== "" && (
        <p className="mt-2 text-xs text-vault-muted" role="status">
          {visible.length === 0
            ? `No shops match “${query.trim()}”.`
            : `Showing ${visible.length} of ${cards.length} shops.`}{" "}
          <button type="button" onClick={() => onQuery("")} className="font-semibold text-vault-gold hover:text-vault-goldsoft">
            Clear search
          </button>
        </p>
      )}
      <div>
        {visible.map((c, i) => (
          <div key={c.shopName}>
            <button
              type="button"
              onClick={() => setSel(i)}
              aria-expanded={sel === i}
              aria-controls={`ledger-detail-${i}`}
              className={`flex w-full cursor-pointer items-center gap-3 border-b border-[rgba(169,178,204,0.1)] py-[13px] text-left last:border-b-0 ${
                sel === i ? "bg-[rgba(233,185,73,0.06)]" : ""
              }`}
            >
              <span className="min-w-0 flex-1">
                <span className="block break-words text-[0.95rem] font-semibold text-vault-ink">{c.shopName}</span>
                <span className="mt-0.5 block break-words text-[0.8rem] leading-relaxed text-vault-muted">{c.meta}</span>
                {c.phoneWarning && (
                  <span className="mt-0.5 block text-[0.8rem] font-semibold text-amber-300">{PHONE_WARNING}</span>
                )}
              </span>
              <span className={`shrink-0 rounded-full border border-[rgba(169,178,204,0.28)] px-2.5 py-1 font-mono text-[0.6rem] uppercase tracking-[0.1em] ${c.pillCls}`}>
                {c.pill}
              </span>
              <b className="shrink-0 whitespace-nowrap font-vault text-[1.15rem] font-semibold text-vault-goldsoft">
                {formatTaka(c.amount)}
              </b>
            </button>
            {sel === i && (
              <div
                id={`ledger-detail-${i}`}
                className="rounded-xl border border-[rgba(169,178,204,0.18)] border-l-4 border-l-vault-gold bg-vault-navy3 px-5 py-4 text-left"
              >
                <p className="break-words text-[15px] leading-relaxed text-vault-ink/75">{c.detail}</p>
                {c.href && (
                  <p className="mt-3">
                    <a
                      href={c.href}
                      className="inline-flex items-center rounded-lg bg-vault-gold px-4 py-2 text-sm font-bold text-[#231600] transition-colors hover:bg-vault-goldsoft"
                    >
                      {c.hrefLabel ?? "Open in its section →"}
                    </a>
                  </p>
                )}
              </div>
            )}
          </div>
        ))}
        {cards.length === 0 && (
          <p className="py-3 text-sm text-vault-muted">No shops yet — add one below.</p>
        )}
      </div>
    </div>
  );
}
