"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";

// v0.16.0, P2 batch, audit J-P2-02: inputCls lives in the shared
// atoms module now.
import { inputCls } from "@/lib/ui";
import DateInput from "./DateInput";
import { csrfHeaders } from "@/lib/csrf-client";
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
 weeklyCap: Number(fd.get("weeklyCap") || 50000),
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
 router.refresh();
 }
 return (
 <form onSubmit={onSubmit} className="flex flex-wrap gap-2 sm:gap-3">
 <input name="name" required placeholder="Shop name" className={`${inputCls} min-w-[120px] flex-1`} />
 <input name="phone" placeholder="Phone" className={`${inputCls} min-w-[120px] flex-1`} />
 <input name="weeklyCap" type="number" min="0" step="500" placeholder="Weekly cap ৳" className={`${inputCls} min-w-[120px] flex-1`} />
 <button disabled={busy} className={btnCls}>{busy ? "Adding…" : "Add shop"}</button>
 {error && <p className="w-full text-sm text-[#b3261e]">{error}</p>}
 {warning && <p className="w-full text-sm text-[#7a5500]">{warning}</p>}
 </form>
 );
}

export function AddInvoiceForm({ shops }: { shops: { id: number; name: string; phone?: string }[] }) {
 const router = useRouter();
 const [busy, setBusy] = useState(false);
 // v0.12.0, §16 item 17: see AddShopForm — same silent-reset fix.
 const [error, setError] = useState<string | null>(null);
 // v0.16.0, P2 batch, audit J-P2-09: the due date is controlled so
 // it can preview inline — cleared here on success, since a
 // controlled input does not clear on form.reset().
 const [dueDate, setDueDate] = useState("");
 async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
 e.preventDefault();
 setBusy(true);
 setError(null);
 const fd = new FormData(e.currentTarget);
 let res: Response | null = null;
 try {
 res = await fetch("/api/invoices", {
 method: "POST",
 headers: { ...csrfHeaders(), "Content-Type": "application/json" },
 body: JSON.stringify({
 shopId: Number(fd.get("shopId")),
 number: fd.get("number"),
 amount: Number(fd.get("amount")),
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
 setBusy(false);
 router.refresh();
 }
 return (
 <form onSubmit={onSubmit} className="flex flex-wrap gap-2 sm:gap-3">
 <select name="shopId" required className={`${inputCls} min-w-[120px] flex-1`} defaultValue="">
 <option value="" disabled>Choose shop…</option>
 {shops.map((s) => (
 <option key={s.id} value={s.id} className="text-black">{s.name}{s.phone ? ` (${s.phone})` : ""}</option>
 ))}
 </select>
 <input name="number" required placeholder="INV-230" className={`${inputCls} min-w-[120px] flex-1`} />
 <input name="amount" type="number" min="1" step="1" max="100000000" required placeholder="Amount ৳ (whole taka)" className={`${inputCls} min-w-[120px] flex-1`} />
 {/* Text date, not a native date picker (v0.11.11, review item 16):
     the picker rendered mm/dd/yyyy in some locales and was marked
     invalid before being touched, while the server only accepts
     yyyy-mm-dd — so the field now shows the format it must be. */}
 <DateInput name="dueDate" required className={`${inputCls} min-w-[150px] flex-1`} value={dueDate} onChange={setDueDate} ariaLabel="Due date" />
 <button disabled={busy} className={btnCls}>{busy ? "Adding…" : "Add invoice"}</button>
 {error && <p className="w-full text-sm text-[#b3261e]">{error}</p>}
 </form>
 );
}
