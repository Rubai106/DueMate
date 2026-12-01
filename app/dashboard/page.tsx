import {
  listShops, listInvoices, listPayments, listPromises,
  outstandingTotal, paidTotalForInvoice,
} from "@/lib/db";
import RetailerLinkPanel from "../RetailerLinkPanel";
import { fmt, sourceLabel, cardCls, Kicker, TopBar, HBar, VBarChart, type VBar } from "./ui";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

// Overview (v0.11.11): the one combined page — header, live stats, and
// charts built from the REAL rows only. The stacked sections moved to
// their own routes; this page shows stats + charts, not the sections.
// Every chart labels its source honestly; a chart with no data says so
// instead of showing an invented figure.
export default async function Dashboard() {
  const shops = listShops();
  const invoices = listInvoices();
  const payments = listPayments();
  const promises = listPromises();
  const total = outstandingTotal();
  const todayISO = new Date().toISOString().slice(0, 10);

  const keptCount = promises.filter((p) => p.status === "KEPT").length;
  const keptPct = promises.length > 0 ? Math.round((keptCount / promises.length) * 100) : null;
  const disputeCount = invoices.filter((i) => i.status === "DISPUTED").length;
  // The mockup's static "Tuesday" becomes the real Dhaka day/date.
  const dayLabel = new Date().toLocaleDateString("en-GB", {
    weekday: "long", day: "numeric", month: "short", year: "numeric", timeZone: "Asia/Dhaka",
  });

  const stats: { value: string; label: string }[] = [
    { value: fmt(total), label: "Outstanding · confirmed" },
    { value: String(shops.length), label: "Shops" },
    { value: keptPct === null ? "—" : `${keptPct}%`, label: "Promise-kept" },
    { value: String(disputeCount), label: "Dispute open" },
  ];

  // --- Charts, all from real rows ---------------------------------------
  const matched = payments.filter((p) => p.matched === 1);
  const collected = matched.reduce((s, p) => s + p.amount, 0);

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

        {/* Stat row */}
        <div className="mt-[22px] grid grid-cols-1 gap-3 min-[481px]:grid-cols-2 min-[901px]:grid-cols-4">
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
              Matched payments only — bKash, cash, and simulated card.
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
            in the footer at the very bottom of the page. */}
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

        <footer className="mt-12 font-mono text-[10px] uppercase tracking-[0.22em] text-vault-muted/70">
          DueMate — real database build · seeded demo shops
          <br />
          <a href="/retailer" className="text-vault-gold underline">Retailer view — check your own bills →</a>
        </footer>
      </div>
    </>
  );
}
