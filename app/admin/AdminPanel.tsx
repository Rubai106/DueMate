"use client";
import { useState } from "react";
// v0.16.0, P2 batch, audit J-P2-02: the input + button atoms live in
// the shared module now — this file used to carry its own copies in
// the old navy/gold tokens.
import { inputCls, goldBtn, ghostBtn, displayUsername } from "@/lib/ui";
import { csrfHeaders } from "@/lib/csrf-client";
import { ROLE_LABEL, isRole } from "@/lib/roles";
import { Avatar, Card, Chip, SectionLabel } from "../dashboard/kit";
import { FormMessage } from "../login/AuthShell";
import PasswordInput from "../login/PasswordInput";
import ResetLink from "./ResetLink";

export interface AdminUser {
  id: number;
  username: string;
  role: string;
  active: boolean;
  passwordChanged: boolean;
  created_at: string;
}

// v0.28.0: the list says who is who — your own account, active accounts,
// disabled ones — and the result of an action shows where it was taken.
export default function AdminPanel({ initialUsers, me, title = "Members" }: { initialUsers: AdminUser[]; me: string; title?: string }) {
  const [users, setUsers] = useState<AdminUser[]>(initialUsers);
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [role, setRole] = useState("staff");
  const [msg, setMsg] = useState<string | null>(null);
  const [created, setCreated] = useState<string | null>(null);
  const [rowBusy, setRowBusy] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);

  const [confirmingId, setConfirmingId] = useState<number | null>(null);
  const [reset, setReset] = useState<{ id: number; path?: string; error?: string } | null>(null);

  async function makeResetLink(user: AdminUser) {
    setRowBusy(user.id);
    const res = await fetch(`/api/users/${user.id}/reset-link`, { method: "POST", headers: csrfHeaders() }).catch(() => null);
    const data = res ? await res.json().catch(() => ({})) : { error: "Could not reach the server — check your connection and try again" };
    setRowBusy(null);
    setReset(res?.ok ? { id: user.id, path: data.path } : { id: user.id, error: data.error ?? "Could not make the link" });
  }

  async function refresh() {
    const res = await fetch("/api/users").catch(() => null);
    if (res?.ok) {
      const data = await res.json().catch(() => null);
      if (data?.users) setUsers(data.users);
    }
  }

  async function createUser() {
    setCreated(null);
    setBusy(true);
    const res = await fetch("/api/users", {
      method: "POST",
      headers: { ...csrfHeaders(), "Content-Type": "application/json" },
      body: JSON.stringify({ username, password, role }),
    }).catch(() => null);
    const data = res ? await res.json().catch(() => ({})) : { error: "Could not reach the server — check your connection and try again" };
    setBusy(false);
    if (!res?.ok) {
      setCreated(`✕ ${data.error ?? "Could not create the account"}`);
      return;
    }
    setUsername("");
    setPassword("");
    setCreated(`✓ Account created for ${data.user.username} — they must change their password on first sign-in.`);
    await refresh();
  }

  async function toggleActive(user: AdminUser) {
    // Disabling is two taps (v0.11.11, review item 6): the first tap
    // arms the button and shows what disabling does; the second tap
    // does it. The only active admin cannot be disabled at all (the
    // button is disabled and the server refuses too) — add another
    // admin first.
    if (user.active && confirmingId !== user.id) {
      setConfirmingId(user.id);
      setMsg(null);
      return;
    }
    setConfirmingId(null);
    setMsg(null);
    setRowBusy(user.id);
    const res = await fetch(`/api/users/${user.id}`, {
      method: "PATCH",
      headers: { ...csrfHeaders(), "Content-Type": "application/json" },
      body: JSON.stringify({ active: !user.active }),
    }).catch(() => null);
    const data = res ? await res.json().catch(() => ({})) : { error: "Could not reach the server — check your connection and try again" };
    setRowBusy(null);
    if (!res?.ok) {
      setMsg(`✕ ${data.error ?? "Could not change the account"}`);
      return;
    }
    // Moves between Active and Disabled at once, not after the refresh lands.
    setUsers((prev) => prev.map((u) => (u.id === user.id ? { ...u, active: data.user.active } : u)));
    setMsg(
      data.user.active
        ? `✓ ${displayUsername(data.user.username)} is enabled again.`
        : `✓ ${displayUsername(data.user.username)} is disabled and signed out everywhere.`
    );
    await refresh();
  }

  const row = (u: AdminUser) => {
    const soleAdmin = u.active && u.role === "admin" && users.filter((x) => x.active && x.role === "admin").length === 1;
    const confirming = confirmingId === u.id, self = u.username === me;
    return (
      <li key={u.id} className="py-3">
        <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
          <div className="flex min-w-0 items-center gap-3">
            <Avatar name={displayUsername(u.username)} />
            <div className="min-w-0">
              <p className="font-semibold [overflow-wrap:anywhere]">{displayUsername(u.username)}{self && <span className="ml-1.5 text-sm font-normal text-vault-muted">you</span>}</p>
              <p className="text-[0.85rem] text-vault-muted">{isRole(u.role) ? ROLE_LABEL[u.role] : u.role}</p>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {u.active && !u.passwordChanged && <Chip tone="warn">Must change password</Chip>}
            {/* The server refuses disabling your own account, so no button is offered. */}
            {!self && u.active && !confirming && <button type="button" onClick={() => makeResetLink(u)} disabled={rowBusy === u.id} aria-label={`Reset the password of ${displayUsername(u.username)}`} className={`${ghostBtn} min-h-11`}>Reset password</button>}
            {!self && (
              <button type="button" onClick={() => toggleActive(u)} disabled={soleAdmin} aria-label={`${u.active ? (confirming ? "Confirm disable" : "Disable") : "Enable"} ${displayUsername(u.username)}`}
                aria-busy={rowBusy === u.id} className={`${ghostBtn} min-h-11 ${confirming ? "border-[#b3261e] text-[#8e2318]" : ""}`}>
                {rowBusy === u.id ? "Saving…" : u.active ? (confirming ? "Confirm disable" : "Disable") : "Enable"}
              </button>
            )}
            {confirming && <button type="button" onClick={() => setConfirmingId(null)} className={`${ghostBtn} min-h-11`}>Cancel</button>}
          </div>
        </div>
        {reset?.id === u.id && <div className="mt-3">{reset.path ? <ResetLink path={reset.path} who={displayUsername(u.username)} /> : <FormMessage msg={`✕ ${reset.error}`} />}</div>}
        {soleAdmin && <p className="mt-1.5 text-xs leading-relaxed text-vault-muted sm:pl-[3.25rem]">This is the only active admin, so it cannot be disabled — add another owner first.</p>}
        {confirming && !soleAdmin && <p role="status" className="mt-1.5 text-xs leading-relaxed text-[#7a5500]">Disabling signs this account out everywhere. Their records stay. You can enable it again later.</p>}
      </li>
    );
  };
  const mine = users.filter((u) => u.username === me), active = users.filter((u) => u.active && u.username !== me), disabled = users.filter((u) => !u.active && u.username !== me);

  return (
    <Card id="members" title={title}>
      {mine.length > 0 && <><SectionLabel>Your account</SectionLabel><ul className="mb-3">{mine.map(row)}</ul></>}
      <div className={mine.length ? "border-t border-hairline pt-4" : ""}>
        <SectionLabel count={active.length}>Active</SectionLabel>
        {active.length ? <ul className="divide-y divide-hairline">{active.map(row)}</ul> : <p className="py-3 text-sm text-vault-muted">Nobody else yet. Choose Invite someone to add your first team member.</p>}
      </div>
      {disabled.length > 0 && <div className="mt-2 border-t border-hairline pt-4"><SectionLabel count={disabled.length}>Disabled</SectionLabel><ul className="divide-y divide-hairline">{disabled.map(row)}</ul></div>}
      <div className={msg ? "mb-3 mt-2" : ""}><FormMessage msg={msg} /></div>

      {/* The invitation is the normal way in; this is for someone without a
          mobile number to hand. */}
      <details className="group -mx-4 -mb-3 border-t border-hairline px-4">
        <summary className="flex min-h-12 cursor-pointer items-center text-sm font-semibold text-vault-gold hover:text-vault-goldsoft">Create an account with a temporary password</summary>
        <form className="grid gap-4 pb-5 pt-1 sm:grid-cols-2" onSubmit={(e) => { e.preventDefault(); if (!busy) void createUser(); }}>
          <label className="block text-sm font-medium">
            Username
            <input className={inputCls + " mt-1.5 font-normal"} type="text" autoComplete="off" autoCapitalize="none" spellCheck={false} value={username} onChange={(e) => setUsername(e.target.value)} />
          </label>
          <label className="block text-sm font-medium">
            Role
            <select className={inputCls + " mt-1.5 font-normal"} value={role} onChange={(e) => setRole(e.target.value)}>
              <RoleOptions />
            </select>
          </label>
          <PasswordInput label="Temporary password" autoComplete="new-password" value={password} onChange={setPassword} hint="At least 8 characters. They must change it when they first sign in." />
          <div className="sm:pt-[1.85rem]"><button type="submit" disabled={busy || !username || password.length < 8} className={`${goldBtn} min-h-11`}>{busy ? "Creating…" : "Create account"}</button></div>
          {(username || password) && (!username || password.length < 8) && (
            <p className="text-xs text-vault-muted sm:col-span-2">Enter a username and a password of at least 8 characters to create the account.</p>
          )}
          <div className={created ? "sm:col-span-2" : "hidden"}><FormMessage msg={created} /></div>
        </form>
      </details>
    </Card>
  );
}

/** The same four roles, in the same words, wherever one is chosen. */
export const ROLE_CHOICES = [
  ["staff", "Follow-up, disputes, cash"], ["accountant", "Imports, credit notes, exports"],
  ["sr", "Only the shops on their routes"], ["admin", "Everything, including this team"],
] as const;
function RoleOptions() {
  return <>{ROLE_CHOICES.map(([value, what]) => <option key={value} value={value}>{ROLE_LABEL[value]} — {what[0].toLowerCase() + what.slice(1)}</option>)}</>;
}
