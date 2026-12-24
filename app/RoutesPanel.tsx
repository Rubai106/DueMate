"use client";
import { useMemo, useState, useTransition, type ReactNode } from "react";
import { csrfHeaders } from "@/lib/csrf-client";
import { useRouter } from "next/navigation";
import { ghostBtn, goldBtn, inputCls } from "@/lib/ui";
import { Avatar, Chip, Disclosure, Empty, Section, SectionLabel, secondaryBtn } from "./dashboard/kit";
import SideSheet, { OpenSheet } from "./dashboard/SideSheet";
import { formatDateBD } from "@/lib/dates";
import { formatTaka, parseTakaInput } from "@/lib/format";

// v0.22.0 — manage routes, assign SRs and shops, set credit limits, and
// review field visits. The server re-checks every permission.
interface RouteV { id: number; name: string; srUserId: number | null; srUsername: string | null; shopCount: number }
/** One route's figures (lib/db.ts routeSummaries); id null is "No route". */
export interface RouteFigures { id: number | null; name: string; sr: string | null; shops: number; lateBills: number; late: number; problems: number; agreed: number; verified30: number; visitsToday: number; toReview: number }
interface ShopV { id: number; name: string; routeId: number | null; creditLimit: number | null }
interface VisitV { id: number; shopName: string; invoiceNumber: string | null; recordedBy: string; outcome: string; proposedAmount: number | null; proposedDate: string | null; note: string; createdAt: string; reviewedBy: string | null; reviewNote: string }

export const OUTCOME_LABEL: Record<string, string> = {
  proposed_date: "Retailer proposed a payment date", payment_reported: "Cash reported (waiting for owner check)", refused: "Refused to pay",
  disputed: "Disputed the bill", return_claimed: "Says goods were returned", not_available: "Shop closed / owner not there",
  asked_for_owner: "Wants to talk to the owner", wrong_shop: "Says it is not their invoice",
  discussed: "Talked, no amount or date", other: "Other",
};

const when = (iso: string) => new Date(iso).toLocaleString("en-GB", { timeZone: "Asia/Dhaka", day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });

