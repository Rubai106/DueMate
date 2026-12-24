"use client";
import { useState } from "react";
import { inputCls, goldBtn, ghostBtn } from "@/lib/ui";
import { csrfHeaders } from "@/lib/csrf-client";
import { dhakaTodayISO, formatDateBD } from "@/lib/dates";
import { ROLE_LABEL, isRole } from "@/lib/roles";
import { Chip, SectionLabel, primaryBtn } from "../dashboard/kit";
import SideSheet, { OpenSheet } from "../dashboard/SideSheet";
import { FormMessage } from "../login/AuthShell";
import { ROLE_CHOICES } from "./AdminPanel";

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
// The form opens over the page; people who have not joined yet stay listed on
// it. `button` is off where the page has its own "Invite someone".
export default function InvitePanel({ initialInvites, button = true }: { initialInvites: AdminInvite[]; button?: boolean }) {
  const [invites, setInvites] = useState<AdminInvite[]>(initialInvites);
  const [mobile, setMobile] = useState("");
  const [role, setRole] = useState("staff");
  const [link, setLink] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);
  const [revoking, setRevoking] = useState<number | null>(null);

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
    setCopied(false);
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
    setMsg(`✓ Invite created for ${data.mobile}. Copy the link now — it is shown only once.`);
    await refresh();
  }

  async function revoke(invite: AdminInvite) {
    setMsg(null);
    setRevoking(invite.id);
    const res = await fetch(`/api/invites?id=${invite.id}`, {
      method: "DELETE",
      headers: csrfHeaders(),
    }).catch(() => null);
    const data = res ? await res.json().catch(() => ({})) : {};
    setRevoking(null);
    if (!res?.ok) {
      setMsg(`✕ ${data.error ?? "Could not revoke the invite"}`);
      return;
    }
    // Hidden at once, not after the refresh lands — and the created
    // link box goes too, so a revoked link is never left on screen
    // looking shareable.
    setInvites((prev) => prev.filter((i) => i.id !== invite.id));
    setLink(null);
    setMsg(`✓ Invite for ${invite.mobile} revoked — the link no longer works.`);
    await refresh();
  }

  // Only pending invites are listed: used, expired and revoked ones
  // never show as live invites.
  const pending = invites.filter((i) => i.status === "pending");

  const short = mobile.trim().length < 11;

  async function copy() {
    if (!link) return;
    try { await navigator.clipboard.writeText(link); setCopied(true); }
    // No clipboard access (http, or refused): select the text to copy by hand.
    catch { (document.getElementById("invite-link") as HTMLInputElement | null)?.select(); }
  }

  const label = (r: string) => (isRole(r) ? ROLE_LABEL[r] : r);

  return (
    <section id="invitations" aria-label="Invitations" className={button || pending.length || msg ? "" : "contents"}>
      {button && <OpenSheet event="duemate:invite" className={`${primaryBtn} w-full`}>Invite someone</OpenSheet>}
      {pending.length > 0 && (
        <div className={button ? "mt-5" : ""}>
          <SectionLabel count={pending.length}>Invited, not joined yet</SectionLabel>
          <ul className="mt-2 divide-y divide-[#f0dfae] rounded-2xl border border-[#f0dfae] bg-[#fffbef] px-4">
            {pending.map((invite) => (
              <li key={invite.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
                <div className="min-w-0">
                  <p className="font-semibold tabular-nums">{invite.mobile}</p>
                  <p className="mt-0.5 text-[0.85rem] text-vault-muted">{label(invite.role)} · link works until {formatDateBD(dhakaTodayISO(new Date(invite.expiresAt)))}</p>
                </div>
                <div className="flex items-center gap-3"><Chip tone="warn">Waiting</Chip>
                  <button type="button" onClick={() => revoke(invite)} disabled={revoking === invite.id} aria-label={`Revoke the invite for ${invite.mobile}`} className={`${ghostBtn} min-h-11 shrink-0`}>{revoking === invite.id ? "Revoking…" : "Revoke"}</button></div>
              </li>
            ))}
          </ul>
        </div>
      )}
      {msg && !link && <div className="mt-3"><FormMessage msg={msg} /></div>}
      <SideSheet id="invite" title="Invite someone" openOn="duemate:invite">
        <form className="grid gap-5" onSubmit={(e) => { e.preventDefault(); if (!busy && !short) void createInvite(); }}>
          <label className="block text-sm font-medium">
            Mobile number
            <input className={inputCls + " mt-1.5 font-normal"} type="tel" autoComplete="off" inputMode="tel" placeholder="01712345678" value={mobile} onChange={(e) => setMobile(e.target.value)} />
          </label>
          <fieldset>
            <legend className="text-sm font-medium">Role</legend>
            <div className="mt-1.5 grid gap-2">
              {ROLE_CHOICES.map(([value, what]) => (
                <label key={value} className={`flex min-h-[3.75rem] cursor-pointer items-center gap-3 rounded-xl border px-3.5 py-2.5 focus-within:ring-2 focus-within:ring-vault-gold ${role === value ? "border-vault-gold bg-[#eef8f2]" : "border-hairline hover:border-vault-gold"}`}>
                  <input type="radio" name="invite-role" className="h-4 w-4 shrink-0 accent-vault-gold" value={value} checked={role === value} onChange={() => setRole(value)} />
                  <span><span className="block font-semibold">{label(value)}</span><span className="block text-[0.85rem] text-vault-muted">{what}</span></span>
                </label>
              ))}
            </div>
          </fieldset>
          <button type="submit" disabled={busy || short} className={`${goldBtn} min-h-11 w-full`}>{busy ? "Creating…" : "Create invite link"}</button>
          {!busy && short && mobile.trim() !== "" && (
            <p className="-mt-2 text-xs text-vault-muted">Enter the full 11-digit mobile number first. The invite is tied to that number.</p>
          )}
        </form>
        {msg && <div className="mt-4"><FormMessage msg={msg} /></div>}
        {link && (
          <div className="mt-3">
            <label className="block text-sm font-medium" htmlFor="invite-link">Invite link</label>
            <div className="mt-1.5 flex gap-2">
              <input id="invite-link" readOnly className={inputCls + " text-vault-muted"} value={link} onFocus={(e) => e.target.select()} />
              <button type="button" onClick={copy} className={`${ghostBtn} min-h-11 shrink-0`}>{copied ? "Copied" : "Copy link"}</button>
            </div>
            <span role="status" className="sr-only">{copied ? "Invite link copied" : ""}</span>
          </div>
        )}
        <p className="mt-5 border-t border-hairline pt-3 text-sm leading-relaxed text-vault-muted">Send the link yourself. It works once, for 7 days. They choose their own name and password.</p>
      </SideSheet>
    </section>
  );
}
