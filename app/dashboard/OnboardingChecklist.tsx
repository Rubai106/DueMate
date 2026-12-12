"use client";
import { useState } from "react";
import { csrfHeaders } from "@/lib/csrf-client";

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
}: {
  businessName: string;
  statusLine: string;
  items: ChecklistItem[];
  canDismiss: boolean;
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

  return (
    <section
      aria-label="Getting started"
      className="mt-5 rounded-[14px] border border-[rgba(233,185,73,0.4)] bg-[rgba(233,185,73,0.08)] p-5"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="font-mono text-[0.62rem] uppercase tracking-[0.18em] text-vault-muted">
            Getting started · {doneCount} of {items.length} done
          </p>
          <h2 className="mt-2 font-vault text-[1.25rem] font-semibold">
            Welcome to DueMate, {businessName}.
          </h2>
          <p className="mt-1 max-w-xl text-[0.9rem] leading-relaxed text-vault-muted">
            {statusLine}
          </p>
        </div>
        {canDismiss && (
          <button
            onClick={dismiss}
            disabled={busy}
            className="rounded-lg border border-white/20 px-3 py-1.5 text-xs font-semibold text-white/70 transition-colors hover:border-vault-gold hover:text-white"
          >
            Dismiss
          </button>
        )}
      </div>
      <ul className="mt-4 space-y-2">
        {items.map((item) => (
          <li
            key={item.label}
            className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[rgba(169,178,204,0.18)] bg-[rgba(10,14,26,0.35)] px-4 py-3"
          >
            <div className="text-sm">
              <span aria-hidden className={item.done ? "text-emerald-300" : "text-vault-gold"}>
                {item.done ? "✓ " : "○ "}
              </span>
              <b className={item.done ? "text-white/50 line-through" : ""}>{item.label}</b>
              <span className="block text-xs text-white/50">{item.hint}</span>
            </div>
            {!item.done && (
              <a
                href={item.href}
                className="inline-flex min-h-[38px] items-center rounded-[10px] bg-vault-gold px-4 py-2 text-[0.85rem] font-bold text-[#241a02] transition-colors hover:bg-vault-goldsoft"
              >
                Do it →
              </a>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}
