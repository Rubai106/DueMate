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
      className="mx-auto mt-4 max-w-md rounded-3xl border border-white/12 bg-navy-900/70 p-6 text-left shadow-[0_30px_60px_-30px_rgba(0,0,0,0.8)] backdrop-blur-md"
    >
      <p className="font-mono text-[11px] uppercase tracking-[0.25em] text-white/60">
        {t.pasteHeading}
      </p>
      <label className="mt-3 block text-xs text-white/50">
        {t.pasteLabel}
        <input
          className="mt-1 w-full rounded-lg border border-white/15 bg-navy-950/80 px-3 py-2.5 text-sm text-white placeholder:text-white/35 focus:border-gold focus:outline-none"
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
        className="mt-4 w-full rounded-lg bg-gold px-5 py-2.5 text-sm font-bold text-[#231600] transition-colors hover:bg-gold-soft disabled:cursor-not-allowed disabled:bg-white/10 disabled:text-white/40"
        disabled={!value.trim()}
      >
        {t.pasteButton}
      </button>
      {hint && <p className="mt-2 text-xs leading-relaxed text-amber-200">{hint}</p>}
    </form>
  );
}
