import { listShops, getPool } from "@/lib/db";
import { moneyByShop, EMPTY_POSITION, type MoneyPosition } from "@/lib/money";
import { outcomeLabel } from "@/lib/follow-up";
import { dhakaTodayISO, formatDateBD } from "@/lib/dates";
import { isUsableBDPhone } from "@/lib/phones";
import { formatTaka } from "@/lib/format";
import { inputCls, ghostBtn } from "@/lib/ui";
import { TopBar } from "../ui";
import { dashboardDistributorId } from "../tenant";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

// v0.25.0 — Retailers: every retailer and where their account stands, one
// row each, using the same money definitions as Today and the profile
// (lib/money.ts). Replaces the Ledger (/dashboard/ledger redirects here).
// The row opens the retailer profile, where everything else lives.
const PAGE_SIZE = 50;
type Show = "owing" | "overdue" | "hold" | "all";
const SHOW: [Show, string][] = [["owing", "Owing money"], ["overdue", "Overdue"], ["hold", "Disputed or on hold"], ["all", "All retailers"]];

function statusOf(p: MoneyPosition): { text: string; tone: "red" | "amber" | "green" | "grey" } {
  if (p.disputed > 0) return { text: "Disputed", tone: "red" };
  if (p.on_hold > 0) return { text: "On hold", tone: "amber" };
  if (p.reported > 0) return { text: "Cash to verify", tone: "amber" };
  if (p.committed > 0) return { text: "Committed", tone: "green" };
  if (p.proposals > 0) return { text: "Proposal sent", tone: "grey" };
  if (p.overdue > 0) return { text: "Overdue", tone: "amber" };
  if (p.collectible > 0) return { text: "Not yet due", tone: "grey" };
  return { text: "Nothing owed", tone: "grey" };
}
const TONE = { red: "text-[#a1261b]", amber: "text-[#7a5500]", green: "text-accent", grey: "text-vault-muted" };

