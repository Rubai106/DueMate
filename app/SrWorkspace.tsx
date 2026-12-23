"use client";
import { useEffect, useMemo, useState } from "react";
import { formatDateBD } from "@/lib/dates";
import { matchesQuery } from "@/lib/search-filter";
import { copyText } from "../lib/clipboard.ts";
import { csrfHeaders } from "@/lib/csrf-client";
import { ghostBtn, goldBtn, inputCls } from "@/lib/ui";
import { Avatar, Card, Disclosure } from "./dashboard/kit";
import { formatTaka, parseTakaInput, takaDigits } from "@/lib/format";
import { OUTCOME_LABEL } from "./RoutesPanel";
import DateInput from "./DateInput";

// v0.22.0 — SR task list and the three field actions (visit outcome,
// cash received, bills link). v0.28.0: compact full-height rows grouped by how
// late the oldest bill is, with a search and a filter; on a phone the shop
// opens in place, on a wide screen it opens beside the list.
interface Inv { id: number; number: string; shop_id: number; shop_name: string; due_date: string; days_overdue: number; amount: number; allocated_total: number; credited_total: number; status: string; pending_declarations: number; human_help?: boolean }
interface Visit { id: number; shop_name: string; outcome: string; created_at: string; reviewed_at: string | null }

type Shop = { id: number; name: string; invoices: Inv[]; owed: number; maxLate: number };
// The shop order inside a group is unchanged: longest overdue first, then
// the larger amount. A shop whose bills are all disputed or held is listed last.
const GROUPS = [
  { key: "late30", label: "More than 30 days late" }, { key: "late", label: "1 to 30 days late" },
  { key: "notdue", label: "Not late yet" }, { key: "hold", label: "Do not collect" },
] as const;
// A visit is a note: it pauses nothing and promises nothing (app/api/sr/visits).
// The SR is told so, because the retailer standing there believes otherwise.
const OUTCOME_BN: Record<string, string> = {
  proposed_date: "টাকা দেওয়ার দিন বলেছেন", refused: "দিতে চাননি", disputed: "বিল মানছেন না", return_claimed: "মাল ফেরত দিয়েছেন বলছেন",
  not_available: "দোকান বন্ধ / দোকানের মালিক নেই", asked_for_owner: "আমাদের মালিকের সঙ্গে কথা বলতে চান", wrong_shop: "এই বিল তাঁর নয় বলছেন", discussed: "কথা হয়েছে, টাকা বা তারিখ বলেননি", other: "অন্য কিছু",
};
const PAUSES_NOTHING: [string, string] = ["This is only a note. It does not pause the bill. Send the bills link so the retailer can report the problem, or tell the office today.",
  "এটি শুধু নোট। এতে টাকা চাওয়া বন্ধ হয় না। দোকানদারকে বিলের লিংক দিন, অথবা আজই অফিসে জানান।"];
const NOTE_ONLY: Record<string, [string, string] | undefined> = {
  proposed_date: ["This is only a note. It becomes a promise after the office sends it and the retailer confirms.", "এটি শুধু নোট। অফিস পাঠালে এবং দোকানদার নিশ্চিত করলে তবেই এটি প্রতিশ্রুতি হবে।"],
  disputed: PAUSES_NOTHING, return_claimed: PAUSES_NOTHING, wrong_shop: PAUSES_NOTHING,
};
const SAVED: Record<string, string | undefined> = {
  proposed_date: "Saved as a note. The office must send it to the retailer to confirm.",
  disputed: "Saved as a note. The bill is not paused.", return_claimed: "Saved as a note. The bill is not paused.", wrong_shop: "Saved as a note. The bill is not paused.",
};
type GroupKey = (typeof GROUPS)[number]["key"];
const held = (i: Inv) => i.status !== "OPEN" || i.human_help === true;
const groupOf = (s: Shop): GroupKey => (s.invoices.every(held) ? "hold" : s.maxLate > 30 ? "late30" : s.maxLate > 0 ? "late" : "notdue");
const late = (d: number) => `${d} day${d === 1 ? "" : "s"} late`;
const remaining = (i: Inv) => Number(i.amount) - Number(i.allocated_total) - Number(i.credited_total);
const PAGE = 15;

