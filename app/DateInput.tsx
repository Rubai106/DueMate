"use client";

// One date field for the whole product (v0.16.0, P2 batch, audit
// J-P2-09): the text input stays — native pickers rendered mm/dd/yyyy
// in some locales — but the typed date now previews inline as
// "Saturday, 12 December 2026", and a bad date says so instead of
// failing silently on submit. Empty shows no line, not an error.
import { previewDate } from "@/lib/dates";

export default function DateInput({
  value,
  onChange,
  name,
  ariaLabel,
  className,
  required,
}: {
  value: string;
  onChange: (v: string) => void;
  name?: string;
  ariaLabel: string;
  className: string;
  required?: boolean;
}) {
  const preview = value.trim() === "" ? null : previewDate(value);
  return (
    <div>
      <input
        className={className}
        type="text"
        placeholder="yyyy-mm-dd"
        pattern="\d{4}-\d{2}-\d{2}"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        aria-label={ariaLabel}
        name={name}
        required={required}
      />
      {value.trim() !== "" &&
        (preview ? (
          <p className="mt-1 text-xs text-vault-muted">{preview}</p>
        ) : (
          <p className="mt-1 text-xs text-[#b3261e]">Not a real date — use yyyy-mm-dd.</p>
        ))}
    </div>
  );
}
