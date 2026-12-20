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
  const date = withdrawnAt ? ` (${withdrawnAt.slice(0, 10)})` : "";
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
      {consentStateLine(state, withdrawnAt)} To unblock, the retailer must
      grant it:{" "}
      <a
        href="/dashboard#retailer-links"
        className="font-semibold text-vault-gold hover:text-vault-goldsoft"
      >
        send their Bangla bill link (Overview → Retailer links)
      </a>{" "}
      and ask them to tap “Yes, you may call me about my bills” there, or
      record staff-attested consent if they agree in person or on a call
      they started. A staff switch alone does not unblock calls.
    </span>
  );
}
