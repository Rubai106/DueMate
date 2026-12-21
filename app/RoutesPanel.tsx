"use client";
import { useMemo, useState } from "react";
import { csrfHeaders } from "@/lib/csrf-client";
import { cardCls, ghostBtn, goldBtn, inputCls } from "@/lib/ui";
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
  const done = (r: { ok: boolean; body: { error?: string } }, okText: string) => { if (!r.ok) setMsg({ kind: "err", text: r.body.error ?? "Not saved" }); else { setMsg({ kind: "ok", text: okText }); setTimeout(() => location.reload(), 400); } };

  return (
    <div className="mt-6 space-y-6">
      {msg && <p role={msg.kind === "err" ? "alert" : "status"} className={`rounded-lg border px-3 py-2 text-sm ${msg.kind === "err" ? "border-red-400/50 text-[#b3261e]" : "border-emerald-400/40 text-accent"}`}>{msg.text}</p>}
      {isOwner && (
        <section className={cardCls} aria-labelledby="manage-routes">
          <h2 id="manage-routes" className="font-vault text-[1.05rem] font-semibold">Routes</h2>
          <form className="mt-3 flex flex-wrap items-end gap-2" onSubmit={async (e) => { e.preventDefault(); done(await send("/api/routes", { name: newName, srUserId: newSr || null }), "Route created"); }}>
            <label className="text-sm">New route name<input className={inputCls + " mt-1"} value={newName} onChange={(e) => setNewName(e.target.value)} required maxLength={80} /></label>
            <label className="text-sm">SR
              <select className={inputCls + " mt-1"} value={newSr} onChange={(e) => setNewSr(e.target.value)}>
                <option value="">No SR yet</option>{srs.map((u) => <option key={u.id} value={u.id}>{u.username}</option>)}
              </select>
            </label>
            <button className={goldBtn} type="submit">Create route</button>
          </form>
          {routes.length > 0 && (
            <ul className="mt-4 divide-y divide-hairline">
              {routes.map((r) => (
                <li key={r.id} className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm">
                  <span><strong>{r.name}</strong> · {r.shopCount} shop{r.shopCount === 1 ? "" : "s"}</span>
                  <label className="text-xs">SR{" "}
                    <select className={inputCls + " ml-1 inline-block w-auto"} defaultValue={r.srUserId ?? ""} onChange={async (e) => done(await send(`/api/routes/${r.id}`, { srUserId: e.target.value || null }, "PATCH"), "SR updated")}>
                      <option value="">No SR</option>{srs.map((u) => <option key={u.id} value={u.id}>{u.username}</option>)}
                    </select>
                  </label>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}
      {isOwner && (
        <section className={cardCls} aria-labelledby="assign-shops">
          <h2 id="assign-shops" className="font-vault text-[1.05rem] font-semibold">Put shops on a route · credit limits</h2>
          <p className="mt-1 text-sm text-vault-muted">An SR sees only the shops on their routes. A credit limit never blocks an invoice; shops over it are flagged in the ageing view.</p>
          <div className="mt-3 flex flex-wrap items-end gap-2">
            <label className="text-sm">Find shop<input className={inputCls + " mt-1"} value={filter} onChange={(e) => setFilter(e.target.value)} /></label>
            <label className="flex items-center gap-2 text-sm"><input className="accent-vault-gold" type="checkbox" checked={onlyUnrouted} onChange={(e) => setOnlyUnrouted(e.target.checked)} /> Only shops on no route</label>
            <label className="text-sm">Move selected to
              <select className={inputCls + " mt-1"} value={target} onChange={(e) => setTarget(e.target.value)}>
                {routes.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}<option value="none">No route</option>
              </select>
            </label>
            <button className={goldBtn} disabled={sel.size === 0 || target === ""} onClick={async () => done(await send("/api/routes/assign", { routeId: target === "none" ? null : Number(target), shopIds: [...sel] }), `${sel.size} shop${sel.size === 1 ? "" : "s"} moved`)}>Move {sel.size} shop{sel.size === 1 ? "" : "s"}</button>
          </div>
          <div className="mt-3 max-h-[420px] overflow-y-auto rounded-lg border border-hairline">
            <table className="w-full text-sm">
              <thead className="sticky top-0 bg-vault-panel text-left text-xs text-vault-muted"><tr><th className="p-2"><span className="sr-only">Select</span></th><th>Shop</th><th>Route</th><th>Credit limit (৳)</th></tr></thead>
              <tbody>
                {visible.map((s) => (
                  <tr key={s.id} className="border-t border-hairline">
                    <td className="p-2"><input className="accent-vault-gold" type="checkbox" aria-label={`Select ${s.name}`} checked={sel.has(s.id)} onChange={(e) => { const n = new Set(sel); if (e.target.checked) n.add(s.id); else n.delete(s.id); setSel(n); }} /></td>
                    <td>{s.name}</td><td>{routeName(s.routeId)}</td>
                    <td>
                      <form className="flex gap-1 py-1" onSubmit={async (e) => { e.preventDefault(); const v = (limits[s.id] ?? "").trim(); const parsed = parseTakaInput(v); if (v !== "" && (!Number.isInteger(parsed) || parsed < 0 || parsed > 1e11)) { setMsg({ kind: "err", text: `Credit limit for ${s.name}: enter the limit as a whole number of taka (0 or more), or clear it to set no limit. Nothing was saved.` }); return; } done(await send(`/api/shops/${s.id}/credit-limit`, { limit: v === "" ? null : parsed }), "Credit limit saved"); }}>
                        <input aria-label={`Credit limit for ${s.name}`} className={inputCls + " w-28"} inputMode="numeric" min="0" placeholder={s.creditLimit === null ? "none" : String(s.creditLimit)} value={limits[s.id] ?? ""} onChange={(e) => { setLimits({ ...limits, [s.id]: e.target.value }); setMsg(null); }} />
                        <button className={ghostBtn + " px-2 py-1"} type="submit">Save</button>
                      </form>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            {visible.length === 300 && <p className="p-2 text-xs text-vault-muted">Showing the first 300 matches — narrow the search.</p>}
          </div>
        </section>
      )}
      <section className={cardCls} aria-labelledby="visits">
        <h2 id="visits" className="font-vault text-[1.05rem] font-semibold">Field visits</h2>
        <p className="mt-1 text-sm text-vault-muted">Entered by staff at the shop. A proposed date here is what the SR heard, not the retailer&apos;s own confirmation; cash reported here stays pending until you confirm it in Money · Payments.</p>
        {visits.length === 0 ? <p className="mt-3 text-sm text-vault-muted">No visits recorded yet.</p> : (
          <ul className="mt-3 space-y-2">
            {visits.map((v) => (
              <li key={v.id} className="rounded-lg border border-hairline p-3 text-sm">
                <div className="flex flex-wrap justify-between gap-2">
                  <span><strong>{v.shopName}</strong>{v.invoiceNumber ? ` · ${v.invoiceNumber}` : ""} · {OUTCOME_LABEL[v.outcome] ?? v.outcome}</span>
                  <span className="text-xs text-vault-muted">by {v.recordedBy} · {new Date(v.createdAt).toLocaleString("en-GB", { timeZone: "Asia/Dhaka" })}</span>
                </div>
                {(v.proposedAmount || v.proposedDate) && <p className="mt-1">Staff-entered: {v.proposedAmount ? formatTaka(v.proposedAmount) : ""}{v.proposedDate ? ` on ${v.proposedDate}` : ""}</p>}
                {v.note && <p className="mt-1 text-vault-muted">{v.note}</p>}
                {v.reviewedBy ? <p className="mt-1 text-xs text-accent">Reviewed by {v.reviewedBy}{v.reviewNote ? ` — ${v.reviewNote}` : ""}</p> : canReview && (
                  <form className="mt-2 flex flex-wrap gap-2" onSubmit={async (e) => { e.preventDefault(); done(await send(`/api/visits/${v.id}/review`, { note: reviewNotes[v.id] ?? "" }), "Marked reviewed"); }}>
                    <input aria-label="Review note" className={inputCls + " max-w-sm"} placeholder="What you did (optional)" value={reviewNotes[v.id] ?? ""} onChange={(e) => setReviewNotes({ ...reviewNotes, [v.id]: e.target.value })} />
                    <button className={ghostBtn} type="submit">Mark reviewed</button>
                  </form>
                )}
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
