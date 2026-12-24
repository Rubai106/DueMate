"use client";

// v0.21.3 (R4): rendered per request via layout.tsx in this folder,
// so the CSP nonce minted in middleware matches the inline scripts
// Next stamps (segment config is ignored in client components).
import { useEffect, useRef, useState, type ReactNode } from "react";
// v0.16.0, P2 batch, audit J-P2-02: the input + button atoms live in
// the shared module now — this page used to carry its own copies in
// the old navy/gold tokens.
import { inputCls, goldBtn, ghostBtn, displayUsername } from "@/lib/ui";
import { csrfHeaders } from "@/lib/csrf-client";
import { ROLE_LABEL, isRole } from "@/lib/roles";
import { Notice } from "../dashboard/kit";
import AuthShell, { FormMessage, MoneyStates } from "./AuthShell";
import PasswordInput from "./PasswordInput";

interface Me {
  loggedIn: boolean;
  username?: string;
  role?: string;
  mustChangePassword?: boolean;
  usersExist?: boolean;
}

const UNREACHABLE = "Could not reach the server — check your connection and try again.";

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
  // What was missing when Sign in was pressed, said under the box itself.
  const [missing, setMissing] = useState<{ username?: string; password?: string }>({});
  const form = useRef<HTMLFormElement>(null);

  async function refreshMe() {
    const res = await fetch("/api/auth/me").catch(() => null);
    // v0.28.0: a failed check shows the form, not "Checking…" for ever.
    setMe(res ? await res.json().catch(() => ({ loggedIn: false })) : { loggedIn: false });
  }

  async function refreshDemo() {
    const res = await fetch("/api/auth/demo").catch(() => null);
    if (res) setDemo(await res.json().catch(() => ({ available: false })));
    else setDemo({ available: false });
  }

  useEffect(() => {
    // The form is in the first HTML, so a password manager (or a quick hand)
    // may have filled it before this code arrived. Keep what is there.
    const typed = (kind: string) => form.current?.querySelector<HTMLInputElement>(`input[autocomplete=${kind}]`)?.value;
    if (typed("username")) setUsername(typed("username")!);
    if (typed("current-password")) setPassword(typed("current-password")!);
    refreshMe();
    refreshDemo();
  }, []);

  async function enterDemo() {
    setMsg(null);
    setDemoBusy(true);
    const res = await fetch("/api/auth/demo", { headers: csrfHeaders(), method: "POST" }).catch(() => null);
    if (!res || !res.ok) {
      setMsg("✕ The sample workspace is not available on this deployment.");
      setDemoBusy(false);
      return;
    }
    window.location.href = "/dashboard";
  }

  async function login() {
    setMsg(null);
    const gap = { username: username.trim() ? undefined : "Enter your mobile number or username.", password: password ? undefined : "Enter your password." };
    setMissing(gap);
    if (gap.username || gap.password) {
      form.current?.querySelector<HTMLInputElement>(`input[autocomplete=${gap.username ? "username" : "current-password"}]`)?.focus();
      return;
    }
    setBusy(true);
    const res = await fetch("/api/auth/login", {
      method: "POST",
      headers: { ...csrfHeaders(), "Content-Type": "application/json" },
      body: JSON.stringify({ username, password }),
    }).catch(() => null);
    const data = res ? await res.json().catch(() => ({})) : { error: UNREACHABLE };
    // v0.28.0: straight to work. The "You are signed in" page was one more
    // click for everybody; it is now only for people who open /login again.
    if (res?.ok && !data.mustChangePassword) { window.location.href = "/dashboard"; return; }
    setBusy(false);
    if (!res?.ok) {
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
      headers: { ...csrfHeaders(), "Content-Type": "application/json" },
      body: JSON.stringify({ currentPassword, newPassword }),
    }).catch(() => null);
    const data = res ? await res.json().catch(() => ({})) : { error: UNREACHABLE };
    if (!res?.ok) {
      setBusy(false);
      setMsg(`✕ ${data.error ?? "Password change failed"}`);
      return;
    }
    window.location.href = "/dashboard";
  }

  async function logout() {
    await fetch("/api/auth/logout", { headers: csrfHeaders(), method: "POST" }).catch(() => {});
    setMe({ loggedIn: false });
    setMsg(null);
  }

  const mustChange = Boolean(me?.loggedIn && me.mustChangePassword);
  const frame = (title: ReactNode, sub: ReactNode, body: ReactNode) => <AuthShell title={title} sub={sub} aside={<MoneyStates />} formOnly>{body}</AuthShell>;

  if (mustChange) return frame("Choose your own password",
    <>Signed in as{" "}<b>{displayUsername(me?.username ?? "")}</b>. You are using a password someone else set, so change it to continue. Staff features stay locked until then.</>,
    <form className="grid gap-4" onSubmit={(e) => { e.preventDefault(); if (!busy) void changePassword(); }}>
      <PasswordInput label="Current password" autoComplete="current-password" value={currentPassword} onChange={setCurrentPassword} />
      <PasswordInput label="New password" autoComplete="new-password" value={newPassword} onChange={setNewPassword} hint="At least 8 characters, and different from the current one." />
      <FormMessage msg={msg} />
      <button type="submit" disabled={busy || !currentPassword || newPassword.length < 8} className={`${goldBtn} min-h-12 w-full`}>{busy ? "Changing…" : "Change password"}</button>
      <button type="button" onClick={logout} className={`${ghostBtn} min-h-11 w-full`}>Sign out</button>
    </form>);

  if (me?.loggedIn) return frame("You are signed in",
    <>Signed in as{" "}<b>{displayUsername(me.username ?? "")}</b> ({isRole(me.role) ? ROLE_LABEL[me.role] : me.role}).</>,
    <div className="grid gap-3">
      <FormMessage msg={msg} />
      <a href="/dashboard" className={`${goldBtn} min-h-12`}>Open dashboard</a>
      {me.role === "admin" && <a href="/admin" className={`${ghostBtn} inline-flex min-h-11 items-center justify-center`}>Manage accounts</a>}
      <button type="button" onClick={logout} className={`${ghostBtn} min-h-11`}>Sign out</button>
    </div>);

  return frame("Sign in",
    <>New distributor?{" "}<a href="/register" className="font-semibold text-vault-gold hover:text-vault-goldsoft">Create your workspace</a></>,
    <>
      {me?.usersExist === false && (
        <div className="mb-5"><Notice tone="warn">No administrator exists yet — nobody can sign in. Whoever runs this server must set <b>DUEMATE_ADMIN_PASSWORD</b> and start it again to create the first account.</Notice></div>
      )}
      <form ref={form} noValidate className="grid gap-4" onSubmit={(e) => { e.preventDefault(); if (!busy) void login(); }}>
        <div>
          <label className="block text-sm font-medium text-ink">
            Mobile number or username
            <input className={`${inputCls} mt-1.5 min-h-12 font-normal ${missing.username ? "!border-[#c0392b]" : ""}`} type="text" autoComplete="username" autoCapitalize="none" spellCheck={false} value={username} aria-invalid={Boolean(missing.username)} aria-describedby={missing.username ? "username-missing" : undefined} onChange={(e) => { setUsername(e.target.value); setMissing({ ...missing, username: undefined }); }} />
          </label>
          {missing.username && <p id="username-missing" className="mt-1.5 text-sm font-medium text-[#8e2318]">{missing.username}</p>}
        </div>
        <PasswordInput label="Password" autoComplete="current-password" value={password} error={missing.password} onChange={(v) => { setPassword(v); setMissing({ ...missing, password: undefined }); }} />
        <FormMessage msg={msg} />
        <button type="submit" disabled={busy} className={`${goldBtn} min-h-12 w-full`}>{busy ? "Signing in…" : "Sign in"}</button>
      </form>
      <div className="mt-6 divide-y divide-hairline border-y border-hairline text-sm">
        <details className="group">
          <summary className="flex min-h-12 cursor-pointer list-none items-center justify-between gap-3 font-semibold text-ink hover:text-vault-gold [&::-webkit-details-marker]:hidden">Forgot your password?<Plus /></summary>
          <p className="leading-relaxed text-muted"><b className="font-semibold text-ink">Team member:</b> ask the business owner. They open Team, press Reset password and send you a link.</p>
          <p className="mt-1.5 pb-4 leading-relaxed text-muted"><b className="font-semibold text-ink">Business owner:</b>{" "}<a href="/help#contact" className="font-semibold text-vault-gold hover:text-vault-goldsoft">contact DueMate support</a>. We check it is you, then send a link.</p>
        </details>
        <details className="group">
          <summary className="flex min-h-12 cursor-pointer list-none items-center justify-between gap-3 py-2 font-semibold text-ink hover:text-vault-gold [&::-webkit-details-marker]:hidden"><span>Are you a shopkeeper?{" "}<span lang="bn" className="font-medium text-muted">আপনি কি দোকানদার?</span></span><Plus /></summary>
          <p className="leading-relaxed text-muted">You do not need an account. Open the link your distributor sent.</p>
          <p lang="bn" className="mt-1 leading-relaxed text-muted">অ্যাকাউন্ট লাগবে না। পরিবেশকের পাঠানো লিংকটি খুলুন।</p>
          <a href="/retailer" className="inline-flex min-h-11 items-center pb-2 font-semibold text-vault-gold hover:text-vault-goldsoft">I have a link to paste</a>
        </details>
      </div>
      {demo?.available && (
        <div className="mt-5">
          <button type="button" onClick={enterDemo} disabled={demoBusy || busy} className={`${ghostBtn} min-h-11 w-full`}>{demoBusy ? "Opening…" : "Explore the sample workspace"}</button>
          <p className="mt-2 text-xs text-muted">Sample shops only — invented records, no real money.</p>
        </div>
      )}
    </>);
}

function Plus() {
  return <span aria-hidden="true" className="shrink-0 text-xl font-normal leading-none text-vault-gold transition-transform group-open:rotate-45">+</span>;
}
