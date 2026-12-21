"use client";
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { csrfHeaders } from "@/lib/csrf-client";
import { inputCls, ghostBtn, goldBtn } from "@/lib/ui";

// v0.25.0 — edit a retailer's contact details from their profile. Each form
// calls an existing, audited route; nothing here grants permission by a
// staff switch — permission is recorded only as the retailer's own words.
const PREF: [string, string][] = [["", "Not recorded"], ["phone", "Phone call"], ["in_person", "In person / SR visit"], ["retailer_link", "Bill link"], ["whatsapp", "WhatsApp message"]];

export default function RetailerContact({ shopId, name, phone, preferred, note, role, permission }: {
  shopId: number; name: string; phone: string; preferred: string | null; note: string | null; role: string;
  permission: "allowed" | "withdrawn" | "none";
}) {
  const [open, setOpen] = useState<"" | "pref" | "name" | "phone" | "permission">("");
  const [msg, setMsg] = useState("");
  const [busy, setBusy] = useState(false);
  const router = useRouter();
  // SettlementBlocks pattern: refresh is async, so keep the form busy
  // until the refreshed profile (totals, permission) lands.
  const [refreshing, startRefresh] = useTransition();
  async function send(url: string, method: string, body: unknown, ok: string) {
    setBusy(true); setMsg("");
    try {
      const r = await fetch(url, { method, headers: { ...csrfHeaders(), "Content-Type": "application/json" }, body: JSON.stringify(body) });
      const b = await r.json().catch(() => ({}));
      if (!r.ok) { setMsg(b.error || "Not saved."); return; }
      setMsg(ok); setOpen(""); startRefresh(() => router.refresh());
    } catch { setMsg("Not saved — check the connection and try again."); } finally { setBusy(false); }
  }
  const btn = (k: typeof open, label: string) => (
    <button type="button" className="min-h-11 text-sm font-semibold text-vault-gold hover:text-vault-goldsoft" aria-expanded={open === k} onClick={() => { setOpen(open === k ? "" : k); setMsg(""); }}>{label}</button>
  );
  return (
    <div className="mt-2">
      <div className="flex flex-wrap gap-x-4">
        {btn("pref", "Change contact preference")}
        {(role === "admin" || role === "accountant") && btn("name", "Rename")}
        {role === "admin" && btn("phone", phone ? "Correct phone number" : "Add phone number")}
        {permission !== "allowed" && btn("permission", "Retailer gave permission to call")}
      </div>
      {msg && <p role="status" className="mt-1 text-sm">{msg}</p>}
      {open === "pref" && (
        <form className="mt-2 grid gap-2 rounded-md border border-hairline p-3 sm:max-w-md" onSubmit={(e) => { e.preventDefault(); const f = new FormData(e.currentTarget);
          send(`/api/shops/${shopId}/details`, "POST", { preferredContact: f.get("pref"), contactNote: f.get("note") }, "Contact preference saved."); }}>
          <label className="text-sm">Prefers<select name="pref" defaultValue={preferred ?? ""} className={inputCls}>{PREF.map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></label>
          <label className="text-sm">Note (e.g. best time to call)<input name="note" defaultValue={note ?? ""} maxLength={300} className={inputCls} /></label>
          <div><button className={goldBtn} disabled={busy || refreshing}>Save</button></div>
        </form>
      )}
      {open === "name" && (
        <form className="mt-2 grid gap-2 rounded-md border border-hairline p-3 sm:max-w-md" onSubmit={(e) => { e.preventDefault();
          send(`/api/shops/${shopId}/details`, "POST", { name: new FormData(e.currentTarget).get("name") }, "Name changed. The old name is kept in the change history."); }}>
          <label className="text-sm">Retailer name<input name="name" defaultValue={name} minLength={2} maxLength={120} required className={inputCls} /></label>
          <div><button className={goldBtn} disabled={busy || refreshing}>Save</button></div>
        </form>
      )}
      {open === "phone" && (
        <form className="mt-2 grid gap-2 rounded-md border border-hairline p-3 sm:max-w-md" onSubmit={(e) => { e.preventDefault(); const f = new FormData(e.currentTarget);
          send("/api/shops", "PATCH", { shopId, phone: f.get("phone"), previousPhone: phone, reason: f.get("reason") }, "Phone number saved. This does not give permission to call."); }}>
          <label className="text-sm">Mobile number<input name="phone" inputMode="tel" defaultValue={phone} placeholder="01XXXXXXXXX" required className={inputCls} /></label>
          <label className="text-sm">Why the change (kept on record)<input name="reason" minLength={4} maxLength={500} required className={inputCls} /></label>
          <div><button className={goldBtn} disabled={busy || refreshing}>Save number</button></div>
        </form>
      )}
      {open === "permission" && (
        <form className="mt-2 grid gap-2 rounded-md border border-hairline p-3 sm:max-w-md" onSubmit={(e) => { e.preventDefault(); const f = new FormData(e.currentTarget);
          send("/api/permissions", "POST", { shopId, allowed: true, attestedChannel: f.get("channel"), evidence: f.get("evidence") }, "Recorded as permission the retailer gave, attested by you."); }}>
          <p className="text-sm text-vault-muted">Only if the retailer told you themselves that you may call them about their bills. You are recorded as the person who heard it. The retailer can also say yes or no on their own bill link.</p>
          <label className="text-sm">Where did they say it?<select name="channel" className={inputCls} required>
            <option value="retailer-in-person">In person</option><option value="retailer-phone">On a call they made to us</option></select></label>
          <label className="text-sm">What they said, and when (8–500 characters)<input name="evidence" minLength={8} maxLength={500} required className={inputCls} /></label>
          <div><button className={goldBtn} disabled={busy || refreshing}>Record permission</button> <button type="button" className={ghostBtn} onClick={() => setOpen("")}>Cancel</button></div>
        </form>
      )}
    </div>
  );
}
