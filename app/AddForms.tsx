"use client";
import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";

// v0.16.0, P2 batch, audit J-P2-02: inputCls lives in the shared
// atoms module now.
import { inputCls, goldBtn } from "@/lib/ui";
import DateInput from "./DateInput";
import { csrfHeaders } from "@/lib/csrf-client";
import { formatTaka, parseTakaInput } from "@/lib/format";
import { dhakaTodayISO, formatDateLongBD } from "@/lib/dates";
import { addDaysISO, isISODate } from "@/lib/date-input";
import { Avatar } from "./dashboard/kit";

// v0.28.0: one column of labelled fields, the result beside the button.
const field = "block min-w-0 text-sm font-medium";
const control = " mt-1 min-h-11 font-normal";
const okCls = "rounded-lg border border-[#bcdcc4] bg-[#eef7f0] px-3 py-2 text-sm text-[#1d5b2c]";
const errCls = "text-sm text-[#b3261e]";

export function AddShopForm({ routes = [] }: { /** The owner's routes; empty for other roles. */ routes?: { id: number; name: string }[] }) {
 const router = useRouter();
 const [busy, setBusy] = useState(false);
 // v0.12.0, §16 item 17: a failed add used to reset the form and say
 // nothing. Now the form keeps its values and shows the error.
 const [error, setError] = useState<string | null>(null);
 // v0.14.0, Batch 3, audit J-P1-14: the server warns when the shop
 // was created with an unusable phone — shown in amber, never a
 // block. The shop IS saved; the warning says calls + WhatsApp are
 // off until the number is fixed.
 const [warning, setWarning] = useState<string | null>(null);
 // v0.28.0: a successful add says so, and where to go on.
 const [added, setAdded] = useState<string | null>(null);
 const [said, setSaid] = useState(false);
 async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
 e.preventDefault();
 setBusy(true);
 setError(null);
 setWarning(null);
 setAdded(null);
 const fd = new FormData(e.currentTarget);
 let res: Response | null = null;
 try {
 res = await fetch("/api/shops", {
 method: "POST",
 headers: { ...csrfHeaders(), "Content-Type": "application/json" },
 body: JSON.stringify({
 name: fd.get("name"),
 phone: fd.get("phone"),
 address: fd.get("address"),
 ...(fd.get("routeId") ? { routeId: Number(fd.get("routeId")) } : {}),
 ...(String(fd.get("weeklyCap") ?? "").trim() ? { weeklyCap: parseTakaInput(String(fd.get("weeklyCap"))) } : {}),
 }),
 });
 } catch {
 setError("Could not reach the server — check the connection and try again.");
 setBusy(false);
 return;
 }
 const data = await res.json().catch(() => null);
 if (!res.ok) {
 setError(data?.error ?? "Could not add the shop.");
 setBusy(false);
 return;
 }
 // The shop is saved now; its permission is a record of its own, with who
 // heard it. If that fails, the shop stays and the person is told.
 let consent: string | null = null;
 if (said) {
 const r = await fetch("/api/permissions", { method: "POST", headers: { ...csrfHeaders(), "Content-Type": "application/json" },
 body: JSON.stringify({ shopId: Number(data.id), allowed: true, attestedChannel: fd.get("channel"), evidence: fd.get("evidence") }) }).catch(() => null);
 if (!r?.ok) consent = `The shop is added, but the call permission was not saved: ${(await r?.json().catch(() => null))?.error ?? "could not reach the server"} Record it on the shop's page.`;
 }
 (e.target as HTMLFormElement).reset(); setSaid(false);
 setWarning([data?.warning, consent].filter(Boolean).join(" ") || null);
 setAdded(String(fd.get("name") ?? "").trim());
 setBusy(false);
 // Dropdown refresh + preselect: land back on this page with the new
 // shop chosen in the Add-invoice picker below, so the invoice can be
 // typed straight away instead of hunting the refreshed dropdown.
 if (Number(data?.id) > 0) router.replace(`/dashboard/add-records?shopId=${Number(data.id)}`, { scroll: false });
 router.refresh();
 }
 return (
 <form onSubmit={onSubmit} onChange={() => setWarning(null)} className="grid max-w-xl gap-5">
 <div className="grid gap-5 sm:grid-cols-2">
 <label className={field}>Shop name<input name="name" required placeholder="e.g. Karim Traders" className={inputCls + control} /></label>
 <label className={field}>Phone<input name="phone" inputMode="tel" placeholder="01712345678" className={inputCls + control} /></label>
 </div>
 <div>
 <label className={field}>Retailer&apos;s weekly limit ৳ (optional)<input name="weeklyCap" inputMode="numeric" placeholder="Blank = ৳50,000 starting limit" aria-describedby="weekly-cap-help" className={inputCls + control} /></label>
 <p id="weekly-cap-help" className="mt-1 text-xs text-vault-muted">The retailer sets this and can change it. Leave blank if you don’t know it: a starting limit of ৳50,000 a week is used until they set theirs.</p>
 </div>
 <div className="grid gap-5 sm:grid-cols-2">
 <label className={field + (routes.length ? "" : " sm:col-span-2")}>Address (optional)<input name="address" maxLength={300} placeholder="e.g. 12 Bazar Road, Savar" className={inputCls + control} /></label>
 {routes.length > 0 && <label className={field}>Route (optional)<select name="routeId" defaultValue="" className={inputCls + control}><option value="">No route yet</option>{routes.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}</select></label>}
 </div>
 <fieldset className="rounded-xl border border-hairline px-4 py-3">
 <label className="flex min-h-11 cursor-pointer items-center gap-3 text-sm font-medium"><input type="checkbox" checked={said} onChange={(e) => setSaid(e.target.checked)} className="h-5 w-5 shrink-0 accent-[#0b7a54]" />The shop told me we may call about its bills</label>
 {said ? <div className="mt-2 grid gap-4 pb-1 sm:grid-cols-2">
 <label className={field}>Where did they say it?<select name="channel" required className={inputCls + control}><option value="retailer-in-person">In person</option><option value="retailer-phone">On a call they made to us</option></select></label>
 <label className={field}>What they said, and when<input name="evidence" required minLength={8} maxLength={500} placeholder="Said yes in the shop today" className={inputCls + control} /></label>
 </div> : <p className="text-xs text-vault-muted">Without it nobody can call. You can record it later on the shop’s page.</p>}
 </fieldset>
 {error && <p role="alert" className={errCls}>{error}</p>}
 <div><button disabled={busy} className={goldBtn + " min-h-11"}>{busy ? "Adding…" : "Add shop"}</button></div>
 {added && <div className={okCls + " flex flex-wrap items-center justify-between gap-x-4"}><p role="status">{added} added.</p><a href="#bill" className="inline-flex min-h-11 items-center font-semibold hover:text-vault-ink">Write their first bill →</a></div>}
 {warning && <div className="flex items-start justify-between gap-3 rounded-lg border border-[#ecd894] bg-[#fdf6e2] px-3 py-2 text-sm text-[#5c4200]"><p role="status">{warning}</p><button type="button" className="-my-2 shrink-0 font-semibold" onClick={() => setWarning(null)}>Dismiss</button></div>}
 </form>
 );
}

