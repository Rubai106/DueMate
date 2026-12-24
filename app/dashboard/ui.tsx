// Shared dashboard atoms (v0.11.11): the Vault Sidebar design tokens and
// the top bar, used by /dashboard and every /dashboard/* route page so
// each page renders the same frame without duplicating markup.
import SectionTabs, { SectionName } from "./SectionTabs";
import { cookies } from "next/headers";
import { getMePayload } from "@/lib/auth";
import { countAssignedToYou, isSampleScopeWorkspace } from "@/lib/db";
import { sidebarCounts } from "./counts";
import StaffBar from "../StaffBar";
import { frameCls } from "./kit";
import Finder from "./Finder";

// v0.16.0, P2 batch, audit J-P2-02: the card class lives in the
// shared atoms module now (lib/ui.ts) so the retailer/login/admin
// pages use the exact same card; re-exported here so every dashboard
// page keeps importing it from this file unchanged.
export { cardCls } from "@/lib/ui";


export const sourceLabel = (source: string) =>
  source === "BKASH" ? "bKash" : source === "CASH" ? "Cash" : source;

/** True for payments that never moved real money (v0.12.0, §16 item
 *  14): the simulated Stripe checkout (`STRIPE_SIM`) AND the seeded
 *  `STRIPE` payment, which is fixture data from the demo seed. Neither
 *  may be presented as real in the UI — never as the headline matched
 *  payment, never inside collected totals. The simulate route itself
 *  stays as a test harness; only the presentation changes. */
export const isSimulatedPayment = (source: string): boolean =>
  source === "STRIPE_SIM" || source === "STRIPE";

// Design 1 "Vault Sidebar" (v0.11.8): section labels are Manrope,
// gold, wide-tracked — the same .label atom as the mockup.
// v0.27.0: a small accent eyebrow without wide tracking or uppercase
// (letter-spacing breaks Bangla shaping; the kit's PageHeader is the title).
export function Kicker({ children }: { children: React.ReactNode }) {
  return (
    <p className="text-xs font-semibold text-vault-gold">{children}</p>
  );
}

export function SectionHeading({ children }: { children: React.ReactNode }) {
  return (
    <h2 className="mt-1 font-vault text-[1.45rem] font-semibold leading-tight tracking-tight text-vault-ink">
      {children}
    </h2>
  );
}

// Shared Vault atoms (v0.16.0, P2 batch, audit J-P2-02) — see
// lib/ui.ts for the values. The flat card definition stays here as
// the comment it always was; the value itself lives in the shared
// module and is re-exported above.

