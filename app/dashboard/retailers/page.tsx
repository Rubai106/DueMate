import { listShops, getPool } from "@/lib/db";
import { moneyByShop, totalPosition, EMPTY_POSITION, shopStatusLabel } from "@/lib/money";
import { outcomeLabel } from "@/lib/follow-up";
import { dhakaTodayISO, formatDateBD } from "@/lib/dates";
import { formatTaka } from "@/lib/format";
import { inputCls, ghostBtn } from "@/lib/ui";
import { Split } from "../charts";
import MoneyBar from "../MoneyBar";
import NarrowList from "./NarrowList";
import { TopBar } from "../ui";
import { dashboardDistributorId } from "../tenant";
import { contactStatusForShops } from "@/lib/contact-status";
import { Avatar, Chip, Page, Icon, PageHeader, moneyCls, primaryBtn, tableCls, tdCls, thCls, type Tone } from "../kit";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

// v0.25.0 — Retailers: every retailer and where their account stands, one
// row each, using the same money definitions as Today and the profile
// (lib/money.ts). Replaces the Ledger (/dashboard/ledger redirects here).
// The row opens the retailer profile, where everything else lives.
// The total owed is one bar on top; each part of it filters the list. A row's
// bar is that shop's own money against the largest on the page, never a rating.
// Phones get stacked rows, not a table.
const PAGE_SIZE = 50;
type Show = "owing" | "overdue" | "notdue" | "hold" | "nocontact" | "fixphone" | "all";
const SHOW: [Show, string][] = [["owing", "Owing"], ["overdue", "Overdue"], ["notdue", "Not due yet"], ["hold", "Disputed / on hold"], ["nocontact", "Do not contact"], ["fixphone", "Fix phone"], ["all", "All"]];

const statusOf = shopStatusLabel;