export function AddInvoiceForm({ shops, initialShopId }: { shops: { id: number; name: string; phone?: string }[]; initialShopId?: number }) {
 const router = useRouter();
 const [busy, setBusy] = useState(false);
 // v0.12.0, §16 item 17: see AddShopForm — same silent-reset fix.
 const [error, setError] = useState<string | null>(null);
 // v0.16.0, P2 batch, audit J-P2-09: the due date is controlled so
 // it can preview inline — cleared here on success, since a
 // controlled input does not clear on form.reset().
 const [dueDate, setDueDate] = useState("");
 const [saved, setSaved] = useState<{ shopId: number; text: string } | null>(null);
 // Typed values, so the bill beside the form draws itself while typing.
 const [number, setNumber] = useState("");
 const [amount, setAmount] = useState("");
 const [find, setFind] = useState("");
 // Preselected shop (from a retailer profile's "Add invoice", or just
 // after adding the shop above) + dropdown refresh: the picker is
 // controlled, follows a new preselect, and never points at a shop a
 // refresh removed from the list.
 const [shopId, setShopId] = useState(initialShopId && shops.some((s) => s.id === initialShopId) ? initialShopId : 0);
 useEffect(() => {
 if (initialShopId && shops.some((s) => s.id === initialShopId)) setShopId(initialShopId);
 else if (shopId && !shops.some((s) => s.id === shopId)) setShopId(0);
 }, [initialShopId, shops]); // eslint-disable-line react-hooks/exhaustive-deps
 async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
 e.preventDefault();
 setBusy(true);
 setError(null);
 setSaved(null);
 const fd = new FormData(e.currentTarget);
 let res: Response | null = null;
 try {
 res = await fetch("/api/invoices", {
 method: "POST",
 headers: { ...csrfHeaders(), "Content-Type": "application/json" },
 body: JSON.stringify({
 shopId: Number(fd.get("shopId")),
 number: fd.get("number"),
 amount: parseTakaInput(String(fd.get("amount") ?? "")),
 dueDate: fd.get("dueDate"),
 note: fd.get("note"),
 }),
 });
 } catch {
 setError("Could not reach the server — check the connection and try again.");
 setBusy(false);
 return;
 }
 const data = await res.json().catch(() => null);
 if (!res.ok) {
 setError(data?.error ?? "Could not add the invoice.");
 setBusy(false);
 return;
 }
 (e.target as HTMLFormElement).reset();
 setDueDate("");
 setNumber("");
 setAmount("");
 // form.reset() clears the uncontrolled fields; the controlled shop
 // picker keeps its shop so the next invoice for it needs no re-pick.
 setBusy(false);
 setSaved({ shopId, text: "Invoice added — the sidebar counts now include it." });
 // Refresh the whole route (layout included) so the sidebar badges
 // update immediately instead of waiting for the next navigation.
 router.refresh();
 }
 const shop = shops.find((x) => x.id === shopId), taka = parseTakaInput(amount), today = dhakaTodayISO();
 const q = find.normalize("NFC").trim().toLowerCase();
 const listed = q ? shops.filter((x) => x.id === shopId || x.name.toLowerCase().includes(q) || (x.phone ?? "").includes(q)) : shops;
 const away = isISODate(dueDate) ? Math.round((Date.parse(dueDate) - Date.parse(today)) / 86400000) : null;
 const blank = <span aria-hidden="true" className="inline-block h-2.5 w-24 rounded-full bg-[#e3eae6]" />;
 return (
 <div className="grid items-start gap-8 lg:grid-cols-[minmax(0,1.25fr)_minmax(0,1fr)] lg:gap-12">
 <form onSubmit={onSubmit} className="grid gap-5">
 <div className="grid gap-2">
 {shops.length > 8 && <label className={field}>Find in the list<input type="search" value={find} onChange={(e) => setFind(e.target.value)} placeholder="Name or phone" className={inputCls + control} /></label>}
 <label className={field}>Shop<select name="shopId" required className={inputCls + control} value={shopId || ""} onChange={(e) => setShopId(Number(e.target.value))}>
 <option value="" disabled>{shops.length === 0 ? "Add a shop first" : listed.length === 0 ? "No shop matches" : q ? `Choose from ${listed.length}…` : "Choose shop…"}</option>
 {listed.map((s) => (
 <option key={s.id} value={s.id} className="text-black">{s.name}{s.phone ? ` (${s.phone})` : ""}</option>
 ))}
 </select></label>
 <p className="text-sm text-vault-muted">Not in the list? <a href="#shop" className="inline-flex min-h-8 items-center font-semibold text-vault-gold hover:text-vault-goldsoft">Add a new shop</a></p>
 </div>
 <div className="grid grid-cols-2 gap-3">
 <label className={field}>Invoice number<input name="number" required placeholder="INV-230" value={number} onChange={(e) => setNumber(e.target.value)} className={inputCls + control} /></label>
 <label className={field}>Amount ৳<input name="amount" inputMode="numeric" required placeholder="30,000" value={amount} onChange={(e) => setAmount(e.target.value)} className={inputCls + control} /></label>
 </div>
 {/* Shared DateInput, not a native date picker (v0.11.11, review item 16):
     that one rendered mm/dd/yyyy in some locales. The server accepts any
     real calendar date here, so there is no min or max. */}
 <div>
 <label className={field}>Due date<DateInput name="dueDate" required className={inputCls + control} value={dueDate} onChange={setDueDate} ariaLabel="Due date" /></label>
 <div role="group" aria-label="Due in" className="mt-2 flex flex-wrap items-center gap-2 text-sm"><span className="text-vault-muted max-sm:w-full">From today:</span>
 {[7, 15, 30].map((n) => <button key={n} type="button" aria-pressed={away === n} onClick={() => setDueDate(addDaysISO(today, n))} className={`min-h-11 rounded-full px-4 font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-vault-gold ${away === n ? "bg-vault-gold text-white" : "bg-[#f3f6f4] hover:bg-accent-soft"}`}>{n} days</button>)}
 </div>
 </div>
 <label className={field}>Goods or note (optional)<input name="note" maxLength={300} placeholder="e.g. 5 cartons of soap" className={inputCls + control} /></label>
 {error && <p role="alert" className={errCls}>{error}</p>}
 <div><button disabled={busy} className={goldBtn + " min-h-11 w-full sm:w-auto"}>{busy ? "Adding…" : "Add invoice"}</button></div>
 {saved && <div className={okCls + " flex flex-wrap items-center justify-between gap-x-4"}><p role="status">{saved.text}</p><a href={`/dashboard/shops/${saved.shopId}`} className="inline-flex min-h-11 items-center font-semibold hover:text-vault-ink">Open the shop →</a></div>}
 </form>
 <aside aria-label="The bill so far" className="rounded-2xl bg-[#f3f7f5] p-5 sm:p-7">
 <div className="rounded-xl border border-hairline bg-surface p-5">
 <p className="text-sm text-vault-muted">The bill so far</p>
 <p className="mt-3 flex min-h-10 items-center gap-3 text-[1.05rem] font-semibold">{shop ? <><Avatar name={shop.name} /><span className="min-w-0 [overflow-wrap:anywhere]">{shop.name}<span className="block text-sm font-normal tabular-nums text-vault-muted">{shop.phone || "No phone"}</span></span></> : <><span aria-hidden="true" className="h-10 w-10 rounded-full bg-[#e3eae6]" />{blank}</>}</p>
 <dl className="mt-4 divide-y divide-dashed divide-hairline border-y border-dashed border-hairline text-sm">
 <div className="flex min-h-11 items-center justify-between gap-3"><dt className="text-vault-muted">Bill</dt><dd className="font-semibold [overflow-wrap:anywhere]">{number.trim() || blank}</dd></div>
 <div className="flex min-h-11 items-center justify-between gap-3 py-2"><dt className="text-vault-muted">Due</dt><dd className="text-right font-semibold">{away === null ? blank : <>{formatDateLongBD(dueDate)}<span className={`block font-normal ${away < 0 ? "text-[#6b4a00]" : "text-vault-muted"}`}>{away === 0 ? "today" : away > 0 ? `in ${away} day${away === 1 ? "" : "s"}` : `already ${-away} day${away === -1 ? "" : "s"} late`}</span></>}</dd></div>
 </dl>
 <p className="mt-4 text-sm text-vault-muted">To pay</p>
 <p className="min-h-10 font-mono text-[2rem] font-bold leading-tight tracking-[-0.035em] tabular-nums [overflow-wrap:anywhere]">{taka > 0 ? formatTaka(taka) : blank}</p>
 </div>
 </aside>
 </div>
 );
}
