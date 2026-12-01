"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";

const inputCls =
 "w-full min-w-0 rounded-lg bg-vault-navy3 border border-[rgba(169,178,204,0.28)] px-3 py-2 text-sm text-vault-ink placeholder:text-vault-muted/60 focus:outline-none focus:border-vault-gold";
const btnCls =
 "shrink-0 whitespace-nowrap rounded-lg bg-vault-gold px-4 py-2 text-sm font-bold text-[#231600] hover:bg-vault-goldsoft transition-colors";

export function AddShopForm() {
 const router = useRouter();
 const [busy, setBusy] = useState(false);
 async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
 e.preventDefault();
 setBusy(true);
 const fd = new FormData(e.currentTarget);
 await fetch("/api/shops", {
 method: "POST",
 headers: { "Content-Type": "application/json" },
 body: JSON.stringify({
 name: fd.get("name"),
 phone: fd.get("phone"),
 weeklyCap: Number(fd.get("weeklyCap") || 50000),
 }),
 });
 (e.target as HTMLFormElement).reset();
 setBusy(false);
 router.refresh();
 }
 return (
 <form onSubmit={onSubmit} className="flex flex-wrap gap-2 sm:gap-3">
 <input name="name" required placeholder="Shop name" className={`${inputCls} min-w-[120px] flex-1`} />
 <input name="phone" placeholder="Phone" className={`${inputCls} min-w-[120px] flex-1`} />
 <input name="weeklyCap" type="number" min="0" step="500" placeholder="Weekly cap ৳" className={`${inputCls} min-w-[120px] flex-1`} />
 <button disabled={busy} className={btnCls}>Add shop</button>
 </form>
 );
}

export function AddInvoiceForm({ shops }: { shops: { id: number; name: string }[] }) {
 const router = useRouter();
 const [busy, setBusy] = useState(false);
 async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
 e.preventDefault();
 setBusy(true);
 const fd = new FormData(e.currentTarget);
 await fetch("/api/invoices", {
 method: "POST",
 headers: { "Content-Type": "application/json" },
 body: JSON.stringify({
 shopId: Number(fd.get("shopId")),
 number: fd.get("number"),
 amount: Number(fd.get("amount")),
 dueDate: fd.get("dueDate"),
 }),
 });
 (e.target as HTMLFormElement).reset();
 setBusy(false);
 router.refresh();
 }
 return (
 <form onSubmit={onSubmit} className="flex flex-wrap gap-2 sm:gap-3">
 <select name="shopId" required className={`${inputCls} min-w-[120px] flex-1`} defaultValue="">
 <option value="" disabled>Choose shop…</option>
 {shops.map((s) => (
 <option key={s.id} value={s.id} className="text-black">{s.name}</option>
 ))}
 </select>
 <input name="number" required placeholder="INV-230" className={`${inputCls} min-w-[120px] flex-1`} />
 <input name="amount" type="number" min="1" required placeholder="Amount ৳" className={`${inputCls} min-w-[120px] flex-1`} />
 {/* Text date, not a native date picker (v0.11.11, review item 16):
     the picker rendered mm/dd/yyyy in some locales and was marked
     invalid before being touched, while the server only accepts
     yyyy-mm-dd — so the field now shows the format it must be. */}
 <input name="dueDate" type="text" required placeholder="yyyy-mm-dd" pattern="\d{4}-\d{2}-\d{2}" className={`${inputCls} min-w-[150px] flex-1`} />
 <button disabled={busy} className={btnCls}>Add invoice</button>
 </form>
 );
}
