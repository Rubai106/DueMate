"use client";
import { useMemo, useState, useTransition } from "react";
import { csrfHeaders } from "@/lib/csrf-client";
import { useRouter } from "next/navigation";
import { ghostBtn, goldBtn, inputCls } from "@/lib/ui";
import { Card, Disclosure, Empty, SectionLabel, WithRail, tableCls, tdCls, thCls } from "./dashboard/kit";
import { formatDateBD } from "@/lib/dates";
import { formatTaka, parseTakaInput } from "@/lib/format";

// v0.22.0 — manage routes, assign SRs and shops, set credit limits, and
// review field visits. The server re-checks every permission.
interface RouteV { id: number; name: string; srUserId: number | null; srUsername: string | null; shopCount: number }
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

export default function RoutesPanel({ isOwner, canReview, routes, srs, shops, visits }: {
  isOwner: boolean; canReview: boolean; routes: RouteV[]; srs: { id: number; username: string }[]; shops: ShopV[]; visits: VisitV[];
}) {
  const [msg, setMsg] = useState<{ kind: "ok" | "err"; text: string } | null>(null);
  const [newName, setNewName] = useState(""); const [newSr, setNewSr] = useState("");
  const [target, setTarget] = useState<string>(routes[0] ? String(routes[0].id) : "");
  const [filter, setFilter] = useState(""); const [onlyUnrouted, setOnlyUnrouted] = useState(true);
  const [sel, setSel] = useState<Set<number>>(new Set());
  const [limits, setLimits] = useState<Record<number, string>>({});
  const [reviewNotes, setReviewNotes] = useState<Record<number, string>>({});
  const routeName = (id: number | null) => routes.find((r) => r.id === id)?.name ?? "No route";
  const visible = useMemo(() => shops.filter((s) => (!onlyUnrouted || s.routeId === null) && s.name.toLowerCase().includes(filter.toLowerCase())).slice(0, 300), [shops, filter, onlyUnrouted]);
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
  const result = msg && <p role={msg.kind === "err" ? "alert" : "status"} className={`rounded-lg border px-3 py-2 text-sm ${msg.kind === "err" ? "border-[#f0c1ba] bg-[#fdf1ef] text-[#7c1f15]" : "border-[#bcdcc4] bg-[#eef7f0] text-[#1d5b2c]"}`}>{msg.text}</p>;
  const waiting = visits.filter((v) => !v.reviewedBy), reviewed = visits.filter((v) => v.reviewedBy);

  const visit = (v: VisitV) => (
    <li key={v.id} className="grid gap-x-6 gap-y-2 py-3 text-sm md:grid-cols-[minmax(0,1fr)_minmax(0,20rem)]">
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
    <Card id="visits" title="Field visits">
      <p className="max-w-3xl text-sm text-vault-muted">A proposed date is what the SR heard, not the retailer&apos;s own confirmation. Reported cash stays pending until you confirm it in Money · Payments.</p>
      {visits.length === 0 ? <Empty>No visits recorded yet.</Empty> : <>
        <div className="mt-3"><SectionLabel count={waiting.length}>To review</SectionLabel></div>
        {waiting.length === 0 ? <Empty>All visits are reviewed.</Empty> : <ul className="divide-y divide-hairline">{waiting.map(visit)}</ul>}
        {reviewed.length > 0 && <Disclosure summary={`Reviewed visits (${reviewed.length})`} className="mt-2"><ul className="divide-y divide-hairline text-vault-ink">{reviewed.map(visit)}</ul></Disclosure>}
      </>}
    </Card>
  );
  if (!isOwner) return <div className="mt-5 grid gap-5">{result}{visitsCard}</div>;

  return (
    <div className="mt-5 grid gap-5">
      {result && <div className="sticky top-2 z-10">{result}</div>}
      <WithRail rail={
        <Card id="manage-routes" title="Routes">
          {routes.length > 0 && (
            <ul className="-mt-3 divide-y divide-hairline">
              {routes.map((r) => (
                <li key={r.id} className="grid gap-1.5 py-3 text-sm">
                  <span><strong className="font-semibold">{r.name}</strong> <span className="text-vault-muted">· {r.shopCount} shop{r.shopCount === 1 ? "" : "s"}</span></span>
                  <label className="flex items-center gap-2 text-xs text-vault-muted">SR
                    <select key={`${r.srUserId}-${round}`} aria-label={`SR for ${r.name}`} disabled={busy} className={inputCls} defaultValue={r.srUserId ?? ""} onChange={(e) => void act(`/api/routes/${r.id}`, { srUserId: e.target.value || null }, `SR for ${r.name} updated`, undefined, "PATCH")}>
                      <option value="">No SR</option>{srs.map((u) => <option key={u.id} value={u.id}>{u.username}</option>)}
                    </select>
                  </label>
                </li>
              ))}
            </ul>
          )}
          <form className={`grid gap-3 ${routes.length > 0 ? "border-t border-hairline pt-3" : ""}`} onSubmit={(e) => { e.preventDefault(); void act("/api/routes", { name: newName, srUserId: newSr || null }, "Route created", () => { setNewName(""); setNewSr(""); }); }}>
            <SectionLabel>Add a route</SectionLabel>
            <label className="text-sm font-medium">New route name<input className={inputCls + " mt-1"} value={newName} onChange={(e) => setNewName(e.target.value)} required maxLength={80} /></label>
            <label className="text-sm font-medium">SR
              <select className={inputCls + " mt-1"} value={newSr} onChange={(e) => setNewSr(e.target.value)}>
                <option value="">No SR yet</option>{srs.map((u) => <option key={u.id} value={u.id}>{u.username}</option>)}
              </select>
            </label>
            <button className={ghostBtn + " min-h-11 justify-self-start"} disabled={busy} type="submit">Create route</button>
          </form>
        </Card>
      }>
        {visitsCard}
      </WithRail>
      <Card id="assign-shops" title="Shops on routes and credit limits">
        <div className="flex flex-wrap items-end gap-x-4 gap-y-3">
          <label className="w-full text-sm font-medium sm:w-60">Find shop<input className={inputCls + " mt-1"} value={filter} onChange={(e) => setFilter(e.target.value)} /></label>
          <label className="flex min-h-11 items-center gap-2 text-sm"><input className="accent-vault-gold" type="checkbox" checked={onlyUnrouted} onChange={(e) => setOnlyUnrouted(e.target.checked)} /> Only shops on no route</label>
          <div className="flex w-full items-end gap-2 sm:ml-auto sm:w-auto">
            <label className="min-w-0 flex-1 text-sm font-medium sm:w-44 sm:flex-none">Move selected to
              <select className={inputCls + " mt-1"} value={target} onChange={(e) => setTarget(e.target.value)}>
                {routes.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}<option value="none">No route</option>
              </select>
            </label>
            <button className={goldBtn + " min-h-11 shrink-0"} disabled={busy || sel.size === 0 || target === ""} onClick={() => void act("/api/routes/assign", { routeId: target === "none" ? null : Number(target), shopIds: [...sel] }, `${sel.size} shop${sel.size === 1 ? "" : "s"} moved`, () => setSel(new Set()))}>Move {sel.size} shop{sel.size === 1 ? "" : "s"}</button>
          </div>
        </div>
        <div className="-mx-4 mt-3 max-h-[440px] overflow-y-auto border-y border-hairline">
          <table className={tableCls}>
            <thead className="sticky top-0 z-[1]"><tr><th scope="col" className={`${thCls} w-12 pl-4`}><span className="sr-only">Select</span></th><th scope="col" className={thCls}>Shop</th><th scope="col" className={`${thCls} hidden sm:table-cell`}>Route</th><th scope="col" className={`${thCls} w-[13rem] pr-4 lg:w-[18rem]`}>Credit limit (৳)</th></tr></thead>
            <tbody>
              {visible.map((s) => {
                // The saved limit is the field's value, so Save on an untouched
                // row can no longer clear it.
                const saved = s.creditLimit === null ? "" : String(s.creditLimit), typedLimit = limits[s.id] ?? saved;
                return (
                  <tr key={s.id} className={sel.has(s.id) ? "bg-accent-soft/40" : ""}>
                    <td className={`${tdCls} pl-4 !align-middle`}><label className="-m-2 grid h-11 w-9 cursor-pointer place-items-center"><input className="h-4 w-4 accent-vault-gold" type="checkbox" aria-label={`Select ${s.name}`} checked={sel.has(s.id)} onChange={(e) => { const n = new Set(sel); if (e.target.checked) n.add(s.id); else n.delete(s.id); setSel(n); }} /></label></td>
                    <td className={`${tdCls} !align-middle`}>{s.name}<span className="block text-xs text-vault-muted sm:hidden">{routeName(s.routeId)}</span></td>
                    <td className={`${tdCls} hidden !align-middle text-vault-muted sm:table-cell`}>{routeName(s.routeId)}</td>
                    <td className={`${tdCls} py-1.5 pr-4 !align-middle`}>
                      <form className="flex gap-1.5" onSubmit={(e) => { e.preventDefault(); const v = typedLimit.trim(); const parsed = parseTakaInput(v); if (v !== "" && (!Number.isInteger(parsed) || parsed < 0 || parsed > 1e11)) { setMsg({ kind: "err", text: `Credit limit for ${s.name}: enter the limit as a whole number of taka (0 or more), or clear it to set no limit. Nothing was saved.` }); return; } void act(`/api/shops/${s.id}/credit-limit`, { limit: v === "" ? null : parsed }, `Credit limit for ${s.name} saved`); }}>
                        <input aria-label={`Credit limit for ${s.name}`} className={inputCls + " text-right tabular-nums"} inputMode="numeric" min="0" placeholder="No limit" value={typedLimit} onChange={(e) => { setLimits({ ...limits, [s.id]: e.target.value }); setMsg(null); }} />
                        <button className={ghostBtn + " min-h-11 shrink-0 px-3"} disabled={busy || typedLimit.trim() === saved} type="submit" aria-label={`Save credit limit for ${s.name}`}>Save</button>
                      </form>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          {visible.length === 0 && <p className="px-4 py-3 text-sm text-vault-muted">{onlyUnrouted ? "No shop without a route matches." : "No shop matches."}</p>}
          {visible.length === 300 && <p className="px-4 py-2 text-xs text-vault-muted">Showing the first 300 matches — narrow the search.</p>}
        </div>
        <p className="mt-3 text-xs text-vault-muted">An SR sees only the shops on their routes. A credit limit never blocks an invoice; shops over it are flagged in the ageing view.</p>
      </Card>
    </div>
  );
}
