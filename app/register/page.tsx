"use client";

// v0.21.3 (R4): rendered per request via layout.tsx in this folder,
// so the CSP nonce minted in middleware matches the inline scripts
// Next stamps (segment config is ignored in client components).
import { useEffect, useState } from "react";
import { isUsableBDPhone } from "@/lib/phones";
import { inputCls, goldBtn } from "@/lib/ui";
import { csrfHeaders } from "@/lib/csrf-client";
import AuthShell, { FormMessage } from "../login/AuthShell";
import PasswordInput from "../login/PasswordInput";

const LABEL = "block text-sm font-medium text-ink";
const GAP = " mt-1.5 font-normal";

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
    <AuthShell title="Create your workspace"
      sub={<>Already have one?{" "}<a href="/login" className="font-semibold text-vault-gold hover:text-vault-goldsoft">Sign in</a></>}
      aside={<TrialFacts />}>
      <form className="grid gap-4" onSubmit={(e) => { e.preventDefault(); if (ready && !busy) void register(); }}>
        <label className={LABEL}>
          Business name
          <input className={inputCls + GAP} type="text" autoComplete="organization" placeholder="e.g. Rahman Traders" value={businessName} onChange={(e) => setBusinessName(e.target.value)} />
        </label>
        <label className={LABEL}>
          Your name
          <input className={inputCls + GAP} type="text" autoComplete="name" value={ownerName} onChange={(e) => setOwnerName(e.target.value)} />
        </label>
        <div>
          <label className={LABEL}>
            Mobile number
            <input className={inputCls + GAP} type="tel" autoComplete="tel" inputMode="tel" placeholder="01712345678" aria-describedby="mobile-hint" value={mobile} onChange={(e) => setMobile(e.target.value)} />
          </label>
          <p id="mobile-hint" className="mt-1.5 text-xs text-muted">This is your sign-in name.</p>
        </div>
        <PasswordInput label="Password" autoComplete="new-password" value={password} onChange={setPassword} hint="At least 8 characters." />
        <label className="flex cursor-pointer items-start gap-3 text-sm leading-relaxed text-[#3f4a44]">
          <input type="checkbox" className="mt-1 h-[18px] w-[18px] flex-none accent-[#136a4f]" checked={consent} onChange={(e) => setConsent(e.target.checked)} />
          <span>
            I accept the{" "}
            <a href="/terms" target="_blank" rel="noopener" className="font-semibold text-vault-gold hover:text-vault-goldsoft">terms of use</a> and{" "}
            <a href="/privacy" target="_blank" rel="noopener" className="font-semibold text-vault-gold hover:text-vault-goldsoft">privacy notice</a>, and I am authorised to create a workspace for this business.
          </span>
        </label>
        <FormMessage msg={msg} />
        <div>
          <button type="submit" disabled={busy || !ready} className={`${goldBtn} min-h-12 w-full`}>{busy ? "Creating your workspace…" : "Create your workspace"}</button>
          <p role="status" className="mt-2 min-h-[1.25rem] text-xs leading-relaxed text-muted">
            {!ready && !busy && started ? `To continue: ${problems.join("; ")}.` : ""}
          </p>
        </div>
      </form>
    </AuthShell>
  );
}

// What the trial includes, before signing up rather than discovered after.
function TrialFacts() {
  return (
    <>
      <h2 className="text-[1.35rem] font-extrabold leading-snug tracking-[-0.02em]">30-day free trial</h2>
      <dl className="mt-5 divide-y divide-white/15 border-y border-white/15 text-[0.95rem]">
        {([
          ["Included", "Up to 20 shops and up to 100 invoices"],
          ["Cost", "Nothing, and no card. Planned price later: ৳750 to ৳3,500 a month, only if you agree in writing"],
          ["After approval", "The trial limits lift, and bKash links can be connected. We confirm your number with you first"],
          ["Your data", "Only your business sees it. Download it at any time"],
          ["Bangla AI", "A practice-only conversation for training your staff. It never talks to a retailer"],
        ] as const).map(([k, v]) => (
          <div key={k} className="grid grid-cols-[7.5rem_minmax(0,1fr)] gap-x-3 py-3"><dt className="font-semibold">{k}</dt><dd className="leading-relaxed text-white/80">{v}</dd></div>
        ))}
      </dl>
      <p className="mt-4 text-[0.95rem] leading-relaxed text-white/80">Nothing is shared with a retailer until you send it.</p>
    </>
  );
}
