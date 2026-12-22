"use client";
import { useState } from "react";
import { inputCls, goldBtn } from "@/lib/ui";
import { csrfHeaders } from "@/lib/csrf-client";
import { FormMessage } from "../login/AuthShell";
import PasswordInput from "../login/PasswordInput";

// The accept form: name + password, one POST that consumes the
// invite and signs the new staff member in.
export default function InviteForm({ token }: { token: string }) {
  const [name, setName] = useState("");
  const [password, setPassword] = useState("");
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function accept() {
    setMsg(null);
    setBusy(true);
    const res = await fetch("/api/invites/accept", {
      method: "POST",
      headers: { ...csrfHeaders(), "Content-Type": "application/json" },
      body: JSON.stringify({ token, name, password }),
    }).catch(() => null);
    if (!res) {
      setMsg("✕ Could not reach the server — check your connection and try again.");
      setBusy(false);
      return;
    }
    const data = await res.json().catch(() => null);
    if (!res.ok) {
      setMsg(`✕ ${data?.error ?? "Could not accept the invite — please try again."}`);
      setBusy(false);
      return;
    }
    window.location.href = "/dashboard";
  }

  const ready = name.trim().length >= 2 && password.length >= 8;

  return (
    <form className="grid gap-4" onSubmit={(e) => { e.preventDefault(); if (ready && !busy) void accept(); }}>
      <label className="block text-sm font-medium text-ink">
        Your name
        <input className={inputCls + " mt-1.5 font-normal"} type="text" autoComplete="name" value={name} onChange={(e) => setName(e.target.value)} />
      </label>
      <PasswordInput label="Password" autoComplete="new-password" value={password} onChange={setPassword} hint="At least 8 characters. Only you know it." />
      <FormMessage msg={msg} />
      <button type="submit" disabled={busy || !ready} className={`${goldBtn} min-h-12 w-full`}>{busy ? "Joining…" : "Join the workspace"}</button>
    </form>
  );
}
