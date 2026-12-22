"use client";
import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";

// v0.16.0, P2 batch, audit J-P2-02: inputCls lives in the shared
// atoms module now.
import { inputCls, goldBtn } from "@/lib/ui";
import DateInput from "./DateInput";
import { csrfHeaders } from "@/lib/csrf-client";
import { parseTakaInput } from "@/lib/format";
// v0.28.0: one column of labelled fields, the result beside the button.
const field = "block min-w-0 text-sm font-medium";
const control = " mt-1 min-h-11 font-normal";
const okCls = "rounded-lg border border-[#bcdcc4] bg-[#eef7f0] px-3 py-2 text-sm text-[#1d5b2c]";
const errCls = "text-sm text-[#b3261e]";

export function AddShopForm() {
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
 (e.target as HTMLFormElement).reset();
 setWarning(data?.warning ?? null);
 setAdded(String(fd.get("name") ?? "").trim());
 setBusy(false);
 // Dropdown refresh + preselect: land back on this page with the new
 // shop chosen in the Add-invoice picker below, so the invoice can be
 // typed straight away instead of hunting the refreshed dropdown.
 if (Number(data?.id) > 0) router.replace(`/dashboard/add-records?shopId=${Number(data.id)}`, { scroll: false });
 router.refresh();
 }
 return (
 <form onSubmit={onSubmit} onChange={() => setWarning(null)} className="grid gap-4">
 <label className={field}>Shop name<input name="name" required placeholder="e.g. Karim Traders" className={inputCls + control} /></label>
 <label className={field}>Phone<input name="phone" inputMode="tel" placeholder="01712345678" className={inputCls + control} /></label>
 <div>
 <label className={field}>Retailer&apos;s weekly limit ৳ (optional)<input name="weeklyCap" inputMode="numeric" placeholder="Blank = ৳50,000 starting limit" aria-describedby="weekly-cap-help" className={inputCls + control} /></label>
 <p id="weekly-cap-help" className="mt-1 text-xs text-vault-muted">The retailer sets this and can change it. Leave blank if you don’t know it: a starting limit of ৳50,000 a week is used until they set theirs.</p>
 </div>
 {error && <p role="alert" className={errCls}>{error}</p>}
 <div><button disabled={busy} className={goldBtn + " min-h-11"}>{busy ? "Adding…" : "Add shop"}</button></div>
 {added && <p role="status" className={okCls}>{added} added. It is chosen in “Add an invoice”.</p>}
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
 const [saved, setSaved] = useState<string | null>(null);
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
 // form.reset() clears the uncontrolled fields; the controlled shop
 // picker keeps its shop so the next invoice for it needs no re-pick.
 setBusy(false);
 setSaved("Invoice added — the sidebar counts now include it.");
 // Refresh the whole route (layout included) so the sidebar badges
 // update immediately instead of waiting for the next navigation.
 router.refresh();
 }
 return (
 <form onSubmit={onSubmit} className="grid gap-4">
 <label className={field}>Shop<select name="shopId" required className={inputCls + control} value={shopId || ""} onChange={(e) => setShopId(Number(e.target.value))}>
 <option value="" disabled>{shops.length ? "Choose shop…" : "Add a shop first"}</option>
 {shops.map((s) => (
 <option key={s.id} value={s.id} className="text-black">{s.name}{s.phone ? ` (${s.phone})` : ""}</option>
 ))}
 </select></label>
 <div className="grid grid-cols-2 gap-3">
 <label className={field}>Invoice number<input name="number" required placeholder="INV-230" className={inputCls + control} /></label>
 <label className={field}>Amount ৳<input name="amount" inputMode="numeric" required placeholder="30,000" className={inputCls + control} /></label>
 </div>
 {/* Shared DateInput, not a native date picker (v0.11.11, review item 16):
     that one rendered mm/dd/yyyy in some locales. The server accepts any
     real calendar date here, so there is no min or max. */}
 <label className={field}>Due date<DateInput name="dueDate" required className={inputCls + control} value={dueDate} onChange={setDueDate} ariaLabel="Due date" /></label>
 {error && <p role="alert" className={errCls}>{error}</p>}
 <div><button disabled={busy} className={goldBtn + " min-h-11"}>{busy ? "Adding…" : "Add invoice"}</button></div>
 {saved && <p role="status" className={okCls}>{saved}</p>}
 </form>
 );
}
