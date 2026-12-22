"use client";
// v0.28.0 — one password field for sign-in, sign-up, invites and new accounts:
// a visible label, a hint tied to the input, and Show / Hide. The button is
// named "Show password" and never submits the form.
import { useId, useState } from "react";
import { inputCls } from "@/lib/ui";

export default function PasswordInput({ label, value, onChange, autoComplete, hint, disabled }: {
  label: string; value: string; onChange: (v: string) => void; autoComplete: "current-password" | "new-password"; hint?: string; disabled?: boolean;
}) {
  const id = useId();
  const [shown, setShown] = useState(false);
  return (
    <div>
      <label htmlFor={id} className="block text-sm font-medium text-ink">{label}</label>
      <div className="relative mt-1.5">
        <input id={id} className={inputCls + " pr-16"} type={shown ? "text" : "password"} autoComplete={autoComplete} autoCapitalize="none" spellCheck={false}
          value={value} disabled={disabled} onChange={(e) => onChange(e.target.value)} aria-describedby={hint ? `${id}-h` : undefined} />
        <button type="button" onClick={() => setShown((s) => !s)} aria-pressed={shown} aria-label="Show password"
          className="absolute inset-y-0 right-0 min-h-11 rounded-r-lg px-3.5 text-sm font-semibold text-accent hover:text-accent-panel focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-vault-gold">
          {shown ? "Hide" : "Show"}
        </button>
      </div>
      {hint && <p id={`${id}-h`} className="mt-1.5 text-xs text-muted">{hint}</p>}
    </div>
  );
}
