"use client";

import { useState } from "react";

// Paste-a-link form (v0.11.11, review item 23): a retailer who arrives
// without tapping a link can paste the link (or just its token) and
// reach the same confirmation page the link itself opens. This only
// navigates to GET /retailer/link?token=… — that page peeks at the
// token without consuming it, so a pasted link is not burned by
// arriving here; the retailer still taps "Open your bills" there.
//
// v0.15.1, Batch 4, audit J-P1-13: the strings come from the retailer
// dictionary (same language as the page) instead of being hardcoded
// English.
import type { RetailerStrings } from "@/lib/retailer-i18n";
// v0.16.0, P2 batch, audit J-P2-02: shared Vault atoms — the card,
// input and button classes used to be the old navy/gold versions
// inline here.
import { inputCls, goldBtn, cardCls } from "@/lib/ui";

export default function PasteLinkForm({ t }: { t: RetailerStrings }) {
  const [value, setValue] = useState("");
  const [hint, setHint] = useState<string | null>(null);

  function open(e: React.FormEvent) {
    e.preventDefault();
    const pasted = value.trim();
    if (!pasted) {
      setHint(t.pasteEmptyHint);
      return;
    }
    let token = pasted;
    try {
      const url = new URL(pasted);
      token = url.searchParams.get("token") ?? "";
    } catch {
      // Not a URL — treat the whole paste as the token.
    }
    if (!token) {
      setHint(t.pasteInvalidHint);
      return;
    }
    window.location.href = `/retailer/link?token=${encodeURIComponent(token)}`;
  }

  return (
    <form
      onSubmit={open}
      className={`mx-auto mt-4 max-w-md ${cardCls} text-left`}
    >
      <p className="font-mono text-[11px] uppercase tracking-[0.25em] text-vault-muted">
        {t.pasteHeading}
      </p>
      <label className="mt-3 block text-xs text-vault-muted">
        {t.pasteLabel}
        <input
          className={inputCls + " mt-1"}
          type="text"
          autoComplete="off"
          placeholder={t.pastePlaceholder}
          value={value}
          onChange={(e) => {
            setValue(e.target.value);
            setHint(null);
          }}
        />
      </label>
      <button
        type="submit"
        className={`${goldBtn} mt-4 w-full`}
        disabled={!value.trim()}
      >
        {t.pasteButton}
      </button>
      {hint && <p className="mt-2 text-xs leading-relaxed text-[#7a5500]">{hint}</p>}
    </form>
  );
}
