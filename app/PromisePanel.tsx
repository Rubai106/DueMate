"use client";
import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { shiftDueDate, type PromiseOption } from "@/lib/rules";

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
  "w-full min-w-0 rounded-lg bg-white/5 border border-white/15 px-3 py-2 text-sm text-white placeholder:text-white/35 focus:outline-none focus:border-gold";
const blockCls =
  "rounded-3xl border border-white/12 bg-navy-900/70 p-5 text-left shadow-[0_30px_60px_-30px_rgba(0,0,0,0.8)] backdrop-blur-md sm:p-6";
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
  // Privacy-safe offers for the selected invoice, computed on the server
  // (the screen never sees the cap). Fetched when the invoice changes and
  // refreshed from every lock answer.
  const [options, setOptions] = useState<PromiseOption[]>([]);

  // Selections must survive router.refresh(): fall back to the first valid
  // option when the chosen invoice/promise has since settled or closed.
  const selInvId = lockOptions.some((o) => o.invoiceId === invId) ? invId : (lockOptions[0]?.invoiceId ?? 0);

  const [promiseId, setPromiseId] = useState(lockedPromises[0]?.id ?? 0);
  const selPromiseId = lockedPromises.some((p) => p.id === promiseId) ? promiseId : (lockedPromises[0]?.id ?? 0);
  const prom = lockedPromises.find((p) => p.id === selPromiseId);
  // The delay is DERIVED from a confirmed delivery record (v0.11.0,
  // Phase 2 item 2e): late days = actual delivery date minus the agreed
  // date, floored at 0. There is no days slider any more — nobody types
  // a lateness. The shift shown here is computed from the lateness the
  // server stored when the delay was applied, under the shop's rule.
  const days = prom?.deliveryLateDays ?? 0;
  const shiftDays = prom
    ? Math.min(days * prom.ruleShiftPerLateDay, prom.ruleMaxShiftDays)
    : 0;
  const shifted = prom ? shiftDueDate(prom.promisedDate, shiftDays) : "";

  async function lockWith(lockAmount: number, lockDate: string) {
    setBusy(true);
    setVerdict(null);
    const res = await fetch("/api/promises", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ invoiceId: selInvId, amount: lockAmount, promisedDate: lockDate }),
    });
    const data = await res.json();
    if (Array.isArray(data.options)) setOptions(data.options);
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

  async function lock() {
    await lockWith(Number(amount), date);
  }

  // Offers for the selected invoice, fetched when the selection changes.
  useEffect(() => {
    if (!selInvId) return;
    let cancelled = false;
    fetch(`/api/promises?invoiceId=${selInvId}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (!cancelled && data && Array.isArray(data.options)) setOptions(data.options);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [selInvId]);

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

  const [deliveryDate, setDeliveryDate] = useState("");
  const [expectedDeliveryDate, setExpectedDeliveryDate] = useState("");
  const [products, setProducts] = useState("");
  const [price, setPrice] = useState("");
  const [evidence, setEvidence] = useState("");
  const [deliveryMsg, setDeliveryMsg] = useState<string | null>(null);
  // The delivery just recorded — its id is what the delay endpoint
  // derives lateness from. Kept in state (not typed by hand).
  const [lastDelivery, setLastDelivery] = useState<{ id: number; promiseId: number } | null>(null);
  const [delayMsg, setDelayMsg] = useState<string | null>(null);

  async function applyDelayFromDelivery() {
    if (!prom || !lastDelivery || lastDelivery.promiseId !== prom.id) return;
    const res = await fetch("/api/promises/delay", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ promiseId: prom.id, deliveryId: lastDelivery.id }),
    });
    const data = await res.json();
    setDelayMsg(
      res.ok
        ? `✓ Delivery was ${data.daysLate} ${data.daysLate === 1 ? "day" : "days"} late — payment date moved to ${data.effectiveDate}.`
        : `✕ ${data.error ?? "Could not apply the delay"}`
    );
    router.refresh();
  }

  async function recordDelivery() {
    if (!prom) return;
    const res = await fetch("/api/deliveries/confirm", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        promiseId: prom.id,
        deliveryDate,
        expectedDeliveryDate: expectedDeliveryDate || undefined,
        products,
        price: Number(price),
        evidence,
      }),
    });
    const data = await res.json();
    setDeliveryMsg(res.ok ? `✓ ${data.message}` : `✕ ${data.error}`);
    if (res.ok) {
      setLastDelivery({ id: data.id, promiseId: prom.id });
      setDelayMsg(null);
      setDeliveryDate("");
      setExpectedDeliveryDate("");
      setProducts("");
      setPrice("");
      setEvidence("");
    }
    router.refresh();
  }

  return (
    <div className="grid gap-4 sm:gap-5 lg:grid-cols-2">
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
            <div className="mt-3 grid grid-cols-2 gap-2">
              <input className={inputCls} type="number" min="1" placeholder="Promise ৳" value={amount} onChange={(e) => setAmount(e.target.value)} />
              <input className={inputCls} type="date" value={date} onChange={(e) => setDate(e.target.value)} />
            </div>
            <button onClick={lock} disabled={busy || !amount} className={`${goldBtn} mt-3 w-full`}>
              {busy ? "Checking the Lock…" : "Lock this promise"}
            </button>
            {options.length > 0 && (
              <div className="mt-4">
                <p className="text-xs uppercase tracking-wider text-white/50">Ways to pay that fit</p>
                <div className="mt-3 space-y-2">
                  {options.map((o, i) => (
                    <button
                      key={i}
                      onClick={() => lockWith(o.amount, o.date)}
                      disabled={busy}
                      className="w-full rounded-lg border border-gold/40 bg-gold/10 px-3 py-2 text-left text-sm font-semibold text-gold-soft transition-colors hover:border-gold hover:bg-gold/20 disabled:opacity-50"
                    >
                      {o.label}
                    </button>
                  ))}
                </div>
                <p className="mt-3 text-xs text-white/40">Tap one to lock it — same check as above, no cap shown.</p>
              </div>
            )}
            {verdict && (
              <p className={`mt-3 text-sm leading-relaxed ${verdict.ok ? "text-emerald-300" : "text-red-300"}`}>{verdict.text}</p>
            )}
          </>
        )}
      </div>

      <div className={blockCls + " lg:col-span-2"}>
        <span className={blockTitle}>Two-way promise</span>
        {lockedPromises.length === 0 ? (
          <p className="mt-3 text-sm text-white/50">No locked promises yet.</p>
        ) : (
          <>
            <select
              className={inputCls + " mt-4"}
              value={selPromiseId}
              onChange={(e) => {
                setPromiseId(Number(e.target.value));
              }}
            >
              {lockedPromises.map((p) => (
                <option key={p.id} value={p.id} className="text-black">{p.label}</option>
              ))}
            </select>
            <p className="mt-4 text-xs uppercase tracking-wider text-white/50">
              Delivery late by — <b className="text-white">{days} {days === 1 ? "day" : "days"}</b>
              {" "}(from the confirmed delivery record, never typed in)
            </p>
            <div className="mt-3 flex flex-wrap gap-x-8 gap-y-2">
              <div><b className="block font-display text-xl font-black">{prom?.promisedDate}</b><span className="text-[10px] uppercase tracking-[0.16em] text-white/45">Promised</span></div>
              <div><b className="block font-display text-xl font-black text-gold">{shifted}</b><span className="text-[10px] uppercase tracking-[0.16em] text-white/45">Adjusted</span></div>
              <div><b className="block font-display text-xl font-black">{shiftDays}d</b><span className="text-[10px] uppercase tracking-[0.16em] text-white/45">Shift ({prom?.ruleShiftPerLateDay}d per late day, max {prom?.ruleMaxShiftDays}d)</span></div>
            </div>
            {lastDelivery && lastDelivery.promiseId === prom?.id && (
              <>
                <button onClick={applyDelayFromDelivery} className={`${ghostBtn} mt-4 w-full`}>
                  Apply delay from the recorded delivery
                </button>
                {delayMsg && <p className="mt-3 text-sm leading-relaxed text-white/75">{delayMsg}</p>}
              </>
            )}

            <p className="mt-4 text-xs uppercase tracking-wider text-white/50">Record the delivery</p>
            <p className="mt-1 text-xs leading-relaxed text-white/45">
              The agreed delivery date is what lateness is measured against — actual date minus agreed date, early is never negative.
            </p>
            <div className="mt-3 grid grid-cols-2 gap-2">
              <input className={inputCls} type="date" value={deliveryDate} onChange={(e) => setDeliveryDate(e.target.value)} aria-label="Delivery date" />
              <input className={inputCls} type="number" min="0" placeholder="Price ৳" value={price} onChange={(e) => setPrice(e.target.value)} aria-label="Delivery price" />
            </div>
            <div className="mt-3">
              <label className="text-xs text-white/50">
                Agreed delivery date
                <input className={inputCls + " mt-1"} type="date" value={expectedDeliveryDate} onChange={(e) => setExpectedDeliveryDate(e.target.value)} aria-label="Agreed delivery date" />
              </label>
            </div>
            <input className={inputCls + " mt-3"} placeholder="Products delivered (e.g. 20 cartons soap)" value={products} onChange={(e) => setProducts(e.target.value)} />
            <input className={inputCls + " mt-3"} placeholder="Evidence — note or photo reference" value={evidence} onChange={(e) => setEvidence(e.target.value)} />
            <button onClick={recordDelivery} disabled={!deliveryDate || !products} className={`${ghostBtn} mt-3 w-full`}>
              Record delivery
            </button>
            {deliveryMsg && <p className="mt-3 text-sm leading-relaxed text-white/75">{deliveryMsg}</p>}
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
