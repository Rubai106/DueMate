"use client";

// Why calls are blocked for a shop, and how that unblocks — shown
// wherever a call control is disabled for consent, so staff are never
// left with a bare "no permission". The states are derived server-side
// from the permission record (app/dashboard/queue/page.tsx):
//   never-granted — no permission record at all
//   withdrawn     — the retailer withdrew it (retailer channel)
//   switched-off  — no active grant; the record does not show the
//                   retailer withdrawing (e.g. a staff switch-off)
//   incomplete    — a staff-only / incomplete grant is on file; the
//                   retailer themself has not granted
// A granted, staff-attested or demo shop carries no state (null) and
// renders no hint. Only the retailer can unblock: granting on their
// own Bangla bill link, or agreeing in person / on a call they
// started, recorded as staff-attested consent. A staff switch alone
// never unblocks a call (strict consent, lib/consent.ts).
export type { ConsentBlockedState } from "@/lib/consent";
import type { ConsentBlockedState } from "@/lib/consent";
import { formatDateBD, dhakaDateOf } from "@/lib/dates";

const STATE_LINE: Record<ConsentBlockedState, string> = {
  "never-granted": "Never granted — the retailer has not given call permission.",
  withdrawn: "Withdrawn by the retailer — do not call.",
  "switched-off": "No active grant — calls are switched off for this shop.",
  incomplete: "Staff-only grant on file — the retailer themself has not granted.",
};

export function consentStateLine(
  state: ConsentBlockedState,
  withdrawnAt?: string | null
): string {
  const date = withdrawnAt ? ` (${formatDateBD(dhakaDateOf(withdrawnAt))})` : "";
  return state === "withdrawn" || state === "switched-off"
    ? STATE_LINE[state].replace(" —", `${date} —`)
    : STATE_LINE[state];
}

export default function ConsentUnblockHint({
  state,
  withdrawnAt,
  className = "",
}: {
  state?: ConsentBlockedState | null;
  withdrawnAt?: string | null;
  className?: string;
}) {
  if (!state) return null;
  return (
    <span className={`block text-xs leading-relaxed text-[#7a5500] ${className}`}>
      {/* v0.28.0: bill links are made on the retailer's own page (the old
          link pointed at a panel Today no longer has). */}
      {consentStateLine(state, withdrawnAt)}{" "}
      {state === "withdrawn" ? (
        // v0.28.0 (AUTH-1): no links or visits while opted out, so do not suggest them.
        <>Do not send links or visit about money. If they come to you and agree again, the owner
        records what they said, or they allow it on their own bill page. A staff switch cannot undo this.</>
      ) : (
        <>To unblock, ask on a visit, or send their Bangla bill link (
        <a href="/dashboard/retailers" className="font-semibold text-vault-gold hover:text-vault-goldsoft">Retailers</a>
        {" "}→ open the retailer → Bill link) where they tap “Yes, you may call me about my
        bills”. If they agree in person or on a call they started, record it as staff-attested
        consent. A staff switch alone does not unblock calls.</>
      )}
    </span>
  );
}
