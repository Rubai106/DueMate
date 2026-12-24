"use client";
import { useState } from "react";
import { goldBtn } from "@/lib/ui";
import { csrfHeaders } from "@/lib/csrf-client";
import { FormMessage } from "../login/AuthShell";
import PasswordInput from "../login/PasswordInput";

export default function ResetForm({ token }: { token: string }) {
  const [password, setPassword] = useState(""), [msg, setMsg] = useState<string | null>(null), [busy, setBusy] = useState(false), [done, setDone] = useState(false);
  const [pressed, setPressed] = useState(false), short = password.length < 8;
  async function save() {
    setMsg(null); setBusy(true);
    const res = await fetch("/api/auth/reset", { method: "POST", headers: { ...csrfHeaders(), "Content-Type": "application/json" }, body: JSON.stringify({ token, password }) }).catch(() => null);
    const data = res ? await res.json().catch(() => null) : { error: "Could not reach the server — check your connection and try again." };
    setBusy(false);
    if (res?.ok) { setDone(true); setPassword(""); return; }
    setMsg(`✕ ${data?.error ?? "Could not save the password — please try again."}`);
  }
  if (done) return (
    <div className="grid gap-4">
      <FormMessage msg="✓ Your new password is saved." />
      <a href="/login" className={`${goldBtn} min-h-12`}>Sign in</a>
    </div>
  );
  return (
    <form className="grid gap-4" onSubmit={(e) => { e.preventDefault(); if (busy) return; if (short) { setPressed(true); e.currentTarget.querySelector("input")?.focus(); } else void save(); }}>
      <PasswordInput label="New password" autoComplete="new-password" value={password} onChange={setPassword} hint="At least 8 characters. Only you know it." error={pressed && short ? "Use at least 8 characters." : undefined} />
      <FormMessage msg={msg} />
      <button type="submit" disabled={busy} className={`${goldBtn} min-h-12 w-full`}>{busy ? "Saving…" : "Save new password"}</button>
    </form>
  );
}