async function post(url: string, body: unknown) {
  const r = await fetch(url, { method: "POST", headers: { ...csrfHeaders(), "Content-Type": "application/json" }, body: JSON.stringify(body) });
  return { ok: r.ok, status: r.status, body: (await r.json().catch(() => ({}))) as Record<string, string> };
}

export default function SrWorkspace() {
  const [data, setData] = useState<{ invoices: Inv[]; visits: Visit[]; total?: number; note?: string } | null>(null);
  const [open, setOpen] = useState<number | null>(null);
  const [mode, setMode] = useState<"visit" | "cash" | null>(null);
  const [f, setF] = useState({ outcome: "", invoiceId: "", amount: "", date: "", note: "", receipt: "" });
  const [msg, setMsg] = useState<{ kind: "ok" | "err"; text: string } | null>(null);
  const [link, setLink] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [key, setKey] = useState(() => crypto.randomUUID());
  const [failed, setFailed] = useState(false);
  const [copied, setCopied] = useState("");
  const [find, setFind] = useState("");
  const [only, setOnly] = useState<GroupKey | "all">("all");
  const [more, setMore] = useState<Partial<Record<GroupKey, boolean>>>({});
  const [wide, setWide] = useState(false);
  const load = () => { setFailed(false); return fetch("/api/sr/tasks").then((r) => { if (!r.ok) throw new Error(); return r.json(); }).then(setData).catch(() => setFailed(true)); };
  useEffect(() => { void load(); }, []);
  // One place renders the open shop, so its fields never exist twice.
  useEffect(() => {
    const m = window.matchMedia("(min-width: 1024px)"), on = () => setWide(m.matches);
    on(); m.addEventListener("change", on);
    return () => m.removeEventListener("change", on);
  }, []);
  const shops = useMemo(() => {
    const m = new Map<number, Shop>();
    for (const i of data?.invoices ?? []) {
      const s = m.get(i.shop_id) ?? { id: i.shop_id, name: i.shop_name, invoices: [], owed: 0, maxLate: 0 };
      s.invoices.push(i);
      if (i.status === "OPEN") s.owed += remaining(i);
      s.maxLate = Math.max(s.maxLate, Number(i.days_overdue));
      m.set(i.shop_id, s);
    }
    return [...m.values()].sort((a, b) => b.maxLate - a.maxLate || b.owed - a.owed);
  }, [data]);
  const reset = () => { setMode(null); setF({ outcome: "", invoiceId: "", amount: "", date: "", note: "", receipt: "" }); setKey(crypto.randomUUID()); };

  // The connection can drop in the field: say so and keep what was typed. The
  // cash entry carries its key, so sending it again never counts it twice.
  const attempt = async (url: string, body: unknown) => {
    if (busy) return null;
    setBusy(true); setMsg(null);
    try { return await post(url, body); }
    catch { setMsg({ kind: "err", text: "No answer from DueMate, so it may or may not be saved. Check your recent visits and the bill, then try again." }); return null; }
    finally { setBusy(false); }
  };
  async function saveVisit(shopId: number) {
    const r = await attempt("/api/sr/visits", { shopId, invoiceId: f.invoiceId || null, outcome: f.outcome, proposedAmount: f.amount ? parseTakaInput(f.amount) : null, proposedDate: f.date || null, note: f.note, idempotencyKey: key });
    if (!r) return;
    if (!r.ok) return setMsg({ kind: "err", text: r.body.error ?? "Not saved" });
    setMsg({ kind: "ok", text: SAVED[f.outcome] ?? "Visit saved. The owner will review it." }); reset(); void load();
  }
  async function saveCash() {
    // v0.28.0 (F14): the key outlives a reload until the server answers, so
    // entering the same unanswered cash again cannot count it twice. A second
    // real collection never vanishes behind it: the server then answers
    // "already recorded, enter it again", and that entry gets a new key.
    const slot = `dm-sr-cash:${f.invoiceId}:${parseTakaInput(f.amount)}`;
    let sent = key;
    try { sent = sessionStorage.getItem(slot) ?? key; sessionStorage.setItem(slot, sent); } catch { /* storage off: the key still covers this page */ }
    const r = await attempt("/api/sr/cash", { invoiceId: Number(f.invoiceId), amount: parseTakaInput(f.amount), receipt: f.receipt, idempotencyKey: sent });
    if (!r) return;
    // A 5xx may come after the cash was saved, so it is not an answer yet.
    if (r.status < 500) try { sessionStorage.removeItem(slot); } catch { /* storage off */ }
    if (!r.ok) return setMsg({ kind: "err", text: r.body.error ?? "Not saved" });
    setMsg({ kind: "ok", text: r.body.message ?? "Recorded — waiting for the owner's check." }); reset(); void load();
  }
  async function makeLink(shopId: number) {
    setLink(null); setCopied(""); setMode(null);
    const r = await attempt("/api/sr/links", { shopId });
    if (!r) return;
    if (!r.ok) return setMsg({ kind: "err", text: r.body.error ?? "Could not create the link" });
    setLink(r.body.link);
  }

  if (failed && !data) return (
    <div role="alert" className="mt-5 text-sm text-[#7c1f15]"><p>Could not load your shops — check the connection.</p><button type="button" className={ghostBtn + " mt-3 min-h-11"} onClick={() => void load()}>Try again</button></div>
  );
  if (!data) return <p className="mt-6 text-sm text-vault-muted" role="status">Loading…</p>;
  if (shops.length === 0) return <p className="mt-5 text-sm">{data.note ?? "No unpaid invoices on your routes."}</p>;

  const found = shops.filter((s) => matchesQuery([s.name, ...s.invoices.map((i) => i.number)].join(" "), find));
  const inGroup = (g: GroupKey) => found.filter((s) => groupOf(s) === g);
  const listed = GROUPS.filter((g) => only === "all" || only === g.key).map((g) => ({ ...g, list: inGroup(g.key) })).filter((g) => g.list.length > 0);
  // A wide screen always shows a shop, so the space beside the list is used.
  const current = shops.find((s) => s.id === open) ?? (wide ? listed[0]?.list[0] : undefined);
  const pick = (id: number) => { setOpen(!wide && open === id ? null : id); reset(); setLink(null); setMsg(null); };
  const start = (s: Shop, m: "visit" | "cash") => { setOpen(s.id); setMode(mode === m ? null : m); setMsg(null); setLink(null); };
  const label = "block text-sm font-medium";

  const detail = (s: Shop) => (
    <div className="grid gap-4">
      <ul className="divide-y divide-hairline text-sm">
        {s.invoices.map((i) => (
          <li key={i.id} className="flex items-start justify-between gap-3 py-2">
            <span>{i.number}<span className="block text-xs text-vault-muted">{Number(i.days_overdue) > 0 ? late(Number(i.days_overdue)) : `Due ${formatDateBD(String(i.due_date).slice(0, 10))}`}</span></span>
            <span className="text-right">
              {held(i) ? <span className="font-medium text-[#8e2318]">{i.status === "DISPUTED" ? "Disputed" : "On hold"} — do not collect</span> : <span className="font-mono font-semibold tabular-nums">{formatTaka(remaining(i))}</span>}
              {Number(i.pending_declarations) > 0 && <span className="block text-xs text-[#6b4a00]">{formatTaka(Number(i.pending_declarations))} cash waiting for the owner&apos;s check</span>}
            </span>
          </li>
        ))}
      </ul>
      <div className="grid gap-2 sm:grid-cols-3">
        <button type="button" aria-pressed={mode === "visit"} className={(mode === "visit" ? "!border-vault-gold !bg-accent-soft " : "") + ghostBtn + " min-h-11"} onClick={() => start(s, "visit")}>Record visit<span lang="bn" className="ml-1.5 font-normal">দেখা করেছি</span></button>
        <button type="button" aria-pressed={mode === "cash"} className={(mode === "cash" ? "!border-vault-gold !bg-accent-soft " : "") + ghostBtn + " min-h-11"} onClick={() => start(s, "cash")}>Cash received<span lang="bn" className="ml-1.5 font-normal">টাকা পেয়েছি</span></button>
        <button type="button" className={ghostBtn + " min-h-11"} disabled={busy} onClick={() => { setOpen(s.id); void makeLink(s.id); }}>Bills link for the retailer<span lang="bn" className="ml-1.5 font-normal">বিলের লিংক</span></button>
      </div>
      {link && (
        <div className="max-w-xl text-sm">
          <label className={label}>Retailer link<input readOnly className={inputCls + " mt-1 font-mono text-xs"} value={link} onFocus={(e) => e.target.select()} /></label>
          <p className="mt-1 text-xs text-vault-muted">One-time link, expires in 24 hours. Share it through your usual channel. The retailer can see their bills and reply; using it is optional.</p>
          <div className="mt-2 flex flex-wrap items-center gap-3"><button type="button" className={ghostBtn + " min-h-11"} onClick={async () => { try { await copyText(link); setCopied("Copied."); } catch { setCopied("Not copied — select the link and copy it."); } }}>Copy</button><span role="status" className="text-sm">{copied}</span></div>
        </div>
      )}
      {mode === "visit" && (
        <form className="grid max-w-xl gap-3" onSubmit={(e) => { e.preventDefault(); void saveVisit(s.id); }}>
          <label className={label}>What happened
            <select className={inputCls + " mt-1"} required value={f.outcome} onChange={(e) => setF({ ...f, outcome: e.target.value })}>
              <option value="">Choose · বেছে নিন</option>
              {Object.entries(OUTCOME_LABEL).filter(([k]) => k !== "payment_reported").map(([k, v]) => <option key={k} value={k}>{v}{OUTCOME_BN[k] ? ` · ${OUTCOME_BN[k]}` : ""}</option>)}
            </select>
          </label>
          {NOTE_ONLY[f.outcome] && <p role="note" className="rounded-lg border border-[#ecd894] bg-[#fdf6e2] px-3 py-2 text-sm leading-relaxed text-[#5c4200]">{NOTE_ONLY[f.outcome]![0]}<span lang="bn" className="mt-1 block">{NOTE_ONLY[f.outcome]![1]}</span></p>}
          <label className={label}>Invoice (optional)
            <select className={inputCls + " mt-1"} value={f.invoiceId} onChange={(e) => setF({ ...f, invoiceId: e.target.value })}>
              <option value="">Whole shop</option>{s.invoices.map((i) => <option key={i.id} value={i.id}>{i.number}</option>)}
            </select>
          </label>
          {f.outcome === "proposed_date" && (
            <div className="grid gap-3 sm:grid-cols-2">
              <label className={label}>Amount the retailer said (৳) · কত টাকা বলেছেন<input className={inputCls + " mt-1"} inputMode="numeric" required value={f.amount} onChange={(e) => setF({ ...f, amount: takaDigits(e.target.value) })} /></label>
              {/* No earliest or latest day: the server accepts any real date here. */}
              <div className={label}>Date the retailer said<div className="mt-1"><DateInput ariaLabel="Date the retailer said" className={inputCls} required value={f.date} onChange={(v) => setF({ ...f, date: v })} /></div></div>
            </div>
          )}
          <label className={label}>Note (optional)<input className={inputCls + " mt-1"} maxLength={500} value={f.note} onChange={(e) => setF({ ...f, note: e.target.value })} /></label>
          <p className="text-xs text-vault-muted">Recorded as what you heard — it is not the retailer&apos;s own confirmation.</p>
          <button className={goldBtn + " min-h-11 sm:justify-self-start"} disabled={busy} type="submit">{busy ? "Saving…" : "Save visit"}</button>
        </form>
      )}
      {mode === "cash" && (
        <form className="grid max-w-xl gap-3" onSubmit={(e) => { e.preventDefault(); void saveCash(); }}>
          <label className={label}>Invoice
            <select className={inputCls + " mt-1"} required value={f.invoiceId} onChange={(e) => setF({ ...f, invoiceId: e.target.value })}>
              <option value="">Choose</option>{s.invoices.filter((i) => i.status === "OPEN").map((i) => <option key={i.id} value={i.id}>{i.number}</option>)}
            </select>
          </label>
          <div className="grid gap-3 sm:grid-cols-2">
            <label className={label}>Amount received (৳) · কত টাকা পেলেন<input className={inputCls + " mt-1"} inputMode="numeric" required value={f.amount} onChange={(e) => setF({ ...f, amount: takaDigits(e.target.value) })} /></label>
            <label className={label}>Receipt / slip number (optional)<input className={inputCls + " mt-1"} maxLength={80} value={f.receipt} onChange={(e) => setF({ ...f, receipt: e.target.value })} /></label>
          </div>
          <p className="text-xs text-vault-muted">The bill changes only after the owner confirms this cash. The retailer sees the amount you enter.<span lang="bn" className="block">আমাদের মালিক টাকা পেয়েছেন বলে নিশ্চিত করলে তবেই বাকি কমবে। আপনি যে অঙ্ক লিখবেন, দোকানদার তা দেখতে পাবেন।</span></p>
          <button className={goldBtn + " min-h-11 sm:justify-self-start"} disabled={busy} type="submit">{busy ? "Saving…" : "Report cash"}</button>
        </form>
      )}
      {msg && <p role={msg.kind === "err" ? "alert" : "status"} className={`max-w-xl rounded-lg border px-3 py-2 text-sm ${msg.kind === "err" ? "border-[#f0c1ba] bg-[#fdf1ef] text-[#7c1f15]" : "border-[#bcdcc4] bg-[#eef7f0] text-[#1d5b2c]"}`}>{msg.text}</p>}
    </div>
  );
  const visitList = (
    <ul className="divide-y divide-hairline text-sm text-vault-ink">
      {data.visits.map((v) => <li key={v.id} className="py-2"><span className="font-medium">{v.shop_name}</span><span className="block text-xs text-vault-muted">{OUTCOME_LABEL[v.outcome] ?? v.outcome} · {v.reviewed_at ? "reviewed" : "waiting for review"}</span></li>)}
    </ul>
  );
  // The shop just saved may have left the list (nothing owed): keep the result.
  const orphanMsg = msg && !current;

  return (
    <div className="mt-4 grid grid-cols-[minmax(0,1fr)] items-start gap-5 lg:grid-cols-[minmax(0,24rem)_minmax(0,1fr)] xl:grid-cols-[minmax(0,28rem)_minmax(0,1fr)]">
      <div className="min-w-0">
        <label className="block text-sm font-medium">Find a shop or bill<input type="search" className={inputCls + " mt-1"} value={find} onChange={(e) => setFind(e.target.value)} /></label>
        <div role="group" aria-label="Show" className="mt-3 flex flex-wrap gap-2">
          {[{ key: "all" as const, label: "All" }, ...GROUPS].map((g) => {
            const count = g.key === "all" ? found.length : inGroup(g.key).length;
            if (g.key !== "all" && count === 0 && only !== g.key) return null;
            const short = { all: "All", late30: "Over 30 days", late: "1–30 days", notdue: "Not late", hold: "Do not collect" }[g.key];
            return <button key={g.key} type="button" aria-pressed={only === g.key} onClick={() => setOnly(g.key)}
              className={`min-h-11 rounded-full border px-3.5 text-sm font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-vault-gold ${only === g.key ? "border-vault-gold bg-accent-soft text-vault-gold" : "border-hairline bg-surface text-vault-muted hover:text-vault-ink"}`}>{short} <span className="tabular-nums">{count}</span></button>;
          })}
        </div>
        {(data.total ?? 0) > data.invoices.length && <p className="mt-3 text-xs text-vault-muted">The {data.invoices.length} longest overdue of {data.total} bills are listed.</p>}
        {orphanMsg && <p role={msg.kind === "err" ? "alert" : "status"} className="mt-3 rounded-lg border border-hairline bg-surface px-3 py-2 text-sm">{msg.text}</p>}
        {listed.length === 0 && <p className="mt-4 text-sm">Nothing matches. <button type="button" className="min-h-11 font-semibold text-vault-gold" onClick={() => { setFind(""); setOnly("all"); }}>Show all</button></p>}
        {listed.map((g) => {
          const part = more[g.key] || find ? g.list : g.list.slice(0, PAGE);
          return (
            <section key={g.key} aria-labelledby={`sr-${g.key}`} className="mt-4 overflow-hidden rounded-xl border border-hairline bg-surface shadow-card">
              <h2 id={`sr-${g.key}`} className="flex items-baseline gap-2 border-b border-hairline bg-[#f7f9f8] px-4 py-2.5 text-sm font-semibold">{g.label}<span className="text-xs font-normal tabular-nums text-vault-muted">{g.list.length}</span></h2>
              <ul className="divide-y divide-hairline">
                {part.map((s) => {
                  const on = current?.id === s.id, next = s.invoices.filter((i) => !held(i)).map((i) => String(i.due_date).slice(0, 10)).sort()[0];
                  return (
                    <li key={s.id}>
                      <button type="button" className={`flex min-h-[60px] w-full items-center gap-3 px-4 py-2 text-left hover:bg-[#fafcfb] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-vault-gold ${on ? "bg-accent-soft/60" : ""}`}
                        aria-expanded={wide ? undefined : on} aria-current={wide && on ? "true" : undefined} onClick={() => pick(s.id)}>
                        <Avatar name={s.name} />
                        <span className="min-w-0 flex-1">
                          <span className="block font-semibold leading-snug [overflow-wrap:anywhere]">{s.name}</span>
                          <span className="block text-xs text-vault-muted">{s.maxLate > 0 ? late(s.maxLate) : next ? `Due ${formatDateBD(next)}` : "On hold"}{s.invoices.length > 1 ? ` · ${s.invoices.length} bills` : ""}</span>
                        </span>
                        <span className="font-mono text-[0.95rem] font-semibold tabular-nums">{formatTaka(s.owed)}</span>
                        <span aria-hidden="true" className={`text-vault-muted transition-transform ${on && !wide ? "rotate-90" : ""}`}>›</span>
                      </button>
                      {on && !wide && <div className="border-t border-hairline px-4 pb-4 pt-1">{detail(s)}</div>}
                    </li>
                  );
                })}
              </ul>
              {part.length < g.list.length && <button type="button" className="min-h-11 w-full border-t border-hairline px-4 text-sm font-semibold text-vault-gold hover:bg-accent-soft/40" onClick={() => setMore({ ...more, [g.key]: true })}>Show {g.list.length - part.length} more</button>}
            </section>
          );
        })}
      </div>
      <div className="grid min-w-0 gap-5 lg:sticky lg:top-4 2xl:grid-cols-[minmax(0,1fr)_20rem] 2xl:items-start">
        {wide && current && (
          <Card id="sr-shop" title={current.name} actions={<span className="font-mono text-lg font-semibold tabular-nums">{formatTaka(current.owed)}</span>}>{detail(current)}</Card>
        )}
        {data.visits.length > 0 && <Card id="sr-visits" title="Your recent visits">
          {data.visits.length > 5 ? <Disclosure summary={`Show ${data.visits.length} visits`}>{visitList}</Disclosure> : visitList}
        </Card>}
      </div>
    </div>
  );
}
