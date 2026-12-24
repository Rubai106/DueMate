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
  // Pressing Join too early says what each box still needs.
  const [pressed, setPressed] = useState(false);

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

  const noName = name.trim().length < 2, short = password.length < 8;

  return (
    <form className="grid gap-4" onSubmit={(e) => { e.preventDefault(); if (busy) return; if (noName || short) { setPressed(true); e.currentTarget.querySelector<HTMLInputElement>(noName ? "input[autocomplete=name]" : "input[autocomplete=new-password]")?.focus(); } else void accept(); }}>
      <div>
        <label className="block text-sm font-medium text-ink">
          Your name
          <span className="relative mt-1.5 block">
            <input className={`${inputCls} min-h-12 pr-10 font-normal ${pressed && noName ? "!border-[#c0392b]" : ""}`} type="text" autoComplete="name" value={name} aria-invalid={pressed && noName} aria-describedby="name-help" onChange={(e) => setName(e.target.value)} />
            {!noName && <span aria-hidden="true" className="absolute inset-y-0 right-3.5 flex items-center font-bold text-accent">✓</span>}
          </span>
        </label>
        <p id="name-help" className={`mt-1.5 text-xs ${pressed && noName ? "font-medium text-[#8e2318]" : "text-muted"}`}>{pressed && noName ? "Enter your name." : "The owner and your team will see it."}</p>
      </div>
      <PasswordInput label="Password" autoComplete="new-password" value={password} onChange={setPassword} hint="At least 8 characters. Only you know it." error={pressed && short ? "Use at least 8 characters." : undefined} />
      <FormMessage msg={msg} />
      <button type="submit" disabled={busy} className={`${goldBtn} min-h-12 w-full`}>{busy ? "Joining…" : "Join the workspace"}</button>
    </form>
  );
}
