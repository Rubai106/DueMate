"use client";
import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";

export interface PolicyShop {
  shopId: number;
  shopName: string;
  permission: boolean;
  deliveryRule: { shiftPerLateDay: number; maxShiftDays: number };
}
export interface OpenCase { invoiceId: number; label: string }
export interface Escalation { id: number; shopName: string; invoiceNumber: string; summary: string }

const inputCls =
  "w-full rounded-lg bg-white/5 border border-white/15 px-3 py-2 text-sm text-white placeholder:text-white/35 focus:outline-none focus:border-gold";
const ghostBtn =
  "rounded-lg border border-white/20 px-4 py-2 text-sm font-semibold text-white/80 transition-colors hover:border-gold hover:text-white disabled:opacity-50";
const goldBtn =
  "rounded-lg bg-gold px-5 py-2.5 text-sm font-bold text-[#231600] transition-colors hover:bg-gold-soft disabled:opacity-50";

export default function PolicyPanel({
  shops,
  openCases,
  escalations,
}: {
  shops: PolicyShop[];
  openCases: OpenCase[];
  escalations: Escalation[];
}) {
  const router = useRouter();
  const [perms, setPerms] = useState(new Map(shops.map((s) => [s.shopId, s.permission])));
  const [caseId, setCaseId] = useState(openCases[0]?.invoiceId ?? 0);
  const selCaseId = openCases.some((c) => c.invoiceId === caseId) ? caseId : (openCases[0]?.invoiceId ?? 0);
  const [summary, setSummary] = useState("");
  const [msg, setMsg] = useState<string | null>(null);

  // Staff unlock: the PIN lives only in the server env; the browser holds
  // a hashed HttpOnly cookie after login. Without a configured PIN the
  // staff routes stay open and the panel says so (demo mode).
  const [staff, setStaff] = useState<boolean | null>(null);
  const [pinConfigured, setPinConfigured] = useState<boolean | null>(null);
  const [pin, setPin] = useState("");
  const [pinMsg, setPinMsg] = useState<string | null>(null);

  useEffect(() => {
    fetch("/api/auth/status")
      .then((r) => r.json())
      .then((d) => {
        setStaff(Boolean(d.staff));
        setPinConfigured(Boolean(d.pinConfigured));
      })
      .catch(() => {});
  }, []);

  async function unlock() {
    setPinMsg(null);
    const res = await fetch("/api/auth/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ pin }),
    });
    const data = await res.json();
    if (res.ok) {
      setStaff(true);
      setPin("");
      setPinMsg("✓ Staff unlocked for this browser (8 hours).");
    } else {
      setPinMsg(`✕ ${data.error ?? "Unlock failed"}`);
    }
  }

  async function toggle(shopId: number) {
    const next = !(perms.get(shopId) ?? true);
    setPerms(new Map(perms).set(shopId, next));
    const res = await fetch("/api/permissions", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ shopId, allowed: next }),
    });
    if (res.status === 401) setMsg("Staff PIN required — unlock staff actions above first.");
    router.refresh();
  }

  async function escalate() {
    if (!selCaseId || !summary.trim()) return;
    const res = await fetch("/api/escalations", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ invoiceId: selCaseId, summary: summary.trim() }),
    });
    const data = await res.json();
    setMsg(res.ok ? data.message : data.error);
    if (res.ok) setSummary("");
    router.refresh();
  }

  const [rules, setRules] = useState(
    new Map(shops.map((s) => [s.shopId, { ...s.deliveryRule }]))
  );
  const [ruleMsg, setRuleMsg] = useState<string | null>(null);

  async function saveRule(shopId: number) {
    const rule = rules.get(shopId);
    if (!rule) return;
    const res = await fetch("/api/shops/rule", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ shopId, ...rule }),
    });
    const data = await res.json();
    setRuleMsg(res.ok ? `✓ Rule saved.` : `✕ ${data.error ?? "Save failed"}`);
    router.refresh();
  }

  return (
    <div className="mx-auto max-w-md rounded-3xl border border-white/12 bg-navy-900/70 p-6 text-left shadow-[0_30px_60px_-30px_rgba(0,0,0,0.8)] backdrop-blur-md">
      <p className="font-mono text-[11px] uppercase tracking-[0.25em] text-white/60">Staff access</p>
      {staff === true ? (
        <p className="mt-3 rounded-xl border border-emerald-400/40 bg-emerald-400/10 px-4 py-2.5 text-sm text-emerald-200">
          ✓ Staff unlocked — dispute resolution, permissions and escalations are available.
        </p>
      ) : pinConfigured === false ? (
        <p className="mt-3 rounded-xl border border-amber-400/40 bg-amber-400/10 px-4 py-2.5 text-sm text-amber-200">
          Demo mode — no staff PIN is configured, so staff actions are open. Set DUEMATE_STAFF_PIN in .env to lock them.
        </p>
      ) : (
        <div className="mt-3 flex gap-2">
          <input
            className={inputCls}
            type="password"
            placeholder="Staff PIN"
            value={pin}
            onChange={(e) => setPin(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && unlock()}
          />
          <button onClick={unlock} disabled={!pin} className={`${goldBtn} shrink-0`}>
            Unlock
          </button>
        </div>
      )}
      {pinMsg && <p className="mt-2 text-sm text-white/70">{pinMsg}</p>}

      <p className="mt-6 font-mono text-[11px] uppercase tracking-[0.25em] text-white/60">Contact permission</p>
      <div className="mt-3 space-y-2">
        {shops.map((s) => {
          const on = perms.get(s.shopId) ?? true;
          return (
            <div key={s.shopId} className="flex items-center justify-between gap-3">
              <span className="text-sm">{s.shopName}</span>
              <button
                onClick={() => toggle(s.shopId)}
                className={`rounded-full px-3.5 py-1.5 text-xs font-bold transition-colors ${
                  on ? "bg-emerald-400/20 text-emerald-300" : "bg-red-400/20 text-red-300"
                }`}
              >
                {on ? "Calls allowed" : "Do not call"}
              </button>
            </div>
          );
        })}
      </div>

      <p className="mt-6 font-mono text-[11px] uppercase tracking-[0.25em] text-white/60">Delivery rules (Two-Way Promise)</p>
      <p className="mt-2 text-xs leading-relaxed text-white/45">
        How many days the payment date shifts per late delivery day, and the maximum shift. The delay slider follows this rule.
      </p>
      <div className="mt-3 space-y-3">
        {shops.map((s) => {
          const rule = rules.get(s.shopId) ?? s.deliveryRule;
          return (
            <div key={s.shopId} className="rounded-xl border border-white/10 p-3">
              <p className="text-sm font-semibold">{s.shopName}</p>
              <div className="mt-2 grid grid-cols-2 gap-2">
                <label className="text-xs text-white/50">
                  Days shifted per late day
                  <select
                    className={inputCls + " mt-1"}
                    value={rule.shiftPerLateDay}
                    onChange={(e) =>
                      setRules(new Map(rules).set(s.shopId, { ...rule, shiftPerLateDay: Number(e.target.value) }))
                    }
                  >
                    {[0, 1, 2, 3].map((n) => (
                      <option key={n} value={n} className="text-black">{n}</option>
                    ))}
                  </select>
                </label>
                <label className="text-xs text-white/50">
                  Maximum shift (days)
                  <select
                    className={inputCls + " mt-1"}
                    value={rule.maxShiftDays}
                    onChange={(e) =>
                      setRules(new Map(rules).set(s.shopId, { ...rule, maxShiftDays: Number(e.target.value) }))
                    }
                  >
                    {[0, 1, 2, 3, 5, 7, 10, 14].map((n) => (
                      <option key={n} value={n} className="text-black">{n}</option>
                    ))}
                  </select>
                </label>
              </div>
              <button onClick={() => saveRule(s.shopId)} className={`${ghostBtn} mt-2 w-full`}>
                Save rule for {s.shopName}
              </button>
            </div>
          );
        })}
      </div>
      {ruleMsg && <p className="mt-2 text-sm text-white/70">{ruleMsg}</p>}

      <p className="mt-6 font-mono text-[11px] uppercase tracking-[0.25em] text-white/60">Escalate to a person</p>
      <select className={inputCls + " mt-3"} value={selCaseId} onChange={(e) => setCaseId(Number(e.target.value))}>
        {openCases.map((c) => (
          <option key={c.invoiceId} value={c.invoiceId} className="text-black">{c.label}</option>
        ))}
      </select>
      <div className="mt-2 flex gap-2">
        <input className={inputCls} placeholder="One line for the human" value={summary} onChange={(e) => setSummary(e.target.value)} />
        <button onClick={escalate} disabled={!summary.trim()} className={`${ghostBtn} shrink-0`}>
          Escalate
        </button>
      </div>
      {msg && <p className="mt-3 text-sm text-white/70">{msg}</p>}

      {escalations.length > 0 && (
        <>
          <p className="mt-6 font-mono text-[11px] uppercase tracking-[0.25em] text-gold">With human review</p>
          <div className="mt-2 space-y-2">
            {escalations.map((e) => (
              <p key={e.id} className="rounded-xl border border-white/10 px-4 py-2.5 text-sm leading-relaxed text-white/75">
                <b className="text-white">{e.shopName}</b> · {e.invoiceNumber} — {e.summary}
              </p>
            ))}
          </div>
        </>
      )}
    </div>
  );
}
