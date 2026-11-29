"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";

const inputCls =
  "w-full rounded-lg bg-white/5 border border-white/15 px-3 py-2 text-sm text-white placeholder:text-white/35 focus:outline-none focus:border-gold";
const btnCls =
  "rounded-lg bg-gold px-4 py-2 text-sm font-bold text-[#231600] hover:bg-gold-soft transition-colors";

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
    <form onSubmit={onSubmit} className="grid gap-2 sm:grid-cols-[1fr_1fr_140px_auto]">
      <input name="name" required placeholder="Shop name" className={inputCls} />
      <input name="phone" placeholder="Phone" className={inputCls} />
      <input name="weeklyCap" type="number" min="0" step="500" placeholder="Weekly cap ৳" className={inputCls} />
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
    <form onSubmit={onSubmit} className="grid gap-2 sm:grid-cols-[1fr_130px_130px_150px_auto]">
      <select name="shopId" required className={inputCls} defaultValue="">
        <option value="" disabled>Choose shop…</option>
        {shops.map((s) => (
          <option key={s.id} value={s.id} className="text-black">{s.name}</option>
        ))}
      </select>
      <input name="number" required placeholder="INV-230" className={inputCls} />
      <input name="amount" type="number" min="1" required placeholder="Amount ৳" className={inputCls} />
      <input name="dueDate" type="date" required className={inputCls} />
      <button disabled={busy} className={btnCls}>Add invoice</button>
    </form>
  );
}
