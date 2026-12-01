"use client";

import { useState } from "react";

// Copy button for the receipt hash (v0.11.11, review item 21): the
// hash used to be shown truncated with no way to copy the full value.
export default function CopyHashButton({ hash }: { hash: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      type="button"
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(hash);
          setCopied(true);
          setTimeout(() => setCopied(false), 2000);
        } catch {
          // Clipboard unavailable — the full hash is printed just above.
        }
      }}
      className="mt-2 rounded-md border border-[#1c1a15]/30 px-3 py-1.5 font-mono text-[11px] font-semibold text-[#1c1a15]/70 transition-colors hover:border-[#1c1a15]/60 hover:text-[#1c1a15]"
    >
      {copied ? "Copied ✓" : "Copy full hash"}
    </button>
  );
}
