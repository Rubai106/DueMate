import { listShops, getPool } from "@/lib/db";
import { moneyByShop, EMPTY_POSITION, shopStatusLabel } from "@/lib/money";
import { outcomeLabel } from "@/lib/follow-up";
import { dhakaTodayISO, formatDateBD } from "@/lib/dates";
import { formatTaka } from "@/lib/format";
import { inputCls, ghostBtn } from "@/lib/ui";
import { TopBar } from "../ui";
import { dashboardDistributorId } from "../tenant";
import { contactStatusForShops } from "@/lib/contact-status";
import { Chip, PageHeader, StatTile, primaryBtn, type Tone } from "../kit";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

// v0.25.0 — Retailers: every retailer and where their account stands, one
// row each, using the same money definitions as Today and the profile
// (lib/money.ts). Replaces the Ledger (/dashboard/ledger redirects here).
// The row opens the retailer profile, where everything else lives.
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

  return (
    <>
      <TopBar section="retailers" hideTitle />
      <div className="px-5 pb-24 pt-5 min-[901px]:px-7">
        <PageHeader title="Retailers" sub={`${shops.length} retailer${shops.length === 1 ? "" : "s"} · ${owingShops.length} owing money`}
          actions={<a href="/dashboard/add-records" className={primaryBtn}>Add retailer</a>} />

        {shops.length > 0 && (
          <div className="mt-4 grid grid-cols-2 gap-3 lg:grid-cols-4">
            <StatTile label="Owed by retailers" value={formatTaka(total("owed"))} hint={`${owingShops.length} retailer${owingShops.length === 1 ? "" : "s"}`} href="/dashboard/retailers?show=owing" icon="wallet" />
            <StatTile label="Overdue" value={formatTaka(total("overdue"))} tone={total("overdue") > 0 ? "warn" : undefined} hint={`${counts.overdue} retailer${counts.overdue === 1 ? "" : "s"}`} href="/dashboard/retailers?show=overdue" icon="clock" />
            <StatTile label="Do not contact" value={optedOut} tone={optedOut ? "stop" : undefined} hint="Asked not to be contacted" href="/dashboard/retailers?show=nocontact" icon="pause" />
            <StatTile label="Phone to fix" value={badPhone} tone={badPhone ? "warn" : undefined} hint="Invalid number on record" href="/dashboard/retailers?show=fixphone" icon="phone" />
          </div>
        )}

        <div className="mt-5 flex flex-wrap items-end justify-between gap-3">
          <form method="get" action="/dashboard/retailers" role="search" className="flex min-w-0 flex-1 flex-wrap items-end gap-2">
            <label className="grid min-w-[14rem] flex-1 gap-1 text-sm">
              <span className="sr-only">Find a retailer</span>
              <input name="q" defaultValue={query} className={inputCls} placeholder="Name, phone or invoice number" aria-label="Find a retailer" />
            </label>
            <input type="hidden" className="hidden" name="show" value={show} />
            <button type="submit" className={ghostBtn + " min-h-11"}>Search</button>
            {query && <a href={"/dashboard/retailers?show=" + show} className={ghostBtn + " inline-flex min-h-11 items-center"}>Clear</a>}
          </form>
        </div>
        <nav aria-label="Show" className="mt-3 flex flex-wrap items-center gap-1.5 text-sm">
          {SHOW.map(([k, label]) => (
            <a key={k} href={"/dashboard/retailers?" + new URLSearchParams({ show: k, page: "1" })} aria-current={!query && show === k ? "true" : undefined}
              className={`inline-flex min-h-11 items-center gap-1.5 rounded-full border px-3 ${!query && show === k ? "border-vault-ink bg-vault-ink text-white" : "border-hairline bg-surface text-vault-ink hover:border-vault-gold"}`}>
              {label}<span className={`font-mono text-xs ${!query && show === k ? "text-white/80" : "text-vault-muted"}`}>{counts[k]}</span></a>
          ))}
        </nav>
        {query && <p className="mt-2 text-xs text-vault-muted">Searching all retailers — filters are paused. <a className="font-semibold text-vault-gold" href={"/dashboard/retailers?show=" + show}>Clear search</a></p>}
        {shops.length === 0 ? (
          <div className="mt-4 rounded-xl border border-hairline bg-surface px-5 py-8 text-center">
            <p className="font-semibold">Add your first retailer</p>
            <p className="mx-auto mt-1 max-w-md text-sm text-vault-muted">Type them in, or import a CSV/Excel file or khata photo. You check every row before it counts.</p>
            <a href="/dashboard/add-records" className={`mt-4 ${primaryBtn}`}>Add or import</a>
          </div>
        ) : rows.length === 0 ? (
          <p className="mt-4 rounded-xl border border-hairline bg-surface px-4 py-6 text-center text-sm text-vault-muted" aria-live="polite">{query ? `No retailer matches “${query}”.` : "No retailer in this view."}</p>
        ) : (
          <div className="mt-3 overflow-x-auto rounded-xl border border-hairline bg-surface">
            <table className="w-full text-sm">
              <caption className="sr-only">{rows.length} retailer{rows.length === 1 ? "" : "s"}, most overdue first</caption>
              <thead className="border-b border-hairline text-left text-xs text-vault-muted">
                <tr>
                  <th scope="col" className="px-3 py-2 font-medium">Retailer</th>
                  <th scope="col" className="px-2 py-2 text-right font-medium sm:px-3">Owed</th>
                  <th scope="col" className="hidden px-3 py-2 text-right font-medium sm:table-cell">Overdue</th>
                  <th scope="col" className="px-3 py-2 font-medium">Status</th>
                  <th scope="col" className="hidden px-3 py-2 font-medium md:table-cell">Next date</th>
                  <th scope="col" className="hidden px-3 py-2 font-medium lg:table-cell">Last contact</th>
                </tr>
              </thead>
              <tbody>
                {pageRows.map((s) => {
                  const p = pos(s.id);
                  const st = statusOf(p);
                  const last = contact.get(s.id);
                  const c = cs(s.id);
                  const nd = nextBy.get(s.id);
                  return (
                    <tr key={s.id} className="border-b border-hairline last:border-b-0 hover:bg-vault-navy3/60 [&>td]:align-middle">
                      <td className="px-3 py-2.5">
                        <a href={`/dashboard/shops/${s.id}`} className="font-semibold text-vault-ink hover:text-vault-goldsoft">
                          {s.name}{(sameName.get(s.name) ?? 0) > 1 && s.phone ? ` (${s.phone})` : ""}
                        </a>
                        <span className="mt-0.5 flex flex-wrap items-center gap-1 text-xs text-vault-muted">
                          {c?.optedOut ? <Chip tone="stop">Do not contact</Chip> : null}
                          {c?.phoneState === "invalid" ? <Chip tone="warn">Invalid phone</Chip> : c?.phoneState === "missing" ? <Chip>No phone</Chip> : !c?.optedOut ? <span className="font-mono">{s.phone}</span> : null}
                        </span>
                      </td>
                      <td className="whitespace-nowrap px-2 py-2.5 text-right font-mono tabular-nums sm:px-3">{formatTaka(p.owed)}</td>
                      <td className="hidden whitespace-nowrap px-3 py-2.5 text-right font-mono tabular-nums sm:table-cell">{p.overdue ? formatTaka(p.overdue) : <span className="text-vault-muted">—</span>}</td>
                      <td className="px-3 py-2.5"><Chip tone={STATUS_TONE[st.tone]}>{st.text}</Chip></td>
                      <td className="hidden whitespace-nowrap px-3 py-2.5 text-xs md:table-cell">{nd?.promise ? <>Commitment {formatDateBD(nd.promise)}</> : nd?.due && p.owed > 0 ? <>Due {formatDateBD(nd.due)}</> : <span className="text-vault-muted">—</span>}</td>
                      <td className="hidden px-3 py-2.5 text-xs text-vault-muted lg:table-cell">{last ? <>{outcomeLabel(last.result)} · {formatDateBD(last.day)}</> : "None"}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
        {pageCount > 1 && (
          <nav aria-label="Pages" className="mt-4 flex items-center justify-between gap-2 text-sm">
            {page > 1 ? <a className={ghostBtn} href={href({ page: String(page - 1) })}>← Previous</a> : <span />}
            <span className="text-vault-muted">Page {page} of {pageCount}</span>
            {page < pageCount ? <a className={ghostBtn} href={href({ page: String(page + 1) })}>Next →</a> : <span />}
          </nav>
        )}
      </div>
    </>
  );
}
