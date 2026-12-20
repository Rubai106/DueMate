"use client";
import { useState } from "react";
// v0.16.0, P2 batch, audit J-P2-02: the input + button atoms live in
// the shared module now — this file used to carry its own copies in
// the old navy/gold tokens.
import { inputCls, goldBtn, ghostBtn, cardCls, displayUsername } from "@/lib/ui";
import { csrfHeaders } from "@/lib/csrf-client";

export interface AdminUser {
  id: number;
  username: string;
  role: string;
  active: boolean;
  passwordChanged: boolean;
  created_at: string;
}

export default function AdminPanel({ initialUsers }: { initialUsers: AdminUser[] }) {
  const [users, setUsers] = useState<AdminUser[]>(initialUsers);
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [role, setRole] = useState("staff");
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const [confirmingId, setConfirmingId] = useState<number | null>(null);

  async function refresh() {
    const res = await fetch("/api/users").catch(() => null);
    if (res?.ok) {
      const data = await res.json().catch(() => null);
      if (data?.users) setUsers(data.users);
    }
  }

  async function createUser() {
    setMsg(null);
    setBusy(true);
    const res = await fetch("/api/users", {
      method: "POST",
      headers: { ...csrfHeaders(), "Content-Type": "application/json" },
      body: JSON.stringify({ username, password, role }),
    });
    const data = await res.json().catch(() => ({}));
    setBusy(false);
    if (!res.ok) {
      setMsg(`✕ ${data.error ?? "Could not create the account"}`);
      return;
    }
    setUsername("");
    setPassword("");
    setMsg(`✓ Account created for ${data.user.username} — they must change their password on first sign-in.`);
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
    const res = await fetch(`/api/users/${user.id}`, {
      method: "PATCH",
      headers: { ...csrfHeaders(), "Content-Type": "application/json" },
      body: JSON.stringify({ active: !user.active }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      setMsg(`✕ ${data.error ?? "Could not change the account"}`);
      return;
    }
    setMsg(
      data.user.active
        ? `✓ ${displayUsername(data.user.username)} is enabled again.`
        : `✓ ${displayUsername(data.user.username)} is disabled and signed out everywhere.`
    );
    await refresh();
  }

  return (
    <div className="space-y-6">
      <div className={`${cardCls} text-left`}>
        <p className="font-mono text-[11px] uppercase tracking-[0.25em] text-vault-muted">Staff accounts</p>
        <div className="mt-3 space-y-2">
          {users.map((u) => {
            const soleAdmin =
              u.active &&
              u.role === "admin" &&
              users.filter((x) => x.active && x.role === "admin").length === 1;
            const confirming = confirmingId === u.id;
            return (
              <div key={u.id} className="rounded-xl border border-hairline px-4 py-3">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="text-sm">
                    <b>{displayUsername(u.username)}</b>{" "}
                    <span className="text-vault-muted">· {u.role}</span>{" "}
                    <span className={u.active ? "text-accent" : "text-[#b3261e]"}>
                      · {u.active ? "enabled" : "disabled"}
                    </span>{" "}
                    <span className="text-vault-muted">
                      · {u.passwordChanged ? "password set" : "must change password"}
                    </span>
                  </div>
                  <button onClick={() => toggleActive(u)} disabled={soleAdmin}
                    title={soleAdmin ? "The only active admin cannot be disabled — add another admin first" : undefined}
                    className={ghostBtn + (soleAdmin ? " cursor-not-allowed opacity-50" : "")}>
                    {u.active ? (confirming ? "Confirm disable" : "Disable") : "Enable"}
                  </button>
                </div>
                {soleAdmin && (
                  <p className="mt-2 text-xs leading-relaxed text-[#7a5500]">
                    This is the only active admin, so it cannot be disabled — add another admin first, or nobody could manage accounts.
                  </p>
                )}
                {confirming && !soleAdmin && (
                  <p className="mt-2 text-xs leading-relaxed text-[#7a5500]">
                    Disabling signs this account out everywhere. Tap “Confirm disable” again to do it.
                  </p>
                )}
              </div>
            );
          })}
          {users.length === 0 && (
            <p className="text-sm text-vault-muted">No staff accounts yet.</p>
          )}
        </div>
        {msg && <p className="mt-3 text-sm text-vault-muted">{msg}</p>}
      </div>

      <div className={`${cardCls} text-left`}>
        <p className="font-mono text-[11px] uppercase tracking-[0.25em] text-vault-muted">Create an account</p>
        <p className="mt-2 text-xs leading-relaxed text-vault-muted">
          New accounts must change their password on first sign-in before any staff feature works.
        </p>
        <label className="mt-4 block text-xs text-vault-muted">
          Username
          <input
            className={inputCls + " mt-1"}
            type="text"
            autoComplete="off"
            value={username}
            onChange={(e) => setUsername(e.target.value)}
          />
        </label>
        <label className="mt-3 block text-xs text-vault-muted">
          Password (at least 8 characters)
          <input
            className={inputCls + " mt-1"}
            type="password"
            autoComplete="new-password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
        </label>
        <label className="mt-3 block text-xs text-vault-muted">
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
          onClick={createUser}
          disabled={busy || !username || password.length < 8}
          className={`${goldBtn} mt-4 w-full`}
        >
          Create account
        </button>
        {(!username || password.length < 8) && (
          <p className="mt-2 text-xs leading-relaxed text-vault-muted">
            Enter a username and a password of at least 8 characters to create the account.
          </p>
        )}
      </div>
    </div>
  );
}
