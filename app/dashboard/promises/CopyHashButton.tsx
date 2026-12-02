"use client";

import { useState } from "react";
import { copyText } from "../../../lib/clipboard.ts";

// Copy button for the receipt hash (v0.11.11, review item 21): the
// hash used to be shown truncated with no way to copy the full value.
// (v0.11.16, copy-button fix: the copy goes through the shared
// lib/clipboard.ts helper — Clipboard API with a hidden-textarea
// execCommand fallback. The old empty catch swallowed failures
// entirely; a failure now shows the real reason under the button
// instead of failing silently. The full hash is still printed just
// above, so the user can always copy it manually.)
export default function CopyHashButton({ hash }: { hash: string }) {
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return (
    <div>
      <button
        type="button"
        onClick={async () => {
          try {
            await copyText(hash);
            setCopied(true);
            setError(null);
            setTimeout(() => setCopied(false), 2000);
          } catch (err) {
            setCopied(false);
            setError(err instanceof Error ? err.message : "Could not copy automatically — try again.");
          }
        }}
        className="mt-2 rounded-md border border-[#1c1a15]/30 px-3 py-1.5 font-mono text-[11px] font-semibold text-[#1c1a15]/70 transition-colors hover:border-[#1c1a15]/60 hover:text-[#1c1a15]"
      >
        {copied ? "Copied ✓" : "Copy full hash"}
      </button>
      {error && <p className="mt-1 text-xs leading-relaxed text-[#1c1a15]/70">{error}</p>}
    </div>
  );
}
