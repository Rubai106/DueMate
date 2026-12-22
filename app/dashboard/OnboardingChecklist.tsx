"use client";
import { useState } from "react";
import { csrfHeaders } from "@/lib/csrf-client";
import { primaryBtn, secondaryBtn } from "./kit";

export interface ChecklistItem {
  label: string;
  hint: string;
  href: string;
  done: boolean;
}

// Onboarding checklist (v0.21.0): shown to a self-registered
// workspace until every item is done or the owner dismisses it.
// Items are driven by real rows (the dashboard passes done flags
// from actual shop/invoice/user counts) — nothing here is invented
// progress. While this card shows, the dashboard suppresses the
// older "First step" import card so the same step is never asked
// for twice.
export default function OnboardingChecklist({
  businessName,
  statusLine,
  items,
  canDismiss,
  primary = true,
}: {
  businessName: string;
  statusLine: string;
  items: ChecklistItem[];
  canDismiss: boolean;
  /** v0.28.0: false when the page already has its one filled action. */
  primary?: boolean;
}) {
  const [hidden, setHidden] = useState(false);
  const [busy, setBusy] = useState(false);

  async function dismiss() {
    setBusy(true);
    const res = await fetch("/api/workspace/onboarding-dismiss", {
      method: "POST",
      headers: csrfHeaders(),
    }).catch(() => null);
    setBusy(false);
    if (res?.ok) setHidden(true);
  }

  if (hidden) return null;
  const doneCount = items.filter((i) => i.done).length;

  const next = items.find((i) => !i.done);
  const pct = Math.round((doneCount / Math.max(1, items.length)) * 100);
  // v0.26.0: compact — a progress bar, the steps as one row of pills,
  // and a single call to action for the next step (no paragraph per step;
  // the hint is the pill's tooltip and the next step's subline).
  return (
    <section aria-label="Getting started" className="rounded-xl border border-hairline bg-surface px-4 py-3 shadow-card">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <p className="text-xs font-semibold text-vault-muted">Getting started · {doneCount} of {items.length} done</p>
          <h2 className="mt-0.5 text-sm font-semibold">Welcome to DueMate, {businessName}. <span className="font-normal text-vault-muted">{statusLine}</span></h2>
        </div>
        <div className="flex items-center gap-2">
          {next && <a href={next.href} className={primary ? primaryBtn : secondaryBtn}>{next.label} →</a>}
          {canDismiss && (
            <button onClick={dismiss} disabled={busy}
              className="min-h-11 rounded-lg px-3 text-sm font-semibold text-vault-muted transition-colors hover:text-vault-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-vault-gold">{busy ? "Hiding…" : "Hide"}</button>
          )}
        </div>
      </div>
      <div className="mt-3 h-1.5 overflow-hidden rounded-full bg-[#e6ebe8]" aria-hidden><div className="h-full rounded-full bg-accent" style={{ width: `${pct}%` }} /></div>
      <ol className="mt-3 flex flex-wrap gap-1.5">
        {items.map((item, k) => (
          <li key={item.label} title={item.hint}
            className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs ${item.done ? "border-[#bcdcc4] bg-[#eef7f0] text-[#1d5b2c]" : item === next ? "border-vault-gold bg-surface font-semibold text-vault-ink" : "border-hairline text-vault-muted"}`}>
            <span aria-hidden>{item.done ? "✓" : k + 1}</span>{item.label}<span className="sr-only">{item.done ? " (done)" : ` — ${item.hint}`}</span>
          </li>
        ))}
      </ol>
    </section>
  );
}
