"use client";
import { useState, useTransition, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { csrfHeaders } from "@/lib/csrf-client";
import { inputCls, ghostBtn, goldBtn } from "@/lib/ui";
import { isUsableBDPhone } from "../lib/phones.ts";

// v0.25.0 — edit a retailer's contact details from their profile. Each form
// calls an existing, audited route; nothing here grants permission by a
// staff switch — permission is recorded only as the retailer's own words.
// v0.28.0: a list of actions; each form opens under the action it belongs to,
// and an error appears beside its Save button.
const PREF: [string, string][] = [["", "Not chosen yet"], ["phone", "Phone call"], ["in_person", "In person / SR visit"], ["retailer_link", "Bill link"], ["whatsapp", "WhatsApp message"]];

export default function RetailerContact({ shopId, name, phone, preferred, note, address, role, permission }: {
  shopId: number; name: string; phone: string; preferred: string | null; note: string | null; address: string | null; role: string;
  permission: "allowed" | "withdrawn" | "none";
}) {
  const [open, setOpen] = useState<"" | "pref" | "address" | "name" | "phone" | "permission">("");
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const router = useRouter();
  // SettlementBlocks pattern: refresh is async, so keep the form busy
  // until the refreshed profile (totals, permission) lands.
  const [refreshing, startRefresh] = useTransition();
  async function send(url: string, method: string, body: unknown, ok: string) {
    setBusy(true); setMsg(null);
    try {
      const r = await fetch(url, { method, headers: { ...csrfHeaders(), "Content-Type": "application/json" }, body: JSON.stringify(body) });
      const b = await r.json().catch(() => ({}));
      if (!r.ok) { setMsg({ ok: false, text: b.error || "Not saved." }); return; }
      setMsg({ ok: true, text: ok }); setOpen(""); startRefresh(() => router.refresh());
    } catch { setMsg({ ok: false, text: "Not saved — check the connection and try again." }); } finally { setBusy(false); }
  }
  const saving = busy || refreshing;
  const actions = (label: string) => (
    <>
      {msg && !msg.ok && <p role="alert" className="text-sm text-[#b3261e]">{msg.text}</p>}
      <div className="flex flex-wrap gap-2"><button className={goldBtn} disabled={saving}>{saving ? "Saving…" : label}</button><button type="button" className={ghostBtn} onClick={() => { setOpen(""); setMsg(null); }}>Cancel</button></div>
    </>
  );
  const row = (k: Exclude<typeof open, "">, label: string, form: ReactNode) => (
    <li>
      <button type="button" className="flex min-h-11 w-full items-center justify-between gap-3 rounded text-left text-sm font-semibold text-vault-gold hover:text-vault-goldsoft focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-vault-gold" aria-expanded={open === k}
        onClick={() => { setOpen(open === k ? "" : k); setMsg(null); }}>{label}<span aria-hidden="true" className={`transition-transform ${open === k ? "rotate-90" : ""}`}>›</span></button>
      {open === k && form}
    </li>
  );
  const formCls = "grid gap-3 pb-4 pt-1 sm:max-w-md", field = "block text-sm font-medium", inputMore = " mt-1 min-h-11 font-normal";
  return (
    <div className="mt-3 border-t border-hairline">
      {msg?.ok && !refreshing && <p role="status" className="mt-3 rounded-lg border border-[#bcdcc4] bg-[#eef7f0] px-3 py-2 text-sm text-[#1d5b2c]">{msg.text}</p>}
      <ul className="-mb-3 divide-y divide-hairline">
        {row("pref", "Change contact preference", (
          <form className={formCls} onSubmit={(e) => { e.preventDefault(); const f = new FormData(e.currentTarget);
            send(`/api/shops/${shopId}/details`, "POST", { preferredContact: f.get("pref"), contactNote: f.get("note") }, "Contact preference saved."); }}>
            <label className={field}>Prefers<select name="pref" defaultValue={preferred ?? ""} className={inputCls + inputMore}>{PREF.map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></label>
            <label className={field}>Note (e.g. best time to call)<input name="note" defaultValue={note ?? ""} maxLength={300} className={inputCls + inputMore} /></label>
            {actions("Save")}
          </form>
        ))}
        {row("address", address ? "Change address" : "Add address", (
          <form className={formCls} onSubmit={(e) => { e.preventDefault(); send(`/api/shops/${shopId}/details`, "POST", { address: new FormData(e.currentTarget).get("address") }, "Address saved."); }}>
            <label className={field}>Address<input name="address" defaultValue={address ?? ""} maxLength={300} placeholder="e.g. 12 Bazar Road, Savar" className={inputCls + inputMore} /></label>
            {actions("Save")}
          </form>
        ))}
        {(role === "admin" || role === "accountant") && row("name", "Rename", (
          <form className={formCls} onSubmit={(e) => { e.preventDefault();
            send(`/api/shops/${shopId}/details`, "POST", { name: new FormData(e.currentTarget).get("name") }, "Name changed. The old name is kept in the change history."); }}>
            <label className={field}>Retailer name<input name="name" defaultValue={name} minLength={2} maxLength={120} required className={inputCls + inputMore} /></label>
            {actions("Save")}
          </form>
        ))}
        {role === "admin" && row("phone", phone ? "Correct phone number" : "Add phone number", (
          <form className={formCls} onSubmit={(e) => { e.preventDefault(); const f = new FormData(e.currentTarget);
            // Same rule as the server, said in plain words before the round trip.
            if (!isUsableBDPhone(String(f.get("phone") ?? ""))) { setMsg({ ok: false, text: "Enter a Bangladeshi mobile number, like 01712345678." }); return; }
            send("/api/shops", "PATCH", { shopId, phone: f.get("phone"), previousPhone: phone, reason: f.get("reason") }, "Phone number saved. This does not give permission to call."); }}>
            <label className={field}>Mobile number<input name="phone" inputMode="tel" defaultValue={phone} placeholder="01XXXXXXXXX" required className={inputCls + inputMore} /></label>
            <label className={field}>Why the change (kept on record)<input name="reason" minLength={4} maxLength={500} required className={inputCls + inputMore} /></label>
            {actions("Save number")}
          </form>
        ))}
        {permission !== "allowed" && row("permission", "Retailer gave permission to call", (
          <form className={formCls} onSubmit={(e) => { e.preventDefault(); const f = new FormData(e.currentTarget);
            send("/api/permissions", "POST", { shopId, allowed: true, attestedChannel: f.get("channel"), evidence: f.get("evidence") }, "Recorded as permission the retailer gave, attested by you."); }}>
            <p className="text-sm text-vault-muted">Only if the retailer told you themselves that you may call them about their bills. You are recorded as the person who heard it. The retailer can also say yes or no on their own bill link.</p>
            <label className={field}>Where did they say it?<select name="channel" className={inputCls + inputMore} required>
              <option value="retailer-in-person">In person</option><option value="retailer-phone">On a call they made to us</option></select></label>
            <label className={field}>What they said, and when (8–500 characters)<input name="evidence" minLength={8} maxLength={500} required className={inputCls + inputMore} /></label>
            {actions("Record permission")}
          </form>
        ))}
      </ul>
    </div>
  );
}
