"use client";
// v0.28.0 — one password field for sign-in, sign-up, invites and new accounts:
// a visible label, a hint tied to the input, and Show / Hide. The button is
// named "Show password" and never submits the form.
import { useId, useState } from "react";
import { inputCls } from "@/lib/ui";

// The shortest password the server accepts.
const MIN = 8;

export default function PasswordInput({ label, value, onChange, autoComplete, hint, error, disabled }: {
  label: string; value: string; onChange: (v: string) => void; autoComplete: "current-password" | "new-password"; hint?: string; /** What is wrong with it now, in words. */ error?: string; disabled?: boolean;
}) {
  const id = useId();
  const [shown, setShown] = useState(false);
  const making = autoComplete === "new-password", have = Math.min(value.length, MIN);
  return (
    <div>
      <label htmlFor={id} className="block text-sm font-medium text-ink">{label}</label>
      <div className="relative mt-1.5">
        <input id={id} className={`${inputCls} min-h-12 pr-16 ${error ? "!border-[#c0392b]" : ""}`} type={shown ? "text" : "password"} autoComplete={autoComplete} autoCapitalize="none" spellCheck={false}
          value={value} disabled={disabled} onChange={(e) => onChange(e.target.value)} aria-invalid={Boolean(error)} aria-describedby={hint || error ? `${id}-h` : undefined} />
        <button type="button" onClick={() => setShown((s) => !s)} aria-pressed={shown} aria-label="Show password"
          className="absolute inset-y-0 right-0 min-h-11 rounded-r-lg px-3.5 text-sm font-semibold text-accent hover:text-accent-panel focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-vault-gold">
          {shown ? "Hide" : "Show"}
        </button>
      </div>
      {/* A new password fills one step for each character until it is long enough. */}
      {making && <div aria-hidden="true" className="mt-2 grid grid-cols-8 gap-1">{Array.from({ length: MIN }, (_, i) => <span key={i} className={`h-1.5 rounded-full transition-colors ${i >= have ? "bg-[#dfe6e2]" : have === MIN ? "bg-accent" : "bg-[#e0a21b]"}`} />)}</div>}
      {(hint || error) && <p id={`${id}-h`} className={`mt-1.5 text-xs ${error ? "font-medium text-[#8e2318]" : making && have === MIN ? "font-medium text-accent" : "text-muted"}`}>{error ?? (making && value ? (have === MIN ? "Long enough." : `${MIN - have} more character${MIN - have === 1 ? "" : "s"}.`) : hint)}</p>}
    </div>
  );
}
