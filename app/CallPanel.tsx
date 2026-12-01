"use client";
import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";

export interface CallShop {
  shopId: number;
  shopName: string;
  invoiceId: number;
  number: string;
  amount: number;
  disputed: boolean;
  disputeReason: string | null;
  permission: boolean;
}

const inputCls =
  "w-full min-w-0 rounded-lg bg-white/5 border border-white/15 px-3 py-2 text-sm text-white placeholder:text-white/35 focus:outline-none focus:border-gold";
const goldBtn =
  "rounded-lg bg-gold px-5 py-2.5 text-sm font-bold text-[#231600] transition-colors hover:bg-gold-soft disabled:opacity-50";
const ghostBtn =
  "rounded-lg border border-white/20 px-4 py-2 text-sm font-semibold text-white/80 transition-colors hover:border-gold hover:text-white disabled:opacity-50";
const fmt = (n: number) => "৳" + n.toLocaleString("en-IN");

export default function CallPanel({ shops }: { shops: CallShop[] }) {
  const router = useRouter();
  const [shopId, setShopId] = useState(shops[0]?.shopId ?? 0);
  const [step, setStep] = useState(-1);
  const [reason, setReason] = useState("");
  const [msg, setMsg] = useState<string | null>(null);
  const timer = useRef<ReturnType<typeof setInterval> | null>(null);

  const shop = shops.find((s) => s.shopId === shopId);
  const blocked = !shop || shop.disputed || !shop.permission;

  const script: { who: "ai" | "shop"; bn: string; en: string }[] = shop
    ? [
        { who: "ai", bn: "আসসালামু আলাইকুম, আমি DueMate থেকে বলছি।", en: "Hello — this is DueMate, calling with permission." },
        { who: "ai", bn: `${shop.number} নম্বর চালানে ${fmt(shop.amount)} বাকি আছে। হিসাবটা কি ঠিক আছে?`, en: `Invoice ${shop.number} shows ${fmt(shop.amount)} outstanding. Is the balance right?` },
        { who: "shop", bn: "হ্যাঁ, হিসাবটা ঠিক আছে।", en: "Yes, the balance is right." },
        { who: "ai", bn: "ধন্যবাদ। কবে দিতে পারবেন?", en: "Thank you. When can you pay?" },
        { who: "shop", bn: "শুক্রবারের মধ্যে দিয়ে দেব।", en: "By Friday." },
        { who: "ai", bn: "ঠিক আছে, শুক্রবারই রাখলাম। ধন্যবাদ।", en: "Locked for Friday, then. Thank you." },
      ]
    : [];

  useEffect(() => () => { if (timer.current) clearInterval(timer.current); }, []);

  function play() {
    if (blocked) return;
    setStep(0);
    setMsg(null);
    if (timer.current) clearInterval(timer.current);
    timer.current = setInterval(() => {
      setStep((s) => {
        if (s >= script.length - 1) {
          if (timer.current) clearInterval(timer.current);
          return s;
        }
        return s + 1;
      });
    }, 1500);
  }

  async function raiseDispute() {
    if (!shop || !reason.trim()) return;
    const res = await fetch("/api/disputes", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ invoiceId: shop.invoiceId, reason: reason.trim() }),
    });
    const data = await res.json();
    setMsg(res.ok ? data.message : data.error);
    if (res.ok) { setReason(""); setStep(-1); }
    router.refresh();
  }

  async function resolveDispute() {
    if (!shop) return;
    const res = await fetch("/api/disputes/resolve", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ invoiceId: shop.invoiceId }),
    });
    const data = await res.json();
    setMsg(res.ok ? data.message : data.error);
    router.refresh();
  }

  return (
    <div className="rounded-3xl border border-white/12 bg-navy-900/70 p-5 text-left shadow-[0_30px_60px_-30px_rgba(0,0,0,0.8)] backdrop-blur-md sm:p-6">
      <select
        className={inputCls}
        value={shopId}
        onChange={(e) => { setShopId(Number(e.target.value)); setStep(-1); setMsg(null); }}
      >
        {shops.map((s) => (
          <option key={s.shopId} value={s.shopId} className="text-black">
            {s.shopName} — {s.number} — {fmt(s.amount)}
          </option>
        ))}
      </select>

      {shop?.disputed && (
        <p className="mt-4 rounded-xl border border-red-400/40 bg-red-400/10 px-4 py-3 text-sm leading-relaxed text-red-200">
          Dispute open — no payment ask.{shop.disputeReason ? ` “${shop.disputeReason}”` : ""} A person reviews it.
        </p>
      )}
      {shop && !shop.permission && !shop.disputed && (
        <p className="mt-4 rounded-xl border border-amber-400/40 bg-amber-400/10 px-4 py-3 text-sm leading-relaxed text-amber-200">
          No permission — calls blocked for this shop.
        </p>
      )}

      <button onClick={play} disabled={blocked || (step >= 0 && step < script.length - 1)} className={`${goldBtn} mt-4 w-full`}>
        {step >= 0 && step < script.length - 1 ? "Calling…" : step >= script.length - 1 ? "Call again" : "▶ Play the call"}
      </button>

      {step >= 0 && (
        <div className="mt-4 space-y-3">
          {script.slice(0, step + 1).map((l, i) => (
            <div key={i} className={l.who === "ai" ? "pr-8" : "pl-8 text-right"}>
              <p
                className={`inline-block rounded-2xl px-4 py-2.5 text-[15px] leading-relaxed ${
                  l.who === "ai" ? "bg-gold/15 text-left" : "bg-white/8 text-left"
                }`}
              >
                {l.bn}
                <span className="mt-0.5 block text-xs text-white/50">{l.en}</span>
              </p>
            </div>
          ))}
          {step >= script.length - 1 && (
            <p className="text-sm text-emerald-300">✓ Balance confirmed · promise: Friday — lock it in Act 06.</p>
          )}
        </div>
      )}

      <div className="mt-4 border-t border-dashed border-white/10 pt-4">
        {shop?.disputed ? (
          <button onClick={resolveDispute} className={`${ghostBtn} w-full`}>
            A person resolved it — reopen the invoice
          </button>
        ) : (
          <div className="flex gap-2">
            <input className={inputCls} placeholder="Dispute reason (e.g. 2 cartons damaged)" value={reason} onChange={(e) => setReason(e.target.value)} />
            <button onClick={raiseDispute} disabled={!reason.trim()} className={`${ghostBtn} shrink-0 whitespace-nowrap`}>
              Raise dispute
            </button>
          </div>
        )}
        {msg && <p className="mt-3 text-sm text-white/70">{msg}</p>}
      </div>
    </div>
  );
}