// The mockup's frame bar, live: address + identity. Each route page
// renders it with its own section name.
export async function TopBar({ section, hideTitle = false }: { section: string; hideTitle?: boolean }) {
  const me = await getMePayload(
    new Request("http://localhost/", {
      headers: { cookie: (await cookies()).toString() },
    })
  );
  // "Assigned to you (N)" (v0.14.0, Batch 3, audit J-P1-12): the
  // open escalations handed to the signed-in staff member, in their
  // distributor only. The count sits in the TopBar so it is on every
  // dashboard page — a staff member never learns they own a case
  // otherwise. Zero shows as (0), never hidden: "no cases" is an
  // answer, not an absence. A filled pill when N > 0, so owned cases
  // are unmissable at a glance.
  // v0.22.0: counts only for a session the dashboard actually serves (an
  // SR or must-change session is being redirected; it gets no numbers).
  const served = me.loggedIn && !me.mustChangePassword && me.role !== "sr";
  const assigned =
    served && me.username && me.distributorId !== undefined
      ? await countAssignedToYou(me.distributorId, me.username, me.userId ?? 0)
      : 0;
  // Human-review cases waiting on a person, assigned or not. Without
  // this, "Assigned to you (0)" sat next to open human cases and read
  // as "nothing needs a person" when cases were simply unassigned.
  const humanReview =
    served && me.distributorId !== undefined
      ? (await sidebarCounts(me.distributorId)).disputes
      : 0;
  const demoData = served && me.loggedIn && me.distributorId !== undefined && await isSampleScopeWorkspace(me.distributorId);
  return (
    <div className="flex flex-col">
      {/* v0.25.0: sample data is a full-width banner, never a small badge —
          nobody should mistake invented shops for real money. */}
      {demoData && (
        <p role="note" className="border-b border-[#ecd894] bg-[#fdf6e2] px-5 py-1.5 text-center text-[0.8rem] text-[#5c4200]">
          <b className="font-semibold">Sample data.</b> These shops and payments are not real.
        </p>
      )}
      {/* One row on a wide screen: the pages of this part on the left, the
          person on the right. Phones: a green bar, then the pages. */}
      <div className="border-b border-hairline">
      <div className={`${frameCls} flex flex-wrap items-center justify-between gap-x-4 max-[900px]:bg-accent-deep max-[900px]:px-4 max-[900px]:py-1.5 max-[900px]:text-white max-[900px]:[&_.truncate]:text-white/80 max-[900px]:[&_b]:text-white min-[901px]:min-h-14 min-[901px]:flex-nowrap min-[901px]:px-8`}>
        {/* Every dashboard page exposes one h1; the overview renders its own. */}
        {section !== "overview" && !hideTitle && <h1 className="sr-only">{section.charAt(0).toUpperCase() + section.slice(1)}</h1>}
        {/* v0.28.0: where you are, in the bar's own empty space — it used to
            take a third header row above the tabs. */}
        <a href="/dashboard" aria-label="DueMate, Today" className="grid h-11 w-9 shrink-0 place-items-center focus-visible:outline-accent-sun min-[901px]:hidden"><span aria-hidden="true" className="grid h-9 w-9 place-items-center rounded-lg bg-accent-sun text-lg font-extrabold text-accent-deep">D</span></a>
        {served ? <div className="min-w-0 flex-1 max-[900px]:order-last max-[900px]:-mx-4 max-[900px]:-mb-1.5 max-[900px]:mt-1.5 max-[900px]:flex-none max-[900px]:basis-[calc(100%+2rem)] max-[900px]:text-vault-ink"><SectionTabs role={String(me.role ?? "")} /></div> : <SectionName />}
        <div className="flex min-w-0 max-w-full items-center max-[900px]:flex-1 min-[901px]:shrink-0 justify-between gap-x-3 gap-y-1">
          {/* "Assigned to you (N)" (audit J-P1-12): always shown — zero is an
              answer, and a staff member otherwise never learns they own a case. */}
          {me.loggedIn && (
            <a href="/dashboard/disputes?filter=assigned" title="Open human-review cases and disputes assigned to you" className={`${assigned > 0 ? "inline-flex" : "hidden min-[1500px]:inline-flex"} min-h-8 shrink-0 items-center rounded-full px-3 text-xs font-semibold ${assigned > 0 ? "bg-vault-gold text-white hover:bg-vault-goldsoft" : "border border-hairline bg-paper text-vault-ink/80 hover:text-vault-ink"}`}>
              Assigned to you ({assigned})
            </a>
          )}
          {/* Narrow phones: left out, so the person's name stays readable; Today lists it. */}
          {me.loggedIn && humanReview > 0 && (
            <a href="/dashboard/disputes?filter=human" title="Invoices needing a person — open dispute or human review, including cases not assigned to anyone yet" className="inline-flex min-h-8 shrink-0 items-center rounded-full bg-[#fbe5e2] max-[430px]:hidden px-3 text-xs font-semibold text-[#8e2318] ring-1 ring-inset ring-[#f0c1ba] hover:bg-[#f8d7d2]">
              To sort out ({humanReview})
            </a>
          )}
          {served && <Finder role={String(me.role ?? "staff")} />}
          {/* Phones: one row — the name shortens, a zero counter is left out. */}
          <div className="order-first min-w-0 flex-1 sm:order-none sm:w-auto sm:flex-none"><StaffBar initialMe={me} /></div>
        </div>
      </div>
      </div>
    </div>
  );
}

// --- Simple CSS charts for the Overview (v0.11.11) -----------------------
// No chart library, no new dependencies: plain divs in the Vault palette.
// Every value comes from real rows — a chart with no data shows a plain
// "nothing yet" line, never an invented figure.

// One horizontal bar: label, track, value. `max` is the scale.
export function HBar({
  label,
  value,
  max,
  display,
  barClass = "bg-vault-gold",
}: {
  label: string;
  value: number;
  max: number;
  display: string;
  barClass?: string;
}) {
  const pct = max > 0 ? Math.min(100, Math.round((value / max) * 100)) : 0;
  return (
    <div className="flex items-center gap-3">
      <span className="w-28 shrink-0 text-xs font-semibold text-vault-muted">
        {label}
      </span>
      <div className="h-3 min-w-0 flex-1 overflow-hidden rounded-full bg-[rgba(169,178,204,0.15)]">
        <div className={`h-full rounded-full ${barClass}`} style={{ width: `${pct}%` }} />
      </div>
      <span className="w-24 shrink-0 text-right font-mono text-[0.78rem] text-vault-ink">{display}</span>
    </div>
  );
}

export interface VBar {
  label: string;
  value: number;
  display: string;
  sub?: string;
}

// Vertical bars with a value label above and a date/bucket label below.
export function VBarChart({ bars }: { bars: VBar[] }) {
  const max = Math.max(0, ...bars.map((b) => b.value));
  if (max === 0) {
    return <p className="text-[0.9rem] leading-relaxed text-vault-muted">Nothing to show yet.</p>;
  }
  return (
    <div className="flex items-end gap-3">
      {bars.map((b) => (
        <div key={b.label} className="flex min-w-0 flex-1 flex-col items-center justify-end">
          <span className="font-mono text-[0.65rem] text-vault-muted">{b.display}</span>
          <div
            className="mt-1.5 w-full max-w-[52px] rounded-t-[6px] bg-vault-gold"
            style={{ height: `${Math.max(4, Math.round((b.value / max) * 128))}px` }}
          />
          <span className="mt-1.5 text-center font-mono text-[0.62rem] leading-tight text-vault-muted">
            {b.label}
            {b.sub ? (
              <>
                <br />
                {b.sub}
              </>
            ) : null}
          </span>
        </div>
      ))}
    </div>
  );
}