export default async function RetailersPage({ searchParams }: { searchParams?: Promise<{ q?: string; page?: string; show?: string }> }) {
  const distributorId = await dashboardDistributorId();
  const params = (await searchParams) ?? {};
  const query = String(params.q ?? "").trim().slice(0, 80);
  const show: Show = SHOW.some(([k]) => k === params.show) ? (params.show as Show) : "owing";
  const todayISO = dhakaTodayISO();
  const [shops, money, invoiceHits, lastContacts, nextDates] = await Promise.all([
    listShops(distributorId),
    moneyByShop(distributorId, todayISO),
    query ? getPool().query("SELECT DISTINCT shop_id FROM invoices WHERE distributor_id=$1 AND number ILIKE '%' || $2 || '%'", [distributorId, query]) : null,
    getPool().query(`SELECT DISTINCT ON (i.shop_id) i.shop_id, r.result, (r.created_at AT TIME ZONE 'Asia/Dhaka')::date::text AS day
       FROM follow_up_reviews r JOIN invoices i ON i.id = r.invoice_id
      WHERE r.distributor_id = $1 ORDER BY i.shop_id, r.id DESC`, [distributorId]),
    // Next relevant date per retailer: the earliest confirmed commitment
    // still ahead, else the earliest due date of an unpaid bill.
    getPool().query(`SELECT i.shop_id,
        min(p.promised_date) FILTER (WHERE p.status='LOCKED' AND p.promised_date >= $2::date)::text AS promise_on,
        min(i.due_date) FILTER (WHERE i.status='OPEN')::text AS due_on,
        -- The bill Follow up opens: the oldest unpaid one no person is handling.
        (array_agg(i.id ORDER BY i.due_date, i.id) FILTER (WHERE i.status='OPEN'
          AND NOT EXISTS (SELECT 1 FROM escalations e WHERE e.invoice_id = i.id AND e.status = 'OPEN')))[1] AS bill_id
       FROM invoices i LEFT JOIN promises p ON p.invoice_id = i.id
      WHERE i.distributor_id = $1 GROUP BY i.shop_id`, [distributorId, todayISO]),
  ]);
  const contactStatus = await contactStatusForShops(distributorId, shops.map((s) => s.id));
  const hitShops = new Set((invoiceHits?.rows ?? []).map((r) => Number(r.shop_id)));
  const contact = new Map(lastContacts.rows.map((r) => [Number(r.shop_id), { result: String(r.result), day: String(r.day) }]));
  const nextBy = new Map(nextDates.rows.map((r) => [Number(r.shop_id), { promise: r.promise_on ? String(r.promise_on) : null, due: r.due_on ? String(r.due_on) : null, bill: r.bill_id ? Number(r.bill_id) : null }]));
  const needle = query.toLowerCase();
  const pos = (id: number) => money.get(id) ?? EMPTY_POSITION;
  const notDue = (p: typeof EMPTY_POSITION) => p.collectible - p.overdue;
  const cs = (id: number) => contactStatus.get(id);
  const rows = shops
    .filter((s) => !needle || s.name.toLowerCase().includes(needle) || String(s.phone ?? "").includes(needle) || hitShops.has(s.id))
    .filter((s) => {
      const p = pos(s.id);
      if (query || show === "all") return true;
      if (show === "overdue") return p.overdue > 0;
      if (show === "notdue") return notDue(p) > 0;
      if (show === "hold") return p.disputed > 0 || p.on_hold > 0;
      if (show === "nocontact") return !!cs(s.id)?.optedOut;
      if (show === "fixphone") return cs(s.id)?.phoneState === "invalid";
      return p.owed > 0;
    })
    .sort((a, b) => pos(b.id).overdue - pos(a.id).overdue || pos(b.id).owed - pos(a.id).owed || a.name.localeCompare(b.name) || a.id - b.id);
  const pageCount = Math.max(1, Math.ceil(rows.length / PAGE_SIZE));
  const page = Math.min(pageCount, Math.max(1, Number.parseInt(String(params.page ?? "1"), 10) || 1));
  const pageRows = rows.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);
  const href = (o: Record<string, string>) => "/dashboard/retailers?" + new URLSearchParams({ ...(query ? { q: query } : {}), show, ...o });
  const sameName = new Map<string, number>();
  for (const s of shops) sameName.set(s.name, (sameName.get(s.name) ?? 0) + 1);
  const owingShops = shops.filter((s) => pos(s.id).owed > 0);
  const all = totalPosition(shops.map((s) => pos(s.id)));
  const optedOut = shops.filter((s) => cs(s.id)?.optedOut).length;
  const badPhone = shops.filter((s) => cs(s.id)?.phoneState === "invalid").length;
  const counts: Record<Show, number> = {
    owing: owingShops.length, overdue: shops.filter((s) => pos(s.id).overdue > 0).length,
    notdue: shops.filter((s) => notDue(pos(s.id)) > 0).length,
    hold: shops.filter((s) => pos(s.id).disputed > 0 || pos(s.id).on_hold > 0).length, nocontact: optedOut, fixphone: badPhone, all: shops.length,
  };

  const resultLine = <>{rows.length} retailer{rows.length === 1 ? "" : "s"}, most overdue first</>;
  const biggest = Math.max(1, ...pageRows.map((s) => pos(s.id).owed));
  const daysTo = (iso: string) => Math.round((Date.parse(iso.slice(0, 10)) - Date.parse(todayISO)) / 86400000);
  const plural = (n: number) => `${n} day${n === 1 ? "" : "s"}`;
  // One view model per row, shared by the table and the phone list.
  const items = pageRows.map((s) => {
    const p = pos(s.id), st = statusOf(p), c = cs(s.id), nd = nextBy.get(s.id), last = contact.get(s.id);
    const parts: [Tone, number, string][] = [["warn", p.overdue, "overdue"], ["muted", notDue(p), "not due yet"], ["stop", p.disputed, "disputed"], ["stop", p.on_hold, "on hold"]];
    const has = parts.filter(([, n]) => n > 0), d = nd?.due ? daysTo(nd.due) : 0;
    return {
      s, id: s.id, name: `${s.name}${(sameName.get(s.name) ?? 0) > 1 && s.phone ? ` (${s.phone})` : ""}`, p, has,
      find: `${s.name} ${s.phone ?? ""}`.normalize("NFC").toLowerCase(),
      // One kind of money needs its name only; a mix needs each amount.
      words: has.length > 1 ? has.map(([, n, w]) => `${formatTaka(n)} ${w}`).join(" · ") : st.text,
      optedOut: c?.optedOut ? <Chip tone="stop">Do not contact</Chip> : null,
      badPhone: c?.phoneState === "invalid",
      phone: c?.phoneState === "invalid" ? <Chip tone="warn" title={`Stored as “${s.phone}”`}>Invalid phone</Chip>
        : c?.phoneState === "missing" ? <span className="text-vault-muted">No phone</span> : <span className="tabular-nums">{s.phone}</span>,
      next: nd?.promise ? { tone: "info" as Tone, text: `Agreed ${formatDateBD(nd.promise)}`, sub: daysTo(nd.promise) === 0 ? "today" : `in ${plural(daysTo(nd.promise))}` }
        : nd?.due && p.owed > 0 ? { tone: (d < 0 ? "warn" : "muted") as Tone, text: d < 0 ? `${plural(-d)} late` : d === 0 ? "Due today" : `Due in ${plural(d)}`, sub: `${d < 0 ? "was due" : "due"} ${formatDateBD(nd.due)}` } : null,
      last: last ? `${outcomeLabel(last.result)} · ${formatDateBD(last.day)}` : null,
      follow: !c?.optedOut && p.collectible > 0 && nd?.bill ? `/dashboard/follow-up/${nd.bill}` : null,
      cash: p.owed > 0 ? `/dashboard/settlement?shopId=${s.id}${nd?.bill ? `&invoiceId=${nd.bill}` : ""}#record` : null,
    };
  });
  type Item = (typeof items)[number];
  const NEXT: Record<string, string> = { info: "text-[#24466b]", warn: "text-[#6b4a00]", muted: "text-vault-ink" };
  const bar = (r: Item) => <MoneyBar of={biggest} parts={r.has.map(([t, n]) => [t, n])} />;
  const act = "inline-flex min-h-11 items-center justify-center gap-1.5 whitespace-nowrap rounded-lg border border-hairline px-3 text-sm font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-vault-gold";
  const dash = <span className="text-vault-muted"><span aria-hidden="true">—</span><span className="sr-only">None</span></span>;

  return (
    <>
      <TopBar section="retailers" hideTitle />
      <Page>
        <PageHeader title="Retailers" sub={shops.length === 0 ? undefined : <>{owingShops.length} of {shops.length} owe you money</>}
          actions={<a href="/dashboard/add-records" className={primaryBtn}>Add retailer</a>} />

        {shops.length === 0 ? (
          <div className="mt-5 rounded-xl border border-hairline bg-surface px-5 py-8 shadow-card">
            <h2 className="font-semibold">Add your first retailer</h2>
            <p className="mt-1 max-w-md text-sm text-vault-muted">Type them in, or import a CSV/Excel file or khata photo. You check every row before it counts.</p>
            <a href="/dashboard/add-records" className={`mt-4 ${primaryBtn}`}>Add or import</a>
          </div>
        ) : (
          <div className="mt-6">
            {all.owed > 0 && (
              <section aria-labelledby="owed-h" className="mb-7">
                <h2 id="owed-h" className="text-sm text-vault-muted">Total owed</h2>
                <p className="mb-3 font-mono text-[2rem] font-bold leading-tight tracking-[-0.035em] tabular-nums">{formatTaka(all.owed)}</p>
                <Split big parts={[
                  { key: "overdue", label: "Overdue", value: all.overdue, tone: "warn" as Tone, href: "/dashboard/retailers?show=overdue" },
                  { key: "notdue", label: "Not due yet", value: notDue(all), tone: "muted" as Tone, href: "/dashboard/retailers?show=notdue" },
                  { key: "hold", label: "Disputed or on hold", value: all.disputed + all.on_hold, tone: "stop" as Tone, href: "/dashboard/retailers?show=hold" },
                ].filter((x) => x.value > 0)} />
              </section>
            )}
            <div className="grid gap-3 pb-3 min-[1180px]:flex min-[1180px]:items-center min-[1180px]:justify-between">
              <form method="get" action="/dashboard/retailers" role="search" className="flex min-w-0 max-w-xl items-end gap-2 min-[1180px]:w-[22rem]">
                <label className="min-w-0 flex-1 text-sm">
                  <span className="sr-only">Find a retailer</span>
                  <input id="shop-q" name="q" autoComplete="off" defaultValue={query} className={inputCls + " min-h-11"} placeholder="Name, phone or invoice number" aria-label="Find a retailer" />
                </label>
                <input type="hidden" className="hidden" name="show" value={show} />
                <button type="submit" className={ghostBtn + " min-h-11"}>Search</button>
              </form>
              <nav aria-label="Show" className="-mx-4 flex min-w-0 items-center gap-1.5 overflow-x-auto px-4 py-0.5 text-sm [scrollbar-width:none] sm:mx-0 sm:flex-wrap sm:px-0">
                {SHOW.filter(([k]) => counts[k] > 0 || k === show || k === "all" || k === "hold" || k === "nocontact").map(([k, label]) => {
                  const on = !query && show === k;
                  return (
                    <a key={k} href={"/dashboard/retailers?" + new URLSearchParams({ show: k, page: "1" })} aria-current={on ? "true" : undefined}
                      className={`inline-flex min-h-11 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full px-3 sm:px-3.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-vault-gold ${on ? "bg-vault-gold font-semibold text-white" : "bg-[#f3f6f4] text-vault-ink hover:bg-accent-soft"}`}>
                      {label}<span className="text-xs tabular-nums">{counts[k]}</span></a>
                  );
                })}
              </nav>
            </div>
            <div className="flex flex-wrap items-center justify-between gap-x-4 py-2 text-sm text-vault-muted">
              <p role="status">{rows.length === 0 ? (query ? `No retailer matches “${query}”.` : "No retailer in this view.") : resultLine}{pageCount > 1 && ` · page ${page} of ${pageCount}`}</p>
              <NarrowList list="shop-list" input="shop-q" />
              {query && <p>Searching all retailers — filters are paused. <a className="inline-flex min-h-8 items-center font-semibold text-vault-gold hover:text-vault-goldsoft" href={"/dashboard/retailers?show=" + show}>Clear search</a></p>}
              {!query && show !== "owing" && <a className="inline-flex min-h-8 items-center font-semibold text-vault-gold hover:text-vault-goldsoft" href="/dashboard/retailers">Clear filter</a>}
            </div>
            {rows.length > 0 && (
              <div id="shop-list">
                <ul className="divide-y divide-hairline border-y border-hairline sm:hidden">
                  {items.map(({ s, ...r }) => (
                    <li key={r.id} data-shop={r.id} data-find={r.find} className="py-3.5">
                      <a href={`/dashboard/shops/${s.id}`} className="grid gap-2 text-[0.95rem] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-vault-gold">
                        <span className="flex items-center justify-between gap-3"><span className="flex min-w-0 items-center gap-2.5 font-semibold"><Avatar size="sm" name={s.name} /><span className="min-w-0 [overflow-wrap:anywhere]">{r.name}</span></span><span className={`shrink-0 font-semibold ${moneyCls}`}>{formatTaka(r.p.owed)}</span></span>
                        {r.p.owed > 0 && bar({ s, ...r })}
                      </a>
                      <div className="mt-1.5 flex flex-wrap items-center justify-between gap-2">
                        <p className="min-w-0 flex-1 basis-24 text-[0.82rem] leading-snug text-vault-muted">{r.words}{r.next && <span className={`block font-semibold ${NEXT[r.next.tone]}`}>{r.next.text}</span>}</p>
                        <p className="flex gap-1.5">
                          {r.follow && <a href={r.follow} aria-label={`Follow up ${r.name}`} className={`${act} text-vault-gold`}>Follow up</a>}
                          {r.cash && <a href={r.cash} aria-label={`Write down cash from ${r.name}`} className={act}><Icon name="money" className="h-5 w-5" />Cash</a>}
                        </p>
                      </div>
                      {(r.optedOut || r.badPhone) && <p className="mt-2 flex flex-wrap gap-1.5">{r.optedOut}{r.badPhone && r.phone}</p>}
                    </li>
                  ))}
                </ul>
                <table className={`${tableCls} hidden border-t border-hairline sm:table`}>
                  <caption className="sr-only">{resultLine}</caption>
                  <thead>
                    <tr>
                      <th scope="col" className={`${thCls} pl-0`}>Retailer</th>
                      <th scope="col" className={`${thCls} text-right`}>Owed</th>
                      <th scope="col" className={`${thCls} hidden w-[24%] pl-4 min-[1100px]:table-cell`}>How much, side by side</th>
                      <th scope="col" className={thCls}>Next date</th>
                      <th scope="col" className={`${thCls} hidden whitespace-nowrap pr-4 min-[1400px]:table-cell`}>Last contact</th>
                      <th scope="col" className={`${thCls} pr-0`}><span className="sr-only">Actions</span></th>
                    </tr>
                  </thead>
                  <tbody>
                    {items.map(({ s, ...r }) => (
                      <tr key={r.id} data-shop={r.id} data-find={r.find} className="group/row [&:last-child>td]:border-b-0 hover:bg-[#f7f9f8] [&>td]:align-middle">
                        <td className={`${tdCls} pl-0`}>
                          <span className="flex items-center gap-x-3"><Avatar name={s.name} />
                            <span className="min-w-0"><a href={`/dashboard/shops/${s.id}`} className="rounded text-[0.95rem] font-semibold hover:text-vault-goldsoft focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-vault-gold">{r.name}</a>
                              <span className="mt-0.5 flex flex-wrap gap-1.5 text-[0.82rem] text-vault-muted">{r.phone}{r.optedOut}</span></span>
                          </span>
                        </td>
                        <td className={`${tdCls} whitespace-nowrap text-[0.98rem] font-semibold ${moneyCls}`}>{formatTaka(r.p.owed)}</td>
                        <td className={`${tdCls} hidden pl-4 min-[1100px]:table-cell`}>{r.p.owed > 0 && bar({ s, ...r })}<span className={`block text-[0.82rem] text-vault-muted ${r.p.owed > 0 ? "mt-1.5" : ""}`}>{r.words}</span></td>
                        <td className={`${tdCls} whitespace-nowrap`}>{r.next ? <><span className={`font-semibold ${NEXT[r.next.tone]}`}>{r.next.text}</span><span className="block text-[0.82rem] text-vault-muted">{r.next.sub}</span></> : dash}</td>
                        <td className={`${tdCls} hidden pr-4 min-[1400px]:table-cell`}>{r.last ?? dash}</td>
                        <td className={`${tdCls} !py-2 pr-0`}>
                          <span className="flex justify-end gap-1.5">
                            {r.follow && <a href={r.follow} aria-label={`Follow up ${r.name}`} className={`${act} transition-colors hover:border-vault-gold group-hover/row:border-vault-gold group-hover/row:text-vault-gold`}>Follow up</a>}
                            {r.cash && <a href={r.cash} title="Write down cash" aria-label={`Write down cash from ${r.name}`} className={`${act} transition-colors hover:border-vault-gold group-hover/row:text-vault-gold`}><Icon name="money" className="h-5 w-5" />Cash</a>}
                          </span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}
        {pageCount > 1 && (
          <nav aria-label="Pages" className="mt-4 flex items-center justify-between gap-2 text-sm">
            {page > 1 ? <a className={ghostBtn + " inline-flex min-h-11 items-center"} href={href({ page: String(page - 1) })}>← Previous</a> : <span />}
            <span className="text-vault-muted">Page {page} of {pageCount}</span>
            {page < pageCount ? <a className={ghostBtn + " inline-flex min-h-11 items-center"} href={href({ page: String(page + 1) })}>Next →</a> : <span />}
          </nav>
        )}
      </Page>
    </>
  );
}
