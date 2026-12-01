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
  "w-full min-w-0 rounded-lg bg-white/5 border border-white/15 px-3 py-2 text-sm text-white placeholder:text-white/35 focus:outline-none focus:border-gold";
const ghostBtn =
  "rounded-lg border border-white/20 px-4 py-2 text-sm font-semibold text-white/80 transition-colors hover:border-gold hover:text-white disabled:opacity-50";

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

  // Staff sign-in: the browser holds an HttpOnly session cookie after
  // login at /login. Staff actions call the same session-guarded routes
  // as everyone else, so a 401/403 from a route is the truth here too.
  const [me, setMe] = useState<{
    loggedIn: boolean;
    username?: string;
    role?: string;
    mustChangePassword?: boolean;
  } | null>(null);

  useEffect(() => {
    fetch("/api/auth/me")
      .then((r) => r.json())
      .then((d) => setMe(d))
      .catch(() => setMe({ loggedIn: false }));
  }, []);

  async function logout() {
    await fetch("/api/auth/logout", { method: "POST" }).catch(() => {});
    setMe({ loggedIn: false });
  }

  async function toggle(shopId: number) {
    const next = !(perms.get(shopId) ?? false);
    setPerms(new Map(perms).set(shopId, next));
    const res = await fetch("/api/permissions", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ shopId, allowed: next }),
    });
    if (res.status === 401) setMsg("Sign in first — staff actions need a staff account (see above).");
    if (res.status === 403) {
      const data = await res.json().catch(() => null);
      setMsg(data?.error ?? "Not allowed.");
    }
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
    <div className="rounded-3xl border border-white/12 bg-navy-900/70 p-5 text-left shadow-[0_30px_60px_-30px_rgba(0,0,0,0.8)] backdrop-blur-md sm:p-6">
      <p className="font-mono text-[11px] uppercase tracking-[0.25em] text-white/60">Staff access</p>
      {me === null ? (
        <p className="mt-3 text-sm text-white/60">Checking who is signed in…</p>
      ) : me.loggedIn ? (
        <div className="mt-3 rounded-xl border border-emerald-400/40 bg-emerald-400/10 px-4 py-2.5 text-sm text-emerald-200">
          <p>
            ✓ Signed in as <b>{me.username}</b> ({me.role}) — dispute resolution, permissions
            and escalations are available.
          </p>
          {me.mustChangePassword && (
            <p className="mt-1 text-amber-200">
              Change your password to continue — staff actions stay locked until then.{" "}
              <a href="/login" className="underline">Change password →</a>
            </p>
          )}
          <button onClick={logout} className="mt-2 text-xs font-semibold text-emerald-200 underline">
            Sign out
          </button>
        </div>
      ) : (
        <p className="mt-3 rounded-xl border border-white/10 bg-white/5 px-4 py-2.5 text-sm text-white/70">
          Staff actions need a staff account.{" "}
          <a href="/login" className="font-semibold text-gold underline">Sign in →</a>
        </p>
      )}

      <p className="mt-6 font-mono text-[11px] uppercase tracking-[0.25em] text-white/60">Contact permission</p>
      <div className="mt-3 space-y-2">
        {shops.map((s) => {
          const on = perms.get(s.shopId) ?? false;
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
        How many days the payment date shifts per late delivery day, and the maximum shift. The delay is derived from the confirmed delivery record and follows this rule.
      </p>
      <div className="mt-3 space-y-3">
        {shops.map((s) => {
          const rule = rules.get(s.shopId) ?? s.deliveryRule;
          return (
            <div key={s.shopId} className="rounded-xl border border-white/10 p-3">
              <p className="text-sm font-semibold">{s.shopName}</p>
              <div className="mt-3 grid grid-cols-2 gap-2">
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
              <button onClick={() => saveRule(s.shopId)} className={`${ghostBtn} mt-3 w-full`}>
                Save rule for {s.shopName}
              </button>
            </div>
          );
        })}
      </div>
      {ruleMsg && <p className="mt-3 text-sm text-white/70">{ruleMsg}</p>}

      <p className="mt-6 font-mono text-[11px] uppercase tracking-[0.25em] text-white/60">Escalate to a person</p>
      <select className={inputCls + " mt-3"} value={selCaseId} onChange={(e) => setCaseId(Number(e.target.value))}>
        {openCases.map((c) => (
          <option key={c.invoiceId} value={c.invoiceId} className="text-black">{c.label}</option>
        ))}
      </select>
      <div className="mt-3 flex gap-2">
        <input className={inputCls} placeholder="One line for the human" value={summary} onChange={(e) => setSummary(e.target.value)} />
        <button onClick={escalate} disabled={!summary.trim()} className={`${ghostBtn} shrink-0 whitespace-nowrap`}>
          Escalate
        </button>
      </div>
      {msg && <p className="mt-3 text-sm text-white/70">{msg}</p>}

      {escalations.length > 0 && (
        <>
          <p className="mt-6 font-mono text-[11px] uppercase tracking-[0.25em] text-gold">With human review</p>
          <div className="mt-3 space-y-2">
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
