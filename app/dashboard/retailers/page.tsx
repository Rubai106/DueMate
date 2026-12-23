import { listShops, getPool } from "@/lib/db";
import { moneyByShop, EMPTY_POSITION, shopStatusLabel } from "@/lib/money";
import { outcomeLabel } from "@/lib/follow-up";
import { dhakaTodayISO, formatDateBD } from "@/lib/dates";
import { formatTaka } from "@/lib/format";
import { inputCls, ghostBtn } from "@/lib/ui";
import { TopBar } from "../ui";
import { dashboardDistributorId } from "../tenant";
import { contactStatusForShops } from "@/lib/contact-status";
import { Avatar, Chip, Page, PageHeader, moneyCls, primaryBtn, tableCls, tdCls, thCls, type Tone } from "../kit";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

// v0.25.0 — Retailers: every retailer and where their account stands, one
// row each, using the same money definitions as Today and the profile
// (lib/money.ts). Replaces the Ledger (/dashboard/ledger redirects here).
// The row opens the retailer profile, where everything else lives.
// v0.28.0 — the list is the page: totals in the heading, search and filters in
// one bar with the result count, one line per retailer. The four tiles went
// because they repeated the filters. Phones get stacked rows, not a table.
const PAGE_SIZE = 50;
type Show = "owing" | "overdue" | "hold" | "nocontact" | "fixphone" | "all";
const SHOW: [Show, string][] = [["owing", "Owing"], ["overdue", "Overdue"], ["hold", "Disputed / on hold"], ["nocontact", "Do not contact"], ["fixphone", "Fix phone"], ["all", "All"]];

