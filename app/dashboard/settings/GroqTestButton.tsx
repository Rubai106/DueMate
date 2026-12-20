"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { csrfHeaders } from "@/lib/csrf-client";
import { ghostBtn } from "@/lib/ui";

// "Retry test" / "Test connection" beside the AI assistance (Groq)
// row in Settings: one minimal provider ping via
// POST /api/workspace/groq-test (owner-only server-side). The result
// is stated in place and the page refreshes so the row's state
// (Needs attention → Active, or a fresh failure date) matches.
export default function GroqTestButton({ failed }: { failed: boolean }) {
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState("");
  const router = useRouter();
  return (
    <span className="mt-1 block">
      <button
        type="button"
        className={ghostBtn}
        disabled={busy}
        onClick={async () => {
          setBusy(true); setMsg("");
          try {
            const r = await fetch("/api/workspace/groq-test", {
              method: "POST", headers: { ...csrfHeaders(), "Content-Type": "application/json" },
              body: "{}",
            });
            const b = await r.json().catch(() => ({}));
            setMsg(r.ok ? `✓ ${b.message ?? "Groq answered."}` : `✕ ${b.error ?? "The test failed."}`);
          } catch {
            setMsg("✕ Could not reach the server to run the test — check the connection and retry.");
          } finally {
            setBusy(false);
            router.refresh();
          }
        }}
      >
        {busy ? "Testing…" : failed ? "Retry test" : "Test connection"}
      </button>
      {msg && <span role="status" className="mt-1 block text-xs">{msg}</span>}
    </span>
  );
}
