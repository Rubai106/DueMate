"use client";

// v0.21.3 (R4): rendered per request via layout.tsx in this folder,
// so the CSP nonce minted in middleware matches the inline scripts
// Next stamps (segment config is ignored in client components).
import { useEffect, useState } from "react";
import { isUsableBDPhone } from "@/lib/phones";
import { inputCls, goldBtn, cardCls } from "@/lib/ui";
import { csrfHeaders } from "@/lib/csrf-client";
import Wordmark from "@/app/Wordmark";

// Self-serve registration (v0.21.0). Plain and honest copy: what the
// trial includes, what the limits are, and what unlocks after
// approval — stated before signup, not discovered after. No invented
// claims, no fake social proof. On success the owner is signed in
// and lands on the dashboard with the onboarding checklist.
export default function RegisterPage() {
  const [businessName, setBusinessName] = useState("");
  const [ownerName, setOwnerName] = useState("");
  const [mobile, setMobile] = useState("");
  const [password, setPassword] = useState("");
  const [consent, setConsent] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function register() {
    setMsg(null);
    setBusy(true);
    const res = await fetch("/api/auth/register", {
      method: "POST",
      headers: { ...csrfHeaders(), "Content-Type": "application/json" },
      body: JSON.stringify({ businessName, ownerName, mobile, password, consent }),
    }).catch(() => null);
    if (!res) {
      setMsg("✕ Could not reach the server — check your connection and try again.");
      setBusy(false);
      return;
    }
    const data = await res.json().catch(() => null);
    if (!res.ok) {
      setMsg(`✕ ${data?.error ?? "Signup failed — please try again."}`);
      setBusy(false);
      return;
    }
    window.location.href = "/dashboard";
  }

  // Already signed in? Registration is not for you - go to the
  // dashboard instead of a form that would create a second workspace
  // (v0.23.8 live test: /register was reachable while signed in).
  useEffect(() => {
    fetch("/api/auth/me").then((r) => r.json()).then((d) => {
      if (d?.loggedIn) window.location.href = "/dashboard";
    }).catch(() => {});
  }, []);

  // Inline reasons (v0.23.8): the button used to stay grey with no
  // explanation for an invalid mobile or short password.
  const problems: string[] = [];
  if (businessName.trim().length < 2) problems.push("enter your business name");
  if (ownerName.trim().length < 2) problems.push("enter your name");
  if (!isUsableBDPhone(mobile)) problems.push("enter a valid mobile number");
  if (password.length < 8) problems.push("password needs 8+ characters");
  if (!consent) problems.push("tick the terms box");
  const ready = problems.length === 0;
  const started = businessName || ownerName || mobile || password || consent;

  return (
    <main className="relative z-10 mx-auto flex min-h-screen w-full max-w-md flex-col items-center justify-center px-5 py-12 text-center">
      <Wordmark />
      <h1 className="mt-6 font-display text-4xl font-black">
        Create your workspace
      </h1>
      {/* v0.27.0: the trial terms as chips; the two limits stay in words. */}
      <ul className="mx-auto mt-4 flex max-w-md flex-wrap justify-center gap-2 text-xs font-semibold text-accent">
        <li className="rounded-full bg-accent-soft px-3 py-1">30-day free trial</li>
        <li className="rounded-full bg-accent-soft px-3 py-1">Up to 20 shops</li>
        <li className="rounded-full bg-accent-soft px-3 py-1">Up to 100 invoices</li>
      </ul>
      <p className="mx-auto mt-3 max-w-sm text-[0.82rem] leading-relaxed text-vault-muted">
        bKash links unlock after approval. The Bangla AI conversation is practice-only training, not a live negotiator.
      </p>

      <div className={`${cardCls} mt-8 w-full text-left`}>
        <label className="block text-xs text-vault-muted">
          Business name
          <input
            className={inputCls + " mt-1"}
            type="text"
            autoComplete="organization"
            placeholder="e.g. Rahman Traders"
            value={businessName}
            onChange={(e) => setBusinessName(e.target.value)}
          />
        </label>
        <label className="mt-3 block text-xs text-vault-muted">
          Your name
          <input
            className={inputCls + " mt-1"}
            type="text"
            autoComplete="name"
            value={ownerName}
            onChange={(e) => setOwnerName(e.target.value)}
          />
        </label>
        <label className="mt-3 block text-xs text-vault-muted">
          Mobile number — your sign-in name
          <input
            className={inputCls + " mt-1"}
            type="tel"
            autoComplete="tel"
            inputMode="tel"
            placeholder="01712345678"
            value={mobile}
            onChange={(e) => setMobile(e.target.value)}
          />
        </label>
        <label className="mt-3 block text-xs text-vault-muted">
          Password — 8+ characters
          <input
            className={inputCls + " mt-1"}
            type="password"
            autoComplete="new-password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && ready && register()}
          />
        </label>
        <label className="mt-4 flex cursor-pointer items-start gap-2.5 text-sm leading-relaxed text-vault-muted">
          <input
            type="checkbox"
            className="mt-1 h-4 w-4 flex-none accent-[#136a4f]"
            checked={consent}
            onChange={(e) => setConsent(e.target.checked)}
          />
          <span>
            I accept the{" "}
            <a href="/terms" target="_blank" rel="noopener" className="font-semibold text-vault-gold hover:text-vault-goldsoft">terms of use</a> and{" "}
            <a href="/privacy" target="_blank" rel="noopener" className="font-semibold text-vault-gold hover:text-vault-goldsoft">privacy notice</a>, and I am
            authorised to create a workspace for this business.
          </span>
        </label>
        <button onClick={register} disabled={busy || !ready} className={`${goldBtn} mt-5 w-full`}>
          {busy ? "Creating your workspace…" : "Create your workspace"}
        </button>
        {!ready && !busy && started && (
          <p role="status" className="mt-2 text-xs leading-relaxed text-vault-muted">
            To continue: {problems.join("; ")}.
          </p>
        )}
        {msg && <p className="mt-3 text-sm text-vault-muted">{msg}</p>}
        <p className="mt-4 text-center text-sm text-vault-muted">
          Already have a workspace?{" "}
          <a href="/login" className="font-semibold text-vault-gold hover:text-vault-goldsoft">
            Sign in
          </a>
        </p>
      </div>
    </main>
  );
}
