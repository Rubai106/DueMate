"use client";
import { useEffect, useState } from "react";

const inputCls =
  "w-full rounded-lg bg-white/5 border border-white/15 px-3 py-2 text-sm text-white placeholder:text-white/35 focus:outline-none focus:border-gold";
const goldBtn =
  "rounded-lg bg-gold px-5 py-2.5 text-sm font-bold text-[#231600] transition-colors hover:bg-gold-soft disabled:cursor-not-allowed disabled:bg-white/10 disabled:text-white/40";
const ghostBtn =
  "rounded-lg border border-white/20 px-4 py-2 text-sm font-semibold text-white/80 transition-colors hover:border-gold hover:text-white";

interface Me {
  loggedIn: boolean;
  username?: string;
  role?: string;
  mustChangePassword?: boolean;
  usersExist?: boolean;
}

export default function LoginPage() {
  const [me, setMe] = useState<Me | null>(null);
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // v0.12.1, post-§16 owner-approved batch (audit J-P0-02): demo
  // entry — offered only when the server says so (demo seed flag on,
  // demo account active, database exactly the demo seed). The button
  // never appears on a real production deploy.
  const [demo, setDemo] = useState<{ available: boolean; username?: string } | null>(null);
  const [demoBusy, setDemoBusy] = useState(false);

  async function refreshMe() {
    const res = await fetch("/api/auth/me").catch(() => null);
    if (res) setMe(await res.json().catch(() => ({ loggedIn: false })));
  }

  async function refreshDemo() {
    const res = await fetch("/api/auth/demo").catch(() => null);
    if (res) setDemo(await res.json().catch(() => ({ available: false })));
    else setDemo({ available: false });
  }

  useEffect(() => {
    refreshMe();
    refreshDemo();
  }, []);

  async function enterDemo() {
    setMsg(null);
    setDemoBusy(true);
    const res = await fetch("/api/auth/demo", { method: "POST" }).catch(() => null);
    if (!res || !res.ok) {
      setMsg("✕ The demo is not available on this deploy.");
      setDemoBusy(false);
      return;
    }
    window.location.href = "/dashboard";
  }

  async function login() {
    setMsg(null);
    setBusy(true);
    const res = await fetch("/api/auth/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ username, password }),
    });
    const data = await res.json().catch(() => ({}));
    setBusy(false);
    if (!res.ok) {
      setMsg(`✕ ${data.error ?? "Sign-in failed"}`);
      return;
    }
    setPassword("");
    setMe({
      loggedIn: true,
      username: data.username,
      role: data.role,
      mustChangePassword: data.mustChangePassword,
      usersExist: true,
    });
  }

  async function changePassword() {
    setMsg(null);
    setBusy(true);
    const res = await fetch("/api/auth/change-password", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ currentPassword, newPassword }),
    });
    const data = await res.json().catch(() => ({}));
    setBusy(false);
    if (!res.ok) {
      setMsg(`✕ ${data.error ?? "Password change failed"}`);
      return;
    }
    setCurrentPassword("");
    setNewPassword("");
    setMsg("✓ Password changed — you are signed in.");
    await refreshMe();
  }

  async function logout() {
    await fetch("/api/auth/logout", { method: "POST" }).catch(() => {});
    setMe({ loggedIn: false });
    setMsg(null);
  }

  return (
    <main className="relative z-10 mx-auto max-w-md px-5 pb-24 pt-16 text-center">
      <p className="font-mono text-[11px] uppercase tracking-[0.3em] text-gold">DueMate · Staff sign in</p>
      <h1 className="mt-4 font-display text-4xl font-black sm:text-5xl">
        Staff{" "}sign in.
      </h1>

      <div className="mt-8 rounded-3xl border border-white/12 bg-navy-900/70 p-6 text-left shadow-[0_30px_60px_-30px_rgba(0,0,0,0.8)] backdrop-blur-md">
        {me === null ? (
          <p className="text-sm text-white/60">Checking who is signed in…</p>
        ) : me.loggedIn && me.mustChangePassword ? (
          <>
            <p className="rounded-xl border border-amber-400/40 bg-amber-400/10 px-4 py-2.5 text-sm text-amber-200">
              Signed in as{" "}<b>{me.username}</b> — change your password to continue.
              Staff features stay locked until then.
            </p>
            <label className="mt-4 block text-xs text-white/50">
              Current password
              <input
                className={inputCls + " mt-1"}
                type="password"
                autoComplete="current-password"
                value={currentPassword}
                onChange={(e) => setCurrentPassword(e.target.value)}
              />
            </label>
            <label className="mt-3 block text-xs text-white/50">
              New password (at least 8 characters)
              <input
                className={inputCls + " mt-1"}
                type="password"
                autoComplete="new-password"
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                onKeyDown={(e) => e.key === "Enter" && changePassword()}
              />
            </label>
            <button
              onClick={changePassword}
              disabled={busy || !currentPassword || newPassword.length < 8}
              className={`${goldBtn} mt-4 w-full`}
            >
              Change password and continue
            </button>
            <button onClick={logout} className={`${ghostBtn} mt-2 w-full`}>
              Sign out
            </button>
          </>
        ) : me.loggedIn ? (
          <>
            <p className="rounded-xl border border-emerald-400/40 bg-emerald-400/10 px-4 py-2.5 text-sm text-emerald-200">
              ✓ Signed in as{" "}<b>{me.username}</b> ({me.role}).
            </p>
            <div className="mt-4 flex flex-col gap-2">
              <a href="/dashboard" className={`${goldBtn} text-center`}>
                Go to the dashboard
              </a>
              {me.role === "admin" && (
                <a href="/admin" className={`${ghostBtn} text-center`}>
                  Staff admin — manage accounts
                </a>
              )}
              <button onClick={logout} className={ghostBtn}>
                Sign out
              </button>
            </div>
          </>
        ) : (
          <>
            {me.usersExist === false && (
              <p className="rounded-xl border border-amber-400/40 bg-amber-400/10 px-4 py-2.5 text-sm text-amber-200">
                No administrator exists yet — nobody can sign in. The deployer
                must set <b>DUEMATE_ADMIN_PASSWORD</b> and re-run the seed
                to create the first admin account.
              </p>
            )}
            <p className="mt-4 text-sm leading-relaxed text-white/60">
              Staff accounts only — retailers do not need to sign in.
              First sign-in uses the admin account the deployer created;
              you will be asked to change its password.
            </p>
            <label className="mt-4 block text-xs text-white/50">
              Username
              <input
                className={inputCls + " mt-1"}
                type="text"
                autoComplete="username"
                value={username}
                onChange={(e) => setUsername(e.target.value)}
              />
            </label>
            <label className="mt-3 block text-xs text-white/50">
              Password
              <input
                className={inputCls + " mt-1"}
                type="password"
                autoComplete="current-password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                onKeyDown={(e) => e.key === "Enter" && login()}
              />
            </label>
            <button
              onClick={login}
              disabled={busy || !username || !password}
              className={`${goldBtn} mt-4 w-full`}
            >
              Sign in
            </button>
            {demo?.available && (
              <>
                <button
                  onClick={enterDemo}
                  disabled={demoBusy || busy}
                  className={`${goldBtn} mt-3 w-full`}
                >
                  Explore the demo as {demo.username ?? "demo-staff-d1"}
                </button>
                <p className="mt-2 text-xs leading-relaxed text-white/50">
                  Seeded demo shops only — no password needed. This button
                  appears only on demo deploys.
                </p>
              </>
            )}
          </>
        )}
        {msg && <p className="mt-3 text-sm text-white/70">{msg}</p>}
      </div>
    </main>
  );
}
