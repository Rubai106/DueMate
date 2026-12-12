"use client";
import { useState } from "react";
import { inputCls, goldBtn, ghostBtn, cardCls } from "@/lib/ui";
import { csrfHeaders } from "@/lib/csrf-client";

export interface AdminInvite {
  id: number;
  mobile: string;
  role: string;
  status: "pending" | "used" | "expired";
  expiresAt: string;
  createdAt: string;
}

// Staff invites (v0.21.0): the owner invites by mobile number and
// shares the single-use link — the invitee sets their own name and
// password, so no password ever travels through the owner. The link
// is shown once, at creation; only its hash is stored server-side.
export default function InvitePanel({ initialInvites }: { initialInvites: AdminInvite[] }) {
  const [invites, setInvites] = useState<AdminInvite[]>(initialInvites);
  const [mobile, setMobile] = useState("");
  const [role, setRole] = useState("staff");
  const [link, setLink] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function refresh() {
    const res = await fetch("/api/invites").catch(() => null);
    if (res?.ok) {
      const data = await res.json().catch(() => null);
      if (data?.invites) setInvites(data.invites);
    }
  }

  async function createInvite() {
    setMsg(null);
    setLink(null);
    setBusy(true);
    const res = await fetch("/api/invites", {
      method: "POST",
      headers: { ...csrfHeaders(), "Content-Type": "application/json" },
      body: JSON.stringify({ mobile, role }),
    }).catch(() => null);
    const data = res ? await res.json().catch(() => ({})) : {};
    setBusy(false);
    if (!res?.ok) {
      setMsg(`✕ ${data.error ?? "Could not create the invite"}`);
      return;
    }
    setMobile("");
    setLink(`${window.location.origin}${data.invitePath}`);
    setMsg(`✓ Invite created for ${data.mobile}. Share this link — it works once and expires in 7 days.`);
    await refresh();
  }

  async function revoke(invite: AdminInvite) {
    setMsg(null);
    const res = await fetch(`/api/invites?id=${invite.id}`, {
      method: "DELETE",
      headers: csrfHeaders(),
    }).catch(() => null);
    const data = res ? await res.json().catch(() => ({})) : {};
    if (!res?.ok) {
      setMsg(`✕ ${data.error ?? "Could not revoke the invite"}`);
      return;
    }
    setMsg(`✓ Invite for ${invite.mobile} revoked — the link no longer works.`);
    await refresh();
  }

  const pending = invites.filter((i) => i.status === "pending");

  return (
    <div className={`${cardCls} text-left`}>
      <p className="font-mono text-[11px] uppercase tracking-[0.25em] text-white/60">Invite staff</p>
      <p className="mt-2 text-xs leading-relaxed text-white/45">
        Invite by mobile number and share the link. They set their own name and
        password — their username is their mobile number.
      </p>
      <label className="mt-4 block text-xs text-white/50">
        Mobile number
        <input
          className={inputCls + " mt-1"}
          type="tel"
          autoComplete="off"
          inputMode="tel"
          placeholder="01712345678"
          value={mobile}
          onChange={(e) => setMobile(e.target.value)}
        />
      </label>
      <label className="mt-3 block text-xs text-white/50">
        Role
        <select
          className={inputCls + " mt-1"}
          value={role}
          onChange={(e) => setRole(e.target.value)}
        >
          <option value="staff" className="text-black">Staff — disputes, calls, deliveries, bKash</option>
            <option value="accountant" className="text-black">Accountant — imports, payments, credit notes, exports</option>
            <option value="sr" className="text-black">SR (field) — only the shops on their routes</option>
          <option value="admin" className="text-black">Admin — staff plus manage accounts</option>
        </select>
      </label>
      <button
        onClick={createInvite}
        disabled={busy || mobile.trim().length < 11}
        className={`${goldBtn} mt-4 w-full`}
      >
        Create invite link
      </button>
      {link && (
        <p className="mt-3 break-all rounded-xl border border-[rgba(233,185,73,0.4)] bg-[rgba(233,185,73,0.08)] px-4 py-3 text-sm text-white/85">
          {link}
        </p>
      )}
      {pending.length > 0 && (
        <div className="mt-4 space-y-2">
          {pending.map((invite) => (
            <div
              key={invite.id}
              className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[rgba(169,178,204,0.18)] px-4 py-3"
            >
              <div className="text-sm">
                <b>{invite.mobile}</b>{" "}
                <span className="text-white/50">· {invite.role} · pending</span>{" "}
                <span className="text-white/50">
                  · expires {new Date(invite.expiresAt).toLocaleDateString("en-GB", { day: "numeric", month: "short" })}
                </span>
              </div>
              <button onClick={() => revoke(invite)} className={ghostBtn}>
                Revoke
              </button>
            </div>
          ))}
        </div>
      )}
      {msg && <p className="mt-3 text-sm text-white/70">{msg}</p>}
    </div>
  );
}
