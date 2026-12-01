"use client";
import { useState } from "react";

const inputCls =
  "w-full rounded-lg bg-white/5 border border-white/15 px-3 py-2 text-sm text-white placeholder:text-white/35 focus:outline-none focus:border-gold";
const ghostBtn =
  "rounded-lg border border-white/20 px-4 py-2 text-sm font-semibold text-white/80 transition-colors hover:border-gold hover:text-white disabled:cursor-not-allowed disabled:border-white/10 disabled:text-white/40";
const goldBtn =
  "rounded-lg bg-gold px-5 py-2.5 text-sm font-bold text-[#231600] transition-colors hover:bg-gold-soft disabled:cursor-not-allowed disabled:bg-white/10 disabled:text-white/40";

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
      headers: { "Content-Type": "application/json" },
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
    // does it. Disabling a lone admin is warned, not blocked — the
    // owner may still do it, knowingly.
    if (user.active && confirmingId !== user.id) {
      setConfirmingId(user.id);
      setMsg(null);
      return;
    }
    setConfirmingId(null);
    setMsg(null);
    const res = await fetch(`/api/users/${user.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ active: !user.active }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      setMsg(`✕ ${data.error ?? "Could not change the account"}`);
      return;
    }
    setMsg(
      data.user.active
        ? `✓ ${data.user.username} is enabled again.`
        : `✓ ${data.user.username} is disabled and signed out everywhere.`
    );
    await refresh();
  }

  return (
    <div className="space-y-6">
      <div className="rounded-3xl border border-white/12 bg-navy-900/70 p-6 text-left backdrop-blur-md">
        <p className="font-mono text-[11px] uppercase tracking-[0.25em] text-white/60">Staff accounts</p>
        <div className="mt-3 space-y-2">
          {users.map((u) => {
            const soleAdmin =
              u.active &&
              u.role === "admin" &&
              users.filter((x) => x.active && x.role === "admin").length === 1;
            const confirming = confirmingId === u.id;
            return (
              <div key={u.id} className="rounded-xl border border-white/10 px-4 py-3">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="text-sm">
                    <b>{u.username}</b>{" "}
                    <span className="text-white/50">· {u.role}</span>{" "}
                    <span className={u.active ? "text-emerald-300" : "text-red-300"}>
                      · {u.active ? "enabled" : "disabled"}
                    </span>{" "}
                    <span className="text-white/50">
                      · {u.passwordChanged ? "password set" : "must change password"}
                    </span>
                  </div>
                  <button onClick={() => toggleActive(u)} className={ghostBtn}>
                    {u.active ? (confirming ? "Confirm disable" : "Disable") : "Enable"}
                  </button>
                </div>
                {confirming && (
                  <p className="mt-2 text-xs leading-relaxed text-amber-200">
                    {soleAdmin
                      ? "This is the only active admin — disabling it leaves nobody able to manage accounts. Tap “Confirm disable” again to do it anyway."
                      : "Disabling signs this account out everywhere. Tap “Confirm disable” again to do it."}
                  </p>
                )}
              </div>
            );
          })}
          {users.length === 0 && (
            <p className="text-sm text-white/60">No staff accounts yet.</p>
          )}
        </div>
        {msg && <p className="mt-3 text-sm text-white/70">{msg}</p>}
      </div>

      <div className="rounded-3xl border border-white/12 bg-navy-900/70 p-6 text-left backdrop-blur-md">
        <p className="font-mono text-[11px] uppercase tracking-[0.25em] text-white/60">Create an account</p>
        <p className="mt-2 text-xs leading-relaxed text-white/45">
          New accounts must change their password on first sign-in before any staff feature works.
        </p>
        <label className="mt-4 block text-xs text-white/50">
          Username
          <input
            className={inputCls + " mt-1"}
            type="text"
            autoComplete="off"
            value={username}
            onChange={(e) => setUsername(e.target.value)}
          />
        </label>
        <label className="mt-3 block text-xs text-white/50">
          Password (at least 8 characters)
          <input
            className={inputCls + " mt-1"}
            type="password"
            autoComplete="new-password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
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
          <p className="mt-2 text-xs leading-relaxed text-white/50">
            Enter a username and a password of at least 8 characters to create the account.
          </p>
        )}
      </div>
    </div>
  );
}
