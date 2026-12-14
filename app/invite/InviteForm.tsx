"use client";
import { useState } from "react";
import { inputCls, goldBtn, cardCls } from "@/lib/ui";
import { csrfHeaders } from "@/lib/csrf-client";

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
    <div className={`${cardCls} mt-8 w-full text-left`}>
      <label className="block text-xs text-muted">
        Your name
        <input
          className={inputCls + " mt-1"}
          type="text"
          autoComplete="name"
          value={name}
          onChange={(e) => setName(e.target.value)}
        />
      </label>
      <label className="mt-3 block text-xs text-muted">
        Password (at least 8 characters)
        <input
          className={inputCls + " mt-1"}
          type="password"
          autoComplete="new-password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          onKeyDown={(e) => e.key === "Enter" && ready && accept()}
        />
      </label>
      <button onClick={accept} disabled={busy || !ready} className={`${goldBtn} mt-5 w-full`}>
        {busy ? "Joining…" : "Join the workspace"}
      </button>
      {msg && <p className="mt-3 text-sm text-[#454b42]">{msg}</p>}
    </div>
  );
}
