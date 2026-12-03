import {
  listShops, listInvoices, listPayments, listPromises,
  outstandingTotal, paidTotalForInvoice, isDemoSeedData,
} from "@/lib/db";
import { dhakaTodayISO } from "@/lib/dates";
import { dashboardDistributorId } from "./tenant";
import { getPilotEvidence } from "@/lib/pilot-evidence";
import RetailerLinkPanel from "../RetailerLinkPanel";
import { fmt, sourceLabel, isSimulatedPayment, cardCls, Kicker, TopBar, HBar, VBarChart, type VBar } from "./ui";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

// Overview (v0.11.11): the one combined page — header, live stats, and
// charts built from the REAL rows only. The stacked sections moved to
// their own routes; this page shows stats + charts, not the sections.
// Every chart labels its source honestly; a chart with no data says so
// instead of showing an invented figure.
export default async function Dashboard() {
  // v0.11.16, tenant isolation (review P0): every row on this page
  // is the signed-in user's distributor's only — see tenant.ts.
  const distributorId = await dashboardDistributorId();
  const shops = listShops(distributorId);
  const invoices = listInvoices(distributorId);
  const payments = listPayments(distributorId);
  const promises = listPromises(distributorId);
  const total = outstandingTotal(distributorId);
  // v0.12.0, §16 item 5: "today" is the Dhaka date.
  const todayISO = dhakaTodayISO();

  // v0.12.0, §16 item 11 — OPERATIONAL metrics, not decorative ones.
  // Every figure is defined once, from the same rows the charts use:
  // outstanding = what is still owed; overdue = remaining on OPEN
  // invoices past their due date; disputed = open disputes; promised
  // = LOCKED promises (repayments the retailer has agreed to);
  // collected = matched payments; attention = shops with an overdue
  // or disputed invoice. The old decorative figures are gone —
  // neither tells the distributor what to do next.
  const overdueTotal = invoices
    .filter((i) => i.status === "OPEN" && i.due_date < todayISO)
    .reduce((s, i) => s + Math.max(0, i.amount - paidTotalForInvoice(i.id)), 0);
  const disputeCount = invoices.filter((i) => i.status === "DISPUTED").length;
  const promisedTotal = promises
    .filter((p) => p.status === "LOCKED")
    .reduce((s, p) => s + p.amount, 0);
  const matched = payments.filter((p) => p.matched === 1 && !isSimulatedPayment(p.source));
  const collected = matched.reduce((s, p) => s + p.amount, 0);
  const attentionShopIds = new Set(
    invoices
      .filter((i) => i.status === "DISPUTED" || (i.status === "OPEN" && i.due_date < todayISO))
      .map((i) => i.shop_id)
  );
  // Pilot evidence (v0.11.16, review item 8): real pilot data when
  // present, honest empty state otherwise — see lib/pilot-evidence.ts.
  const pilot = getPilotEvidence();
  // The mockup's static "Tuesday" becomes the real Dhaka day/date.
  const dayLabel = new Date().toLocaleDateString("en-GB", {
    weekday: "long", day: "numeric", month: "short", year: "numeric", timeZone: "Asia/Dhaka",
  });

  const stats: { value: string; label: string }[] = [
    { value: fmt(total), label: "Total outstanding" },
    { value: fmt(overdueTotal), label: "Overdue" },
    { value: String(disputeCount), label: "Disputed" },
    { value: fmt(promisedTotal), label: "Promised repayments" },
    { value: fmt(collected), label: "Collected" },
    { value: String(attentionShopIds.size), label: "Retailers needing attention" },
  ];

  // --- Charts, all from real rows ---------------------------------------
  // (matched / collected are computed above, with the stat row.)

  // Collections over time: matched payments summed by the day the money
  // arrived (paid_at; created_at only for rows that predate the column).
  const byDay = new Map<string, number>();
  for (const p of matched) {
    const day = (p.paid_at ?? p.created_at).slice(0, 10);
    byDay.set(day, (byDay.get(day) ?? 0) + p.amount);
  }
  const shortDate = (iso: string) =>
    new Date(`${iso}T00:00:00+06:00`).toLocaleDateString("en-GB", {
      day: "numeric", month: "short", timeZone: "Asia/Dhaka",
    });
  const collectionsBars: VBar[] = [...byDay.entries()]
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([day, amount]) => ({ label: shortDate(day), value: amount, display: fmt(amount) }));

  // Collections by source: matched payments only.
  const bySource = new Map<string, number>();
  for (const p of matched) {
    const label = sourceLabel(p.source);
    bySource.set(label, (bySource.get(label) ?? 0) + p.amount);
  }
  const sourceRows = [...bySource.entries()].sort((a, b) => b[1] - a[1]);
  const sourceMax = Math.max(0, ...sourceRows.map(([, v]) => v));

  // Open invoices by due date: what is still left to collect, in buckets
  // relative to today. Zero buckets stay visible — they are real zeros.
  const addDays = (iso: string, days: number) => {
    const d = new Date(`${iso}T00:00:00+06:00`);
    d.setDate(d.getDate() + days);
    return d.toISOString().slice(0, 10);
  };
  const buckets = [
    { label: "Overdue", sub: "past due", test: (due: string) => due < todayISO },
    { label: "Due this week", sub: "within 7 days", test: (due: string) => due >= todayISO && due <= addDays(todayISO, 7) },
    { label: "Due next week", sub: "8–14 days", test: (due: string) => due > addDays(todayISO, 7) && due <= addDays(todayISO, 14) },
    { label: "Due later", sub: "after 14 days", test: (due: string) => due > addDays(todayISO, 14) },
  ];
  const aging = buckets.map((b) => {
    const invs = invoices.filter((i) => i.status !== "SETTLED" && b.test(i.due_date));
    const value = invs.reduce((s, i) => s + Math.max(0, i.amount - paidTotalForInvoice(i.id)), 0);
    return { label: b.label, sub: `${invs.length} invoice${invs.length === 1 ? "" : "s"}`, value, display: fmt(value) };
  });

  return (
    <>
      <TopBar section="overview" />

      <div className="px-5 pb-24 pt-6 min-[901px]:px-7 min-[901px]:pt-[26px]">
        {/* Header */}
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <p className="font-mono text-[0.62rem] uppercase tracking-[0.18em] text-vault-muted">
              {dayLabel} · Overview
            </p>
            <h1 className="mt-1 font-vault text-[1.85rem] font-semibold leading-tight tracking-[-0.01em]">
              Every taka owed, accounted for.
            </h1>
          </div>
          <a
            href="/dashboard/add-records"
            className="inline-flex min-h-[42px] items-center rounded-[10px] bg-vault-gold px-4 py-2.5 text-[0.85rem] font-bold text-[#241a02] transition-colors hover:bg-vault-goldsoft"
          >
            + Add Records
          </a>
        </div>

        {/* First step (v0.11.16, review item 8; v0.12.0, §16 item 11):
            shown ONLY while the distributor has no invoices — a
            working distributor does not need a permanent import card
            in the middle of the operational view. The audit called
            this a "banner"; it is a card, and this is the fix. */}
        {invoices.length === 0 && (
        <section aria-label="First step" className="mt-5 rounded-[14px] border border-[rgba(233,185,73,0.4)] bg-[rgba(233,185,73,0.08)] p-5">
          <Kicker>First step</Kicker>
          <h2 className="mt-2 font-vault text-[1.25rem] font-semibold">Import a khata</h2>
          <p className="mt-1 max-w-xl text-[0.9rem] leading-relaxed text-vault-muted">
            Bring in a shop&apos;s paper khata or a spreadsheet — DueMate reads it and the
            queue, ledger and promises fill in from there.
          </p>
          <p className="mt-4">
            <a
              href="/dashboard/add-records"
              className="inline-flex min-h-[44px] items-center rounded-[10px] bg-vault-gold px-5 py-2.5 text-[0.9rem] font-bold text-[#241a02] transition-colors hover:bg-vault-goldsoft"
            >
              Import a khata →
            </a>
          </p>
        </section>
        )}
        {/* Demo-data badge (v0.12.0, §16 item 11): shown only when the
            distributor's data is actually the demo seed — once a real
            shop or invoice exists, the badge goes away. */}
        {isDemoSeedData(distributorId) && (
        <p className="mt-3">
          <span className="inline-block rounded-full border border-[rgba(169,178,204,0.28)] px-3 py-1 font-mono text-[0.65rem] uppercase tracking-[0.14em] text-vault-muted">
            Demo data — seeded shops · Sandbox payments
          </span>
        </p>
        )}

        {/* Stat row — 6 operational figures (v0.12.0, §16 item 11). */}
        <div className="mt-[22px] grid grid-cols-1 gap-3 min-[481px]:grid-cols-2 min-[901px]:grid-cols-3">
          {stats.map((s) => (
            <div
              key={s.label}
              className="rounded-[14px] border border-[rgba(169,178,204,0.18)] bg-vault-panel p-4"
            >
              <b className="block font-vault text-[1.7rem] font-semibold leading-none text-vault-goldsoft">{s.value}</b>
              <span className="mt-1 block font-mono text-[0.6rem] uppercase tracking-[0.16em] text-vault-muted">{s.label}</span>
            </div>
          ))}
        </div>

        {/* Charts — real data only */}
        <div className="mt-3.5 grid grid-cols-1 gap-3.5 min-[901px]:grid-cols-2">
          <section aria-label="Collections over time" className={cardCls}>
            <Kicker>Collections over time</Kicker>
            <h2 className="mt-2 font-vault text-[1.18rem] font-semibold">Money that came in</h2>
            <div className="mt-5">
              {collectionsBars.length > 0 ? (
                <VBarChart bars={collectionsBars} />
              ) : (
                <p className="text-[0.9rem] leading-relaxed text-vault-muted">No payments recorded yet.</p>
              )}
            </div>
            <p className="mt-4 text-[0.85rem] leading-relaxed text-vault-muted">
              Matched payments, by the day the money arrived.
            </p>
          </section>

          <section aria-label="Outstanding versus collected" className={cardCls}>
            <Kicker>Outstanding vs collected</Kicker>
            <h2 className="mt-2 font-vault text-[1.18rem] font-semibold">Owed against received</h2>
            <div className="mt-5 flex flex-col gap-3">
              <HBar label="Outstanding" value={total} max={Math.max(total, collected)} display={fmt(total)} />
              <HBar label="Collected" value={collected} max={Math.max(total, collected)} display={fmt(collected)} barClass="bg-emerald-400" />
            </div>
            <p className="mt-4 text-[0.85rem] leading-relaxed text-vault-muted">
              What is still owed against what has already come in.
            </p>
          </section>

          <section aria-label="Collections by source" className={cardCls}>
            <Kicker>Collections by source</Kicker>
            <h2 className="mt-2 font-vault text-[1.18rem] font-semibold">Where it came from</h2>
            <div className="mt-5 flex flex-col gap-3">
              {sourceRows.length > 0 ? (
                sourceRows.map(([label, value]) => (
                  <HBar key={label} label={label} value={value} max={sourceMax} display={fmt(value)} />
                ))
              ) : (
                <p className="text-[0.9rem] leading-relaxed text-vault-muted">No payments recorded yet.</p>
              )}
            </div>
            <p className="mt-4 text-[0.85rem] leading-relaxed text-vault-muted">
              {sourceRows.length > 0
                ? `Matched payments only — ${sourceRows.map(([label]) => label).join(", ")}.`
                : "Matched payments, by source."}
            </p>
          </section>

          <section aria-label="Open invoices by due date" className={cardCls}>
            <Kicker>Open invoices by due date</Kicker>
            <h2 className="mt-2 font-vault text-[1.18rem] font-semibold">What is left to collect</h2>
            <div className="mt-5">
              <VBarChart bars={aging} />
            </div>
            <p className="mt-4 text-[0.85rem] leading-relaxed text-vault-muted">
              Non-settled invoices, by due date — the amount still left on each.
            </p>
          </section>
        </div>

        {/* RETAILER LINKS — with a visible button to the retailer
            view (v0.11.11, review item 24): the link used to sit only
            in the footer at the very bottom of the page. The footer
            is gone (v0.11.16): this button is the way to the retailer
            view now. */}
        <section id="retailer-links" className={`mt-12 ${cardCls}`}>
          <div className="text-left">
            <Kicker>Retailer links</Kicker>
          </div>
          <RetailerLinkPanel shops={shops.map((s) => ({ id: s.id, name: s.name, phone: s.phone }))} />
          <p className="mt-5">
            <a
              href="/retailer"
              className="inline-block rounded-lg border border-vault-gold/60 px-5 py-2.5 text-sm font-bold text-vault-gold transition-colors hover:border-vault-gold hover:text-vault-goldsoft"
            >
              Retailer view — check your own bills →
            </a>
          </p>
        </section>

        {/* STATUS — PILOT EVIDENCE (v0.12.0, §16 item 11): moved out
            of the main operational view into this separate status area
            at the bottom of the page. Real pilot data when present,
            honest "no pilot data yet" otherwise. The numbers below
            come ONLY from lib/pilot-evidence.ts — never invented,
            never an LOI or a quote made up to fill the box. */}
        <section aria-label="Status — pilot evidence" className={`mt-12 ${cardCls}`}>
          <Kicker>Pilot evidence</Kicker>
          <h2 className="mt-2 font-vault text-[1.18rem] font-semibold">Tested with real shops?</h2>
          {pilot.hasData ? (
            <div className="mt-4">
              {pilot.note && (
                <p className="text-[0.9rem] leading-relaxed text-vault-muted">{pilot.note}</p>
              )}
              <div className="mt-3 flex flex-wrap gap-3">
                {typeof pilot.distributorCount === "number" && (
                  <p className="text-sm text-vault-ink">
                    <b>{pilot.distributorCount}</b> distributor{pilot.distributorCount === 1 ? "" : "s"} in the pilot
                  </p>
                )}
                {typeof pilot.shopCount === "number" && (
                  <p className="text-sm text-vault-ink">
                    <b>{pilot.shopCount}</b> shop{pilot.shopCount === 1 ? "" : "s"} in the pilot
                  </p>
                )}
                {typeof pilot.collectedTotal === "number" && (
                  <p className="text-sm text-vault-ink">
                    <b>{fmt(pilot.collectedTotal)}</b> collected in the pilot
                  </p>
                )}
                {typeof pilot.promiseKeptPct === "number" && (
                  <p className="text-sm text-vault-ink">
                    <b>{pilot.promiseKeptPct}%</b> of pilot promises kept
                  </p>
                )}
              </div>
              {pilot.quotes && pilot.quotes.length > 0 && (
                <div className="mt-4 space-y-2">
                  {pilot.quotes.map((q, i) => (
                    <p key={i} className="text-sm leading-relaxed text-vault-ink/85">
                      “{q.text}” <span className="text-vault-muted">— {q.shop}</span>
                    </p>
                  ))}
                </div>
              )}
            </div>
          ) : (
            <p className="mt-4 text-[0.9rem] leading-relaxed text-vault-muted">
              No pilot data yet — no distributor has run DueMate with real shops, so there are
              no pilot numbers, LOIs or quotes to show here. When a real pilot runs, its measured
              results will appear in this panel.
            </p>
          )}
        </section>
      </div>
    </>
  );
}