async function send(url: string, body: unknown, method = "POST") {
  const r = await fetch(url, { method, headers: { ...csrfHeaders(), "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const j = await r.json().catch(() => ({}));
  return { ok: r.ok, body: j as Record<string, unknown> & { error?: string } };
}

export default function RoutesPanel({ isOwner, canReview, board, routes, srs, shops, visits }: {
  isOwner: boolean; canReview: boolean; board: RouteFigures[]; routes: RouteV[]; srs: { id: number; username: string }[]; shops: ShopV[]; visits: VisitV[];
}) {
  const [msg, setMsg] = useState<{ kind: "ok" | "err"; text: string } | null>(null);
  const [newName, setNewName] = useState(""); const [newSr, setNewSr] = useState("");
  const [target, setTarget] = useState<string>(routes[0] ? String(routes[0].id) : "");
  const [filter, setFilter] = useState(""); const [limitFilter, setLimitFilter] = useState("");
  // The column being looked at: the shops without a route first, if there are any.
  const [picked, setPicked] = useState<number | null>(() => (board.some((b) => b.id === null) ? null : board[0]?.id ?? null));
  const chosen = board.find((b) => b.id === picked) ?? board[0];
  const [sel, setSel] = useState<Set<number>>(new Set());
  const [limits, setLimits] = useState<Record<number, string>>({});
  const [reviewNotes, setReviewNotes] = useState<Record<number, string>>({});
  const match = (s: ShopV, q: string) => s.name.toLowerCase().includes(q.trim().toLowerCase());
  const here = useMemo(() => shops.filter((s) => s.routeId === (chosen?.id ?? null)), [shops, chosen]);
  // Typing looks through every shop, so one can be found without knowing its route.
  const visible = (filter.trim() ? shops : here).filter((s) => match(s, filter)).slice(0, 300);
  const routeName = (id: number | null) => routes.find((r) => r.id === id)?.name ?? "No route";
  // v0.28.0: refresh in place instead of reloading, so the result line, the
  // search and the scroll position stay. `round` re-mounts the SR selects, so
  // a refused change shows the saved SR again.
  const router = useRouter();
  const [refreshing, startRefresh] = useTransition();
  const [saving, setSaving] = useState(false);
  const [round, setRound] = useState(0);
  const busy = saving || refreshing;
  const act = async (url: string, body: unknown, okText: string, after?: () => void, method = "POST") => {
    if (busy) return;
    setSaving(true); setMsg(null);
    try { done(await send(url, body, method), okText, after); }
    catch { setMsg({ kind: "err", text: "Could not reach DueMate. Check the connection, then look at the record before trying again." }); setRound((n) => n + 1); }
    finally { setSaving(false); }
  };
  const done = (r: { ok: boolean; body: { error?: string } }, okText: string, after?: () => void) => {
    setRound((n) => n + 1);
    if (!r.ok) { setMsg({ kind: "err", text: r.body.error ?? "Not saved" }); return; }
    setMsg({ kind: "ok", text: okText }); after?.(); startRefresh(() => router.refresh());
  };
  const result = msg && !(msg.kind === "ok" && refreshing) && <p role={msg.kind === "err" ? "alert" : "status"} className={`rounded-lg border px-3 py-2 text-sm ${msg.kind === "err" ? "border-[#f0c1ba] bg-[#fdf1ef] text-[#7c1f15]" : "border-[#bcdcc4] bg-[#eef7f0] text-[#1d5b2c]"}`}>{msg.text}</p>;
  const waiting = visits.filter((v) => !v.reviewedBy), reviewed = visits.filter((v) => v.reviewedBy);

  const visit = (v: VisitV) => (
    <li key={v.id} className="grid gap-x-6 gap-y-2 py-3 text-[0.95rem] md:grid-cols-[2.5rem_minmax(0,1fr)_minmax(0,20rem)]">
      <span className="max-md:hidden"><Avatar name={v.shopName} /></span>
      <div className="min-w-0">
        <p><strong className="font-semibold">{v.shopName}</strong>{v.invoiceNumber ? <span className="text-vault-muted"> · {v.invoiceNumber}</span> : ""}<span className="text-xs text-vault-muted"> · {v.recordedBy}, {when(v.createdAt)}</span></p>
        <p>{OUTCOME_LABEL[v.outcome] ?? v.outcome}{(v.proposedAmount || v.proposedDate) && <>: <b className="font-semibold">{v.proposedAmount ? formatTaka(v.proposedAmount) : ""}{v.proposedDate ? ` on ${formatDateBD(v.proposedDate)}` : ""}</b> <span className="text-xs text-vault-muted">(staff-entered)</span></>}</p>
        {v.note && <p className="text-vault-muted [overflow-wrap:anywhere]">{v.note}</p>}
        {v.reviewedBy && <p className="mt-0.5 text-xs text-[#1d5b2c]">Reviewed by {v.reviewedBy}{v.reviewNote ? ` — ${v.reviewNote}` : ""}</p>}
      </div>
      {!v.reviewedBy && canReview && (
        <form className="flex items-start gap-2" onSubmit={(e) => { e.preventDefault(); void act(`/api/visits/${v.id}/review`, { note: reviewNotes[v.id] ?? "" }, `Visit to ${v.shopName} marked reviewed`); }}>
          <input aria-label={`Review note for ${v.shopName}`} className={inputCls} placeholder="What you did (optional)" value={reviewNotes[v.id] ?? ""} onChange={(e) => setReviewNotes({ ...reviewNotes, [v.id]: e.target.value })} />
          <button className={ghostBtn + " min-h-11 shrink-0"} disabled={busy} type="submit">Mark reviewed</button>
        </form>
      )}
    </li>
  );
  const visitsCard = (
    <Section id="visits" title="Field visits" count={visits.length} tone={waiting.length ? "warn" : "muted"}>
      {visits.length === 0 ? <p className="py-4 text-[0.95rem] text-vault-muted">No visits yet. When an SR notes a visit in the field app, it appears here for you to check.</p> : <>
        <div className="mt-3"><SectionLabel count={waiting.length}>To review</SectionLabel></div>
        {waiting.length === 0 ? <Empty>All visits are reviewed.</Empty> : <ul className="divide-y divide-hairline">{waiting.map(visit)}</ul>}
        {reviewed.length > 0 && <Disclosure summary={`Reviewed visits (${reviewed.length})`} className="mt-2"><ul className="divide-y divide-hairline text-vault-ink">{reviewed.map(visit)}</ul></Disclosure>}
        <p className="mt-2 text-sm text-vault-muted">A proposed date is what the SR heard, not the retailer&apos;s own confirmation. Reported cash stays pending until you confirm it in Money · Payments.</p>
      </>}
    </Section>
  );
  const n = (k: number, w: string) => `${k} ${w}${k === 1 ? "" : "s"}`;
  // Ordered by name, never by result: this is a map of who goes where, not a ranking.
  const columns = (
    <div role="group" aria-label="Routes" className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
      {board.map((b) => (
        <button key={b.id ?? "none"} type="button" aria-pressed={b === chosen} onClick={() => { setPicked(b.id); setSel(new Set()); setFilter(""); }}
          className={`rounded-2xl border px-5 py-4 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-vault-gold focus-visible:ring-offset-2 ${b === chosen ? "border-vault-gold bg-[#eef8f2] ring-1 ring-vault-gold" : b.id === null ? "border-dashed border-[#b7c3bd] hover:border-vault-gold" : "border-hairline bg-surface hover:border-vault-gold"}`}>
          <span className="block text-[1.05rem] font-bold [overflow-wrap:anywhere]">{b.name}</span>
          <span className="block text-[0.92rem] text-vault-muted">{b.id === null ? "Nobody is set to visit these" : b.sr ? `SR ${b.sr}` : "No SR yet"}</span>
          <span className="mt-3 flex items-baseline justify-between gap-3"><span className="font-semibold tabular-nums">{n(b.shops, "shop")}</span>
            <span className={`text-right tabular-nums ${b.late > 0 ? "font-semibold text-[#8a5200]" : "text-vault-muted"}`}>{b.late > 0 ? `${formatTaka(b.late)} late` : "Nothing late"}</span></span>
        </button>
      ))}
      {isOwner && routes.length > 0 && <OpenSheet event="duemate:add-route" className="min-h-[5rem] rounded-2xl border border-dashed border-[#b7c3bd] px-5 text-left font-semibold text-vault-gold hover:border-vault-gold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-vault-gold">+ Add a route</OpenSheet>}
    </div>
  );
  const figures = chosen && (
    <dl className="grid grid-cols-2 gap-x-6 gap-y-4 sm:grid-cols-3 lg:grid-cols-6">
      {([["Late bills", chosen.lateBills], ["With a problem", chosen.problems], ["Agreed dates", chosen.agreed], ["Confirmed, 30 days", formatTaka(chosen.verified30)], ["Visits today", chosen.visitsToday], ["Visits to review", chosen.toReview]] as [string, ReactNode][]).map(([k, v]) => (
        <div key={k}><dd className="text-[1.2rem] font-bold tabular-nums">{v}</dd><dt className="text-sm text-vault-muted">{k}</dt></div>))}
    </dl>
  );
  const lateLink = chosen && chosen.lateBills > 0 && canReview && <a href={`/dashboard/ageing?route=${chosen.id ?? "none"}`} className="inline-flex min-h-11 items-center font-semibold text-vault-gold hover:text-vault-goldsoft">See the late bills →</a>;

  if (!isOwner) return (
    <div className="mt-6 grid gap-10">{result}
      <div className="grid gap-6">{columns}{chosen && <div className="rounded-2xl bg-[#f3f7f5] p-5"><h2 className="mb-4 text-[1.1rem] font-bold">{chosen.name}</h2>{figures}{lateLink}</div>}</div>{visitsCard}</div>
  );

  const routeForm = (
    <form className="grid gap-4" onSubmit={(e) => { e.preventDefault(); void act("/api/routes", { name: newName, srUserId: newSr || null }, "Route created", () => { setNewName(""); setNewSr(""); (document.getElementById("add-route") as HTMLDialogElement | null)?.close(); }); }}>
      <label className="text-sm font-medium">New route name<input className={inputCls + " mt-1"} placeholder="For example: Bazar road" value={newName} onChange={(e) => setNewName(e.target.value)} required maxLength={80} /></label>
      <label className="text-sm font-medium">SR
        <select className={inputCls + " mt-1"} value={newSr} onChange={(e) => setNewSr(e.target.value)}>
          <option value="">No SR yet</option>{srs.map((u) => <option key={u.id} value={u.id}>{u.username}</option>)}
        </select>
      </label>
      {msg?.kind === "err" && result}
      <button className={goldBtn + " min-h-11 justify-self-start"} disabled={busy || !newName.trim()} type="submit">Create route</button>
    </form>
  );
  // Nothing to move shops to yet, so the page is the three steps instead.
  const start = (
    <section id="start-routes" aria-labelledby="start-routes-h" className="rounded-2xl border border-hairline p-5 sm:p-7">
      <h2 id="start-routes-h" className="text-[1.25rem] font-bold">Set up your first route</h2>
      <p className="mt-1 text-[0.95rem] text-vault-muted">A route is the shops one SR visits. The SR then sees only those shops, on a phone.</p>
      <ol className="mt-6 grid gap-x-10 gap-y-7 lg:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)_minmax(0,1fr)]">
        {([["Name the route", <div key="b" className="mt-3">{routeForm}</div>],
          ["Give it to an SR", srs.length ? <p key="b" className="mt-1 text-[0.95rem] text-vault-muted">{n(srs.length, "SR account")} ready. Choose one now or later.</p>
            : <div key="b"><p className="mt-1 text-[0.95rem] text-vault-muted">No SR accounts yet. You can also do this later.</p><a href="/dashboard/team#invite" className={secondaryBtn + " mt-3"}>Invite an SR</a></div>],
          ["Choose its shops", <p key="b" className="mt-1 text-[0.95rem] text-vault-muted">{shops.length ? `${n(shops.length, "shop")} waiting for a route. Tick them here after step 1.` : "You have no shops yet."}</p>]] as [string, ReactNode][]).map(([title, body], k) => (
          <li key={title} className="flex gap-3.5"><span aria-hidden="true" className={`grid h-9 w-9 shrink-0 place-items-center rounded-full font-bold ${k === 0 ? "bg-accent text-white" : "border-2 border-hairline text-vault-muted"}`}>{k + 1}</span>
            <div className="min-w-0 flex-1 pt-1"><h3 className="text-[1.02rem] font-semibold">{title}</h3>{body}</div></li>))}
      </ol>
    </section>
  );
  const route = routes.find((r) => r.id === chosen?.id), targets = routes.filter((r) => filter.trim() || r.id !== chosen?.id);
  // The picked target may be the route on screen: fall to the first that is not.
  const to = target !== "none" && targets.some((r) => String(r.id) === target) ? target : target === "none" && (filter.trim() || chosen?.id !== null) ? "none" : targets[0] ? String(targets[0].id) : "none";
  const move = () => void act("/api/routes/assign", { routeId: to === "none" ? null : Number(to), shopIds: [...sel] }, `${sel.size} shop${sel.size === 1 ? "" : "s"} moved to ${to === "none" ? "No route" : routeName(Number(to))}`, () => { setSel(new Set()); setFilter(""); setPicked(to === "none" ? null : Number(to)); });

  return (
    <div className="mt-6 grid gap-10">
      {result && routes.length > 0 && <div className="sticky top-2 z-10 -mb-6">{result}</div>}
      {routes.length === 0 ? start : (
        <div className="grid gap-6">
          {columns}
          {chosen && (
            <section id="assign-shops" aria-labelledby="assign-shops-h" className="rounded-2xl border border-hairline">
              <div className="rounded-t-2xl bg-[#f3f7f5] p-5">
                <div className="mb-5 flex flex-wrap items-center justify-between gap-x-6 gap-y-3">
                  <h2 id="assign-shops-h" className="text-[1.2rem] font-bold [overflow-wrap:anywhere]">{chosen.name}</h2>
                  {route && <label className="flex items-center gap-2.5 text-[0.95rem] text-vault-muted">SR
                    <select key={`${route.id}-${route.srUserId}-${round}`} aria-label={`SR for ${route.name}`} disabled={busy} className={inputCls + " sm:w-52"} defaultValue={route.srUserId ?? ""} onChange={(e) => void act(`/api/routes/${route.id}`, { srUserId: e.target.value || null }, `SR for ${route.name} updated`, undefined, "PATCH")}>
                      <option value="">No SR</option>{srs.map((u) => <option key={u.id} value={u.id}>{u.username}</option>)}
                    </select></label>}
                </div>
                {figures}{lateLink}
              </div>
              <div className="flex flex-wrap items-center gap-x-4 gap-y-2 px-5 pt-4">
                <input type="search" aria-label="Find shop" placeholder="Find any shop" className={inputCls + " sm:!w-64"} value={filter} onChange={(e) => setFilter(e.target.value)} />
                {visible.length > 0 && <button type="button" className="min-h-11 text-[0.95rem] font-semibold text-vault-gold hover:text-vault-goldsoft" onClick={() => setSel(sel.size === visible.length ? new Set() : new Set(visible.map((s) => s.id)))}>{sel.size === visible.length ? "Clear all" : `Select all ${visible.length}`}</button>}
              </div>
              {visible.length === 0 ? <p className="px-5 py-6 text-[0.95rem] text-vault-muted">{filter.trim() ? "No shop matches." : route ? "No shops on this route yet. Choose “No route” above and tick the shops to move here." : "Every shop has a route."}</p>
                : <ul className="grid gap-x-8 px-5 pb-4 pt-2 sm:grid-cols-2 lg:grid-cols-3">{visible.map((s) => (
                  <li key={s.id}><label className={`-mx-2 flex min-h-12 cursor-pointer items-center gap-3 rounded-lg px-2 hover:bg-[#f3f7f5] ${sel.has(s.id) ? "bg-[#eef8f2] font-semibold" : ""}`}>
                    <input className="h-[1.1rem] w-[1.1rem] shrink-0 accent-vault-gold" type="checkbox" aria-label={`Select ${s.name}`} checked={sel.has(s.id)} onChange={(e) => { const next = new Set(sel); if (e.target.checked) next.add(s.id); else next.delete(s.id); setSel(next); }} />
                    <span className="min-w-0 [overflow-wrap:anywhere]">{s.name}{filter.trim() && <span className="block text-[0.82rem] font-normal text-vault-muted">{routeName(s.routeId)}</span>}</span></label></li>))}</ul>}
              {visible.length === 300 && <p className="px-5 pb-3 text-sm text-vault-muted">Showing the first 300. Search to find another.</p>}
              {sel.size > 0 && (
                <div className="sticky bottom-2 z-10 m-2 flex flex-wrap items-center gap-x-4 gap-y-2 rounded-xl bg-accent-deep px-4 py-3 text-white max-[900px]:bottom-24">
                  <label className="flex min-w-0 flex-1 items-center gap-3 text-[0.95rem] font-medium sm:flex-none">Move to
                    <select className={inputCls + " sm:w-56"} value={to} onChange={(e) => setTarget(e.target.value)}>
                      {targets.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}{(filter.trim() || chosen.id !== null) && <option value="none">No route</option>}
                    </select></label>
                  <button type="button" className={goldBtn + " min-h-11"} disabled={busy} onClick={move}>Move {sel.size} shop{sel.size === 1 ? "" : "s"}</button>
                </div>)}
            </section>
          )}
          <SideSheet id="add-route" title="Add a route" openOn="duemate:add-route">{routeForm}</SideSheet>
        </div>
      )}
      {visitsCard}
      {shops.length > 0 && <details id="credit-limits" className="group rounded-2xl border border-hairline">
        <summary className="flex min-h-14 cursor-pointer list-none items-center gap-3 px-5 font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-vault-gold [&::-webkit-details-marker]:hidden">Credit limits<span className="text-[0.92rem] font-normal text-vault-muted">{shops.filter((s) => s.creditLimit !== null).length} of {shops.length} shops have one</span><span aria-hidden="true" className="ml-auto text-vault-gold transition-transform group-open:rotate-90">›</span></summary>
        <div className="border-t border-hairline px-5 py-4">
          <p className="text-[0.95rem] text-vault-muted">The most you want one shop to owe. It never blocks a bill; a shop over it is flagged under Late bills.</p>
          <input type="search" aria-label="Find a shop to set its limit" placeholder="Find a shop" className={inputCls + " mt-3 sm:!w-64"} value={limitFilter} onChange={(e) => setLimitFilter(e.target.value)} />
          <ul className="mt-2 grid gap-x-10 lg:grid-cols-2">
            {shops.filter((s) => match(s, limitFilter)).slice(0, 40).map((s) => {
              // The saved limit is the field's value, so Save on an untouched
              // row can not clear it.
              const saved = s.creditLimit === null ? "" : String(s.creditLimit), typedLimit = limits[s.id] ?? saved;
              return (
                <li key={s.id} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 border-b border-hairline py-2"><span className="min-w-0 flex-1 basis-32 text-[0.95rem] [overflow-wrap:anywhere]">{s.name}</span>
                  <form className="flex gap-1.5" onSubmit={(e) => { e.preventDefault(); const v = typedLimit.trim(); const parsed = parseTakaInput(v); if (v !== "" && (!Number.isInteger(parsed) || parsed < 0 || parsed > 1e11)) { setMsg({ kind: "err", text: `Credit limit for ${s.name}: enter the limit as a whole number of taka (0 or more), or clear it to set no limit. Nothing was saved.` }); return; } void act(`/api/shops/${s.id}/credit-limit`, { limit: v === "" ? null : parsed }, `Credit limit for ${s.name} saved`); }}>
                    <input aria-label={`Credit limit for ${s.name}`} className={inputCls + " !w-32 text-right tabular-nums"} inputMode="numeric" min="0" placeholder="No limit" value={typedLimit} onChange={(e) => { setLimits({ ...limits, [s.id]: e.target.value }); setMsg(null); }} />
                    <button className={ghostBtn + " min-h-11 shrink-0 px-3"} disabled={busy || typedLimit.trim() === saved} type="submit" aria-label={`Save credit limit for ${s.name}`}>Save</button>
                  </form></li>);
            })}
          </ul>
          {shops.filter((s) => match(s, limitFilter)).length > 40 && <p className="mt-3 text-sm text-vault-muted">The first 40 shops are listed. Search to find another.</p>}
          {result && <div className="sticky bottom-2 mt-3">{result}</div>}
        </div>
      </details>}
    </div>
  );
}