const statusOf = shopStatusLabel;
const STATUS_TONE: Record<string, Tone> = { red: "stop", amber: "warn", green: "ok", grey: "muted" };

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
        min(i.due_date) FILTER (WHERE i.status='OPEN')::text AS due_on
       FROM invoices i LEFT JOIN promises p ON p.invoice_id = i.id
      WHERE i.distributor_id = $1 GROUP BY i.shop_id`, [distributorId, todayISO]),
  ]);
  const contactStatus = await contactStatusForShops(distributorId, shops.map((s) => s.id));
  const hitShops = new Set((invoiceHits?.rows ?? []).map((r) => Number(r.shop_id)));
  const contact = new Map(lastContacts.rows.map((r) => [Number(r.shop_id), { result: String(r.result), day: String(r.day) }]));
  const nextBy = new Map(nextDates.rows.map((r) => [Number(r.shop_id), { promise: r.promise_on ? String(r.promise_on) : null, due: r.due_on ? String(r.due_on) : null }]));
  const needle = query.toLowerCase();
  const pos = (id: number) => money.get(id) ?? EMPTY_POSITION;
  const cs = (id: number) => contactStatus.get(id);
  const rows = shops
    .filter((s) => !needle || s.name.toLowerCase().includes(needle) || String(s.phone ?? "").includes(needle) || hitShops.has(s.id))
    .filter((s) => {
      const p = pos(s.id);
      if (query || show === "all") return true;
      if (show === "overdue") return p.overdue > 0;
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
  const total = (k: "owed" | "overdue") => shops.reduce((t, s) => t + pos(s.id)[k], 0);
  const optedOut = shops.filter((s) => cs(s.id)?.optedOut).length;
  const badPhone = shops.filter((s) => cs(s.id)?.phoneState === "invalid").length;
  const counts: Record<Show, number> = {
    owing: owingShops.length, overdue: shops.filter((s) => pos(s.id).overdue > 0).length,
    hold: shops.filter((s) => pos(s.id).disputed > 0 || pos(s.id).on_hold > 0).length, nocontact: optedOut, fixphone: badPhone, all: shops.length,
  };

  const resultLine = <>{rows.length} retailer{rows.length === 1 ? "" : "s"}, most overdue first</>;
  // One view model per row, shared by the table and the phone list.
  const items = pageRows.map((s) => {
    const p = pos(s.id), st = statusOf(p), c = cs(s.id), nd = nextBy.get(s.id), last = contact.get(s.id);
    // Plain "Overdue" is the normal case here: words, not fifty identical chips.
    const status = st.text === "Overdue" ? <span className="font-medium text-[#6b4a00]">{st.text}</span>
      : st.tone === "grey" ? <span className="text-vault-muted">{st.text}</span> : <Chip tone={STATUS_TONE[st.tone]}>{st.text}</Chip>;
    return {
      s, id: s.id, name: `${s.name}${(sameName.get(s.name) ?? 0) > 1 && s.phone ? ` (${s.phone})` : ""}`, p, status,
      optedOut: c?.optedOut ? <Chip tone="stop">Do not contact</Chip> : null,
      phone: c?.phoneState === "invalid" ? <Chip tone="warn" title={`Stored as “${s.phone}”`}>Invalid phone</Chip>
        : c?.phoneState === "missing" ? <span className="text-vault-muted">No phone</span> : <span className="font-mono tabular-nums">{s.phone}</span>,
      next: nd?.promise ? `Commitment ${formatDateBD(nd.promise)}` : nd?.due && p.owed > 0 ? `${nd.due.slice(0, 10) < todayISO ? "Was due" : "Due"} ${formatDateBD(nd.due)}` : null,
      last: last ? `${outcomeLabel(last.result)} · ${formatDateBD(last.day)}` : null,
    };
  });
  const dash = <span className="text-vault-muted"><span aria-hidden="true">—</span><span className="sr-only">None</span></span>;

  return (
    <>
      <TopBar section="retailers" hideTitle />
      <Page>
        <PageHeader title="Retailers" sub={shops.length === 0 ? undefined : <>{owingShops.length} of {shops.length} owe <b className="font-semibold tabular-nums text-vault-ink">{formatTaka(total("owed"))}</b> · <b className="font-semibold tabular-nums text-vault-ink">{formatTaka(total("overdue"))}</b> overdue</>}
          actions={<a href="/dashboard/add-records" className={primaryBtn}>Add retailer</a>} />

        {shops.length === 0 ? (
          <div className="mt-5 rounded-xl border border-hairline bg-surface px-5 py-8 shadow-card">
            <h2 className="font-semibold">Add your first retailer</h2>
            <p className="mt-1 max-w-md text-sm text-vault-muted">Type them in, or import a CSV/Excel file or khata photo. You check every row before it counts.</p>
            <a href="/dashboard/add-records" className={`mt-4 ${primaryBtn}`}>Add or import</a>
          </div>
        ) : (
          <div className="mt-5 overflow-hidden rounded-xl border border-hairline bg-surface shadow-card">
            <div className="grid gap-3 border-b border-hairline p-4">
              <form method="get" action="/dashboard/retailers" role="search" className="flex min-w-0 max-w-xl items-end gap-2">
                <label className="min-w-0 flex-1 text-sm">
                  <span className="sr-only">Find a retailer</span>
                  <input name="q" defaultValue={query} className={inputCls + " min-h-11"} placeholder="Name, phone or invoice number" aria-label="Find a retailer" />
                </label>
                <input type="hidden" className="hidden" name="show" value={show} />
                <button type="submit" className={ghostBtn + " min-h-11"}>Search</button>
              </form>
              <nav aria-label="Show" className="-mx-1 flex min-w-0 flex-wrap items-center gap-1 text-sm">
                {SHOW.map(([k, label]) => {
                  const on = !query && show === k;
                  return (
                    <a key={k} href={"/dashboard/retailers?" + new URLSearchParams({ show: k, page: "1" })} aria-current={on ? "true" : undefined}
                      className={`inline-flex min-h-11 items-center gap-1.5 rounded-lg px-2.5 sm:px-3 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-vault-gold ${on ? "bg-accent-soft font-semibold text-vault-gold" : "text-vault-muted hover:bg-paper hover:text-vault-ink"}`}>
                      {label}<span className="text-xs tabular-nums">{counts[k]}</span></a>
                  );
                })}
              </nav>
            </div>
            <div className="flex flex-wrap items-center justify-between gap-x-4 px-4 py-2 text-xs text-vault-muted">
              <p role="status">{rows.length === 0 ? (query ? `No retailer matches “${query}”.` : "No retailer in this view.") : resultLine}{pageCount > 1 && ` · page ${page} of ${pageCount}`}</p>
              {query && <p>Searching all retailers — filters are paused. <a className="inline-flex min-h-8 items-center font-semibold text-vault-gold hover:text-vault-goldsoft" href={"/dashboard/retailers?show=" + show}>Clear search</a></p>}
              {!query && show !== "owing" && <a className="inline-flex min-h-8 items-center font-semibold text-vault-gold hover:text-vault-goldsoft" href="/dashboard/retailers">Clear filter</a>}
            </div>
            {rows.length > 0 && (
              <>
                <ul className="divide-y divide-hairline border-t border-hairline sm:hidden">
                  {items.map(({ s, ...r }) => (
                    <li key={r.id}>
                      <a href={`/dashboard/shops/${s.id}`} className="grid gap-1 px-4 py-3 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-vault-gold">
                        <span className="flex items-start justify-between gap-3"><span className="flex min-w-0 items-center gap-2.5 font-semibold"><Avatar size="sm" name={s.name} /><span className="min-w-0 [overflow-wrap:anywhere]">{r.name}</span></span><span className={`shrink-0 font-semibold ${moneyCls}`}>{formatTaka(r.p.owed)}</span></span>
                        <span className="flex items-start justify-between gap-3 text-xs text-vault-muted"><span>{r.next ?? "No date"}</span><span className="shrink-0 text-right">{r.p.overdue > 0 && r.p.overdue !== r.p.owed ? `${formatTaka(r.p.overdue)} overdue` : r.status}</span></span>
                        {(r.optedOut || cs(r.id)?.phoneState === "invalid") && <span className="flex flex-wrap gap-1.5">{r.optedOut}{cs(r.id)?.phoneState === "invalid" && r.phone}</span>}
                      </a>
                    </li>
                  ))}
                </ul>
                <table className={`${tableCls} hidden border-t border-hairline sm:table`}>
                  <caption className="sr-only">{resultLine}</caption>
                  <thead>
                    <tr>
                      <th scope="col" className={`${thCls} pl-4`}>Retailer</th>
                      <th scope="col" className={thCls}>Phone</th>
                      <th scope="col" className={`${thCls} text-right`}>Owed</th>
                      <th scope="col" className={`${thCls} text-right`}>Overdue</th>
                      <th scope="col" className={`${thCls} pl-6`}>Status</th>
                      <th scope="col" className={`${thCls} hidden min-[1180px]:table-cell`}>Next date</th>
                      <th scope="col" className={`${thCls} hidden whitespace-nowrap pr-4 min-[1400px]:table-cell`}>Last contact</th>
                    </tr>
                  </thead>
                  <tbody>
                    {items.map(({ s, ...r }) => (
                      <tr key={r.id} className="[&:last-child>td]:border-b-0 hover:bg-[#f7f9f8] [&>td]:py-1.5 [&>td]:align-middle">
                        <td className={`${tdCls} pl-4`}>
                          <span className="flex flex-wrap items-center gap-x-2.5"><Avatar size="sm" name={s.name} />
                            <a href={`/dashboard/shops/${s.id}`} className="inline-flex min-h-10 items-center rounded font-semibold hover:text-vault-goldsoft focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-vault-gold">{r.name}</a>{r.optedOut}
                          </span>
                        </td>
                        <td className={`${tdCls} whitespace-nowrap`}>{r.phone}</td>
                        <td className={`${tdCls} whitespace-nowrap ${moneyCls}`}>{formatTaka(r.p.owed)}</td>
                        <td className={`${tdCls} whitespace-nowrap ${moneyCls}`}>{r.p.overdue ? formatTaka(r.p.overdue) : dash}</td>
                        <td className={`${tdCls} whitespace-nowrap pl-6`}>{r.status}</td>
                        <td className={`${tdCls} hidden whitespace-nowrap min-[1180px]:table-cell`}>{r.next ?? dash}</td>
                        <td className={`${tdCls} hidden pr-4 min-[1400px]:table-cell`}>{r.last ?? dash}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </>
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
