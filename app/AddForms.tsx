"use client";
import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";

// v0.16.0, P2 batch, audit J-P2-02: inputCls lives in the shared
// atoms module now.
import { inputCls } from "@/lib/ui";
import DateInput from "./DateInput";
import { csrfHeaders } from "@/lib/csrf-client";
import { parseTakaInput } from "@/lib/format";
const btnCls =
 "shrink-0 whitespace-nowrap rounded-lg bg-vault-gold px-4 py-2 text-sm font-bold text-white hover:bg-vault-goldsoft transition-colors";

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
 async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
 e.preventDefault();
 setBusy(true);
 setError(null);
 setWarning(null);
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
 setBusy(false);
 // Dropdown refresh + preselect: land back on this page with the new
 // shop chosen in the Add-invoice picker below, so the invoice can be
 // typed straight away instead of hunting the refreshed dropdown.
 if (Number(data?.id) > 0) router.replace(`/dashboard/add-records?shopId=${Number(data.id)}`, { scroll: false });
 router.refresh();
 }
 return (
 <form onSubmit={onSubmit} onChange={() => setWarning(null)} className="grid grid-cols-2 gap-3">
 <label className="col-span-2 text-sm font-medium">Shop name<input name="name" required placeholder="e.g. Karim Traders" className={`${inputCls} mt-1`} /></label>
 <label className="text-sm font-medium">Phone<input name="phone" placeholder="01712345678" className={`${inputCls} mt-1`} /></label>
 <label className="text-sm font-medium">Retailer&apos;s weekly limit ৳ (optional)<input name="weeklyCap" inputMode="numeric" placeholder="Blank = ৳50,000 starting limit" className={`${inputCls} mt-1`} /><span className="mt-1 block text-xs font-normal text-vault-muted">The retailer sets their own limit and can change it. Leave blank if you don&apos;t know it — a starting limit of ৳50,000 a week is used until they set theirs. Commas are fine (50,000).</span></label>
 <button disabled={busy} className={`${btnCls} col-span-2`}>{busy ? "Adding…" : "Add shop"}</button>
 {error && <p className="w-full text-sm text-[#b3261e]">{error}</p>}
 {warning && <p role="status" className="w-full text-sm text-[#7a5500]">{warning} <button type="button" className="font-semibold" onClick={() => setWarning(null)}>Dismiss</button></p>}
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
 <form onSubmit={onSubmit} className="grid grid-cols-2 gap-3">
 <label className="col-span-2 text-sm font-medium">Shop<select name="shopId" required className={`${inputCls} mt-1`} value={shopId || ""} onChange={(e) => setShopId(Number(e.target.value))}>
 <option value="" disabled>Choose shop…</option>
 {shops.map((s) => (
 <option key={s.id} value={s.id} className="text-black">{s.name}{s.phone ? ` (${s.phone})` : ""}</option>
 ))}
 </select></label>
 <label className="text-sm font-medium">Invoice number<input name="number" required placeholder="INV-230" className={`${inputCls} mt-1`} /></label>
 <label className="text-sm font-medium">Amount ৳<input name="amount" inputMode="numeric" required placeholder="Whole taka, e.g. 30,000" className={`${inputCls} mt-1`} /></label>
 {/* Text date, not a native date picker (v0.11.11, review item 16):
     the picker rendered mm/dd/yyyy in some locales and was marked
     invalid before being touched, while the server only accepts
     yyyy-mm-dd — so the field now shows the format it must be. */}
 <label className="col-span-2 text-sm font-medium">Due date<DateInput name="dueDate" required className={`${inputCls} mt-1`} value={dueDate} onChange={setDueDate} ariaLabel="Due date" /></label>
 <button disabled={busy} className={`${btnCls} col-span-2`}>{busy ? "Adding…" : "Add invoice"}</button>
 {saved && <p role="status" className="w-full text-sm text-accent">{saved}</p>}
 {error && <p className="w-full text-sm text-[#b3261e]">{error}</p>}
 </form>
 );
}
