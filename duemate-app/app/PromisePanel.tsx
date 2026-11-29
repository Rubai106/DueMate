"use client";
import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { shiftDueDate } from "@/lib/rules";

export interface LockOption {
  invoiceId: number;
  number: string;
  shopName: string;
}
export interface LockedPromise {
  id: number;
  label: string;
  promisedDate: string;
  deliveryLateDays: number;
  // The shop's delivery rule (days shifted per late day, max shift).
  ruleShiftPerLateDay: number;
  ruleMaxShiftDays: number;
}

const inputCls =
  "w-full rounded-lg bg-white/5 border border-white/15 px-3 py-2 text-sm text-white placeholder:text-white/35 focus:outline-none focus:border-gold";
const blockCls =
  "rounded-3xl border border-white/12 bg-navy-900/70 p-6 text-left shadow-[0_30px_60px_-30px_rgba(0,0,0,0.8)] backdrop-blur-md";
const blockTitle = "font-mono text-[11px] uppercase tracking-[0.25em] text-white/60";
const goldBtn =
  "rounded-lg bg-gold px-5 py-2.5 text-sm font-bold text-[#231600] transition-colors hover:bg-gold-soft disabled:opacity-50";
const ghostBtn =
  "rounded-lg border border-white/20 px-4 py-2 text-sm font-semibold text-white/80 transition-colors hover:border-gold hover:text-white disabled:opacity-50";
const fmt = (n: number) => "৳" + n.toLocaleString("en-IN");