export default async function RetailersPage({ searchParams }: { searchParams?: Promise<{ q?: string; page?: string; show?: string }> }) {
  const distributorId = await dashboardDistributorId();
  const params = (await searchParams) ?? {};
  const query = String(params.q ?? "").trim().slice(0, 80);
  const show: Show = SHOW.some(([k]) => k === params.show) ? (params.show as Show) : "owing";
  const todayISO = dhakaTodayISO();
  const [shops, money, invoiceHits, lastContacts] = await Promise.all([
    listShops(distributorId),
    moneyByShop(distributorId, todayISO),
    query ? getPool().query("SELECT DISTINCT shop_id FROM invoices WHERE distributor_id=$1 AND number ILIKE '%' || $2 || '%'", [distributorId, query]) : null,
    getPool().query(`SELECT DISTINCT ON (i.shop_id) i.shop_id, r.result, (r.created_at AT TIME ZONE 'Asia/Dhaka')::date::text AS day
       FROM follow_up_reviews r JOIN invoices i ON i.id = r.invoice_id
      WHERE r.distributor_id = $1 ORDER BY i.shop_id, r.id DESC`, [distributorId]),
  ]);
  const hitShops = new Set((invoiceHits?.rows ?? []).map((r) => Number(r.shop_id)));
  const contact = new Map(lastContacts.rows.map((r) => [Number(r.shop_id), { result: String(r.result), day: String(r.day) }]));
  const needle = query.toLowerCase();
  const pos = (id: number) => money.get(id) ?? EMPTY_POSITION;
  const rows = shops
    .filter((s) => !needle || s.name.toLowerCase().includes(needle) || String(s.phone ?? "").includes(needle) || hitShops.has(s.id))
    .filter((s) => {
      const p = pos(s.id);
      if (query || show === "all") return true;
      if (show === "overdue") return p.overdue > 0;
      if (show === "hold") return p.disputed > 0 || p.on_hold > 0;
      return p.owed > 0;
    })
    .sort((a, b) => pos(b.id).overdue - pos(a.id).overdue || pos(b.id).owed - pos(a.id).owed || a.name.localeCompare(b.name));
  const pageCount = Math.max(1, Math.ceil(rows.length / PAGE_SIZE));
  const page = Math.min(pageCount, Math.max(1, Number.parseInt(String(params.page ?? "1"), 10) || 1));
  const pageRows = rows.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);
  const href = (o: Record<string, string>) => "/dashboard/retailers?" + new URLSearchParams({ ...(query ? { q: query } : {}), show, ...o });
  const sameName = new Map<string, number>();
  for (const s of shops) sameName.set(s.name, (sameName.get(s.name) ?? 0) + 1);

  return (
    <>
      <TopBar section="retailers" />
      <div className="px-5 pb-24 pt-5 min-[901px]:px-7">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <form method="get" action="/dashboard/retailers" role="search" className="flex min-w-0 flex-1 flex-wrap items-end gap-2">
            <label className="grid min-w-[14rem] flex-1 gap-1 text-sm">
              Find a retailer
              <input name="q" defaultValue={query} className={inputCls} placeholder="Shop name, phone or invoice number" />
            </label>
            <input type="hidden" className="hidden" name="show" value={show} />
            <button type="submit" className={ghostBtn + " min-h-11"}>Search</button>
            {query && <a href={"/dashboard/retailers?show=" + show} className={ghostBtn + " inline-flex min-h-11 items-center"}>Clear</a>}
          </form>
          <a href="/dashboard/add-records" className="inline-flex min-h-11 items-center rounded-md bg-vault-gold px-4 text-sm font-semibold text-white hover:bg-vault-goldsoft">Add retailer</a>
        </div>
        <nav aria-label="Show" className="mt-4 flex flex-wrap items-center gap-1 text-sm">
          {SHOW.map(([k, label]) => (
            <a key={k} href={"/dashboard/retailers?" + new URLSearchParams({ show: k, page: "1" })} aria-current={!query && show === k ? "true" : undefined}
              className={`inline-flex min-h-11 items-center rounded-md px-3 ${!query && show === k ? "bg-vault-ink text-white" : "text-vault-muted hover:bg-vault-navy3"}`}>{label}</a>
          ))}
          {query && <span className="ml-2 text-xs text-vault-muted">Searching all retailers — the filter above is paused while you search. <a className="font-semibold text-vault-gold" href={"/dashboard/retailers?show=" + show}>Clear search</a> to use it again.</span>}
        </nav>
        <p className="mt-3 text-sm text-vault-muted" aria-live="polite">
          {rows.length === 0
            ? query ? `No retailer matches “${query}”.` : shops.length === 0 ? "No retailers yet." : "No retailer in this view."
            : `${rows.length} retailer${rows.length === 1 ? "" : "s"}${rows.length > PAGE_SIZE ? ` · showing ${(page - 1) * PAGE_SIZE + 1}–${Math.min(page * PAGE_SIZE, rows.length)}` : ""} · most overdue first`}
        </p>
        {shops.length === 0 ? (
          <div className="mt-4 rounded-md border border-hairline bg-vault-panel px-5 py-8 text-center">
            <p className="font-semibold">Add your first retailer</p>
            <p className="mx-auto mt-1 max-w-md text-sm text-vault-muted">Type a retailer and their unpaid invoices, or import a CSV/Excel file or khata photo. You check every row before it counts.</p>
            <a href="/dashboard/add-records" className="mt-4 inline-flex min-h-11 items-center rounded-md bg-vault-gold px-4 text-sm font-semibold text-white">Add or import</a>
          </div>
        ) : rows.length > 0 && (
          <div className="mt-3 overflow-x-auto rounded-md border border-hairline bg-vault-panel">
            <table className="w-full text-sm">
              <thead className="border-b border-hairline text-left text-xs text-vault-muted">
                <tr>
                  <th scope="col" className="px-3 py-2 font-medium">Retailer</th>
                  <th scope="col" className="px-2 py-2 text-right font-medium sm:px-3">Owed</th>
                  <th scope="col" className="px-2 py-2 text-right font-medium sm:px-3">Overdue</th>
                  <th scope="col" className="px-3 py-2 font-medium">Status</th>
                  <th scope="col" className="hidden px-3 py-2 font-medium sm:table-cell">Last contact</th>
                </tr>
              </thead>
              <tbody>
                {pageRows.map((s) => {
                  const p = pos(s.id);
                  const st = statusOf(p);
                  const last = contact.get(s.id);
                  return (
                    <tr key={s.id} className="border-b border-hairline last:border-b-0 hover:bg-vault-navy3/60">
                      <td className="px-3 py-2.5">
                        <a href={`/dashboard/shops/${s.id}`} className="font-semibold text-vault-ink hover:text-vault-goldsoft">
                          {s.name}{(sameName.get(s.name) ?? 0) > 1 && s.phone ? ` (${s.phone})` : ""}
                        </a>
                        <span className="block text-xs text-vault-muted">{isUsableBDPhone(s.phone) ? s.phone : "No usable phone"} · {p.open_invoices} unpaid invoice{p.open_invoices === 1 ? "" : "s"}</span>
                      </td>
                      <td className="whitespace-nowrap px-2 py-2.5 text-right font-mono tabular-nums sm:px-3">{formatTaka(p.owed)}</td>
                      <td className="whitespace-nowrap px-2 py-2.5 text-right font-mono tabular-nums sm:px-3">{p.overdue ? formatTaka(p.overdue) : <span className="text-vault-muted">—</span>}</td>
                      <td className={`px-3 py-2.5 font-medium ${TONE[st.tone]}`}>{st.text}</td>
                      <td className="hidden px-3 py-2.5 text-xs text-vault-muted sm:table-cell">{last ? <>{outcomeLabel(last.result)}<br />{formatDateBD(last.day)}</> : "None recorded"}</td>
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