export default function PromisePanel({
  lockOptions,
  lockedPromises,
}: {
  lockOptions: LockOption[];
  lockedPromises: LockedPromise[];
}) {
  const router = useRouter();
  const [invId, setInvId] = useState(lockOptions[0]?.invoiceId ?? 0);
  const [amount, setAmount] = useState("");
  const [date, setDate] = useState("2026-12-19");
  const [verdict, setVerdict] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  // Selections must survive router.refresh(): fall back to the first valid
  // option when the chosen invoice/promise has since settled or closed.
  const selInvId = lockOptions.some((o) => o.invoiceId === invId) ? invId : (lockOptions[0]?.invoiceId ?? 0);

  const [promiseId, setPromiseId] = useState(lockedPromises[0]?.id ?? 0);
  const selPromiseId = lockedPromises.some((p) => p.id === promiseId) ? promiseId : (lockedPromises[0]?.id ?? 0);
  const [days, setDays] = useState(lockedPromises[0]?.deliveryLateDays ?? 0);
  const prom = lockedPromises.find((p) => p.id === selPromiseId);
  // The shift follows the shop's own delivery rule, not a fixed day-for-day.
  const shiftDays = useMemo(
    () =>
      prom
        ? Math.min(days * prom.ruleShiftPerLateDay, prom.ruleMaxShiftDays)
        : 0,
    [prom, days]
  );
  const shifted = useMemo(
    () => (prom ? shiftDueDate(prom.promisedDate, shiftDays) : ""),
    [prom, shiftDays]
  );

  async function lock() {
    setBusy(true);
    setVerdict(null);
    const res = await fetch("/api/promises", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ invoiceId: selInvId, amount: Number(amount), promisedDate: date }),
    });
    const data = await res.json();
    setVerdict(
      res.ok
        ? { ok: true, text: `✓ Locked — promise accepted. This screen never sees the retailer's cap.` }
        : {
            ok: false,
            text: `✕ Blocked — ${data.error}${data.suggestedAmount ? ` Suggested amount that fits: ${fmt(data.suggestedAmount)}.` : ""}`,
          }
    );
    setBusy(false);
    if (res.ok) setAmount("");
    router.refresh();
  }

  const [closeId, setCloseId] = useState(lockedPromises[0]?.id ?? 0);
  const selCloseId = lockedPromises.some((p) => p.id === closeId) ? closeId : (lockedPromises[0]?.id ?? 0);
  const [closeMsg, setCloseMsg] = useState<string | null>(null);

  async function closeOut(outcome: "KEPT" | "BROKEN") {
    const res = await fetch("/api/promises/close", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ promiseId: selCloseId, outcome }),
    });
    const data = await res.json();
    setCloseMsg(res.ok ? data.message : data.error);
    router.refresh();
  }

  async function saveDelay(newDays: number) {
    setDays(newDays);
    await fetch("/api/promises/delay", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ promiseId: selPromiseId, days: newDays }),
    });
    router.refresh();
  }

  const [deliveryDate, setDeliveryDate] = useState("");
  const [products, setProducts] = useState("");
  const [price, setPrice] = useState("");
  const [evidence, setEvidence] = useState("");
  const [deliveryMsg, setDeliveryMsg] = useState<string | null>(null);

  async function recordDelivery() {
    if (!prom) return;
    const res = await fetch("/api/deliveries/confirm", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        promiseId: prom.id,
        deliveryDate,
        products,
        price: Number(price),
        evidence,
      }),
    });
    const data = await res.json();
    setDeliveryMsg(res.ok ? `✓ ${data.message}` : `✕ ${data.error}`);
    if (res.ok) {
      setDeliveryDate("");
      setProducts("");
      setPrice("");
      setEvidence("");
    }
    router.refresh();
  }

  return (
    <div className="mx-auto grid max-w-md gap-4">
      <div className={blockCls}>
        <span className={blockTitle}>Promise Lock</span>
        {lockOptions.length === 0 ? (
          <p className="mt-3 text-sm text-white/50">No open invoices.</p>
        ) : (
          <>
            <p className="mt-3 text-sm leading-relaxed text-white/70">
              The Lock checks the retailer&apos;s weekly cap on the server.
              This screen never sees the cap, the locked total, or the room
              left — the answer is only yes or no, plus a suggested amount
              that fits.
            </p>
            <select className={inputCls + " mt-4"} value={selInvId} onChange={(e) => { setInvId(Number(e.target.value)); setVerdict(null); }}>
              {lockOptions.map((o) => (
                <option key={o.invoiceId} value={o.invoiceId} className="text-black">
                  {o.number} — {o.shopName}
                </option>
              ))}
            </select>
            <div className="mt-2 grid grid-cols-2 gap-2">
              <input className={inputCls} type="number" min="1" placeholder="Promise ৳" value={amount} onChange={(e) => setAmount(e.target.value)} />
              <input className={inputCls} type="date" value={date} onChange={(e) => setDate(e.target.value)} />
            </div>
            <button onClick={lock} disabled={busy || !amount} className={`${goldBtn} mt-3 w-full`}>
              {busy ? "Checking the Lock…" : "Lock this promise"}
            </button>
            {verdict && (
              <p className={`mt-3 text-sm leading-relaxed ${verdict.ok ? "text-emerald-300" : "text-red-300"}`}>{verdict.text}</p>
            )}
          </>
        )}
      </div>

      <div className={blockCls}>
        <span className={blockTitle}>Two-way promise</span>
        {lockedPromises.length === 0 ? (
          <p className="mt-3 text-sm text-white/50">No locked promises yet.</p>
        ) : (
          <>
            <select
              className={inputCls + " mt-4"}
              value={selPromiseId}
              onChange={(e) => {
                const p = lockedPromises.find((x) => x.id === Number(e.target.value));
                setPromiseId(Number(e.target.value));
                setDays(p?.deliveryLateDays ?? 0);
              }}
            >
              {lockedPromises.map((p) => (
                <option key={p.id} value={p.id} className="text-black">{p.label}</option>
              ))}
            </select>
            <label className="mt-4 block text-xs uppercase tracking-wider text-white/50">
              Delivery late by — <b className="text-white">{days} {days === 1 ? "day" : "days"}</b>
            </label>
            <input
              type="range" min="0" max="7" value={days}
              onChange={(e) => saveDelay(Number(e.target.value))}
              className="mt-2 w-full accent-gold"
            />
            <div className="mt-3 flex flex-wrap gap-x-8 gap-y-2">
              <div><b className="block font-display text-xl font-black">{prom?.promisedDate}</b><span className="text-[10px] uppercase tracking-[0.16em] text-white/45">Promised</span></div>
              <div><b className="block font-display text-xl font-black text-gold">{shifted}</b><span className="text-[10px] uppercase tracking-[0.16em] text-white/45">Adjusted</span></div>
              <div><b className="block font-display text-xl font-black">{shiftDays}d</b><span className="text-[10px] uppercase tracking-[0.16em] text-white/45">Shift ({prom?.ruleShiftPerLateDay}d per late day, max {prom?.ruleMaxShiftDays}d)</span></div>
            </div>

            <p className="mt-5 text-xs uppercase tracking-wider text-white/50">Record the delivery</p>
            <div className="mt-2 grid grid-cols-2 gap-2">
              <input className={inputCls} type="date" value={deliveryDate} onChange={(e) => setDeliveryDate(e.target.value)} aria-label="Delivery date" />
              <input className={inputCls} type="number" min="0" placeholder="Price ৳" value={price} onChange={(e) => setPrice(e.target.value)} aria-label="Delivery price" />
            </div>
            <input className={inputCls + " mt-2"} placeholder="Products delivered (e.g. 20 cartons soap)" value={products} onChange={(e) => setProducts(e.target.value)} />
            <input className={inputCls + " mt-2"} placeholder="Evidence — note or photo reference" value={evidence} onChange={(e) => setEvidence(e.target.value)} />
            <button onClick={recordDelivery} disabled={!deliveryDate || !products} className={`${ghostBtn} mt-2 w-full`}>
              Record delivery
            </button>
            {deliveryMsg && <p className="mt-2 text-sm leading-relaxed text-white/75">{deliveryMsg}</p>}
          </>
        )}
      </div>

      <div className={blockCls}>
        <span className={blockTitle}>Close out</span>
        {lockedPromises.length === 0 ? (
          <p className="mt-3 text-sm text-white/50">No locked promises to close.</p>
        ) : (
          <>
            <select className={inputCls + " mt-4"} value={selCloseId} onChange={(e) => { setCloseId(Number(e.target.value)); setCloseMsg(null); }}>
              {lockedPromises.map((p) => (
                <option key={p.id} value={p.id} className="text-black">{p.label}</option>
              ))}
            </select>
            <div className="mt-3 grid grid-cols-2 gap-2">
              <button onClick={() => closeOut("KEPT")} className={goldBtn}>
                Kept — issue receipt
              </button>
              <button
                onClick={() => closeOut("BROKEN")}
                className="rounded-lg border border-white/20 px-5 py-2.5 text-sm font-semibold text-white/80 transition-colors hover:border-red-300 hover:text-red-200"
              >
                Broken
              </button>
            </div>
            {closeMsg && <p className="mt-3 text-sm leading-relaxed text-white/75">{closeMsg}</p>}
          </>
        )}
      </div>
    </div>
  );
}
