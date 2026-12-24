"use client";

// v0.21.3 (R4): rendered per request via layout.tsx in this folder,
// so the CSP nonce minted in middleware matches the inline scripts
// Next stamps (segment config is ignored in client components).
import { useEffect, useRef, useState, type HTMLInputAutoCompleteAttribute } from "react";
import { canonicaliseBDPhone, isUsableBDPhone } from "@/lib/phones";
import { inputCls, goldBtn } from "@/lib/ui";
import { csrfHeaders } from "@/lib/csrf-client";
import AuthShell, { FormMessage } from "../login/AuthShell";
import PasswordInput from "../login/PasswordInput";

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
  // Pressing the button too early points at every box that still needs something.
  const [pressed, setPressed] = useState(false);
  const form = useRef<HTMLFormElement>(null);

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
  const phoneOk = isUsableBDPhone(mobile);
  const started = pressed || businessName || ownerName || mobile || password || consent;

  function submit() {
    if (busy) return;
    if (ready) return void register();
    const first = businessName.trim().length < 2 ? "organization" : ownerName.trim().length < 2 ? "name" : !phoneOk ? "tel" : password.length < 8 ? "new-password" : null;
    setPressed(true);
    form.current?.querySelector<HTMLInputElement>(first ? `input[autocomplete=${first}]` : "input[type=checkbox]")?.focus();
  }

  return (
    <AuthShell title="Create your workspace"
      sub={<><b className="font-semibold text-ink">30 days free, up to 20 shops, no card.</b> Already have one?{" "}<a href="/login" className="font-semibold text-vault-gold hover:text-vault-goldsoft">Sign in</a></>}
      aside={<Preview business={businessName.trim()} owner={ownerName.trim()} mobile={phoneOk ? canonicaliseBDPhone(mobile) : ""} />}>
      <form ref={form} noValidate className="grid gap-4" onSubmit={(e) => { e.preventDefault(); submit(); }}>
        <Field label="Business name" autoComplete="organization" placeholder="e.g. Rahman Traders" max={120} value={businessName} onChange={setBusinessName} ok={businessName.trim().length >= 2} pressed={pressed} error="Enter your business name." />
        <Field label="Your name" autoComplete="name" max={80} value={ownerName} onChange={setOwnerName} ok={ownerName.trim().length >= 2} pressed={pressed} error="Enter your name." />
        <Field label="Mobile number" autoComplete="tel" placeholder="01712345678" max={24} value={mobile} onChange={setMobile} ok={phoneOk} pressed={pressed} error="Enter 11 digits starting 013 to 019, like 01712345678." hint="This is your sign-in name." />
        <PasswordInput label="Password" autoComplete="new-password" value={password} onChange={setPassword} hint="At least 8 characters." error={pressed && password.length < 8 ? `Use at least 8 characters.${password ? ` ${8 - password.length} more.` : ""}` : undefined} />
        <label className="flex cursor-pointer items-start gap-3 text-sm leading-relaxed text-[#3f4a44]">
          <input type="checkbox" className="mt-1 h-[18px] w-[18px] flex-none accent-[#0b7a54]" aria-invalid={pressed && !consent} aria-describedby="to-continue" checked={consent} onChange={(e) => setConsent(e.target.checked)} />
          <span>
            I accept the{" "}
            <a href="/terms" target="_blank" rel="noopener" className="font-semibold text-vault-gold hover:text-vault-goldsoft">terms of use</a> and{" "}
            <a href="/privacy" target="_blank" rel="noopener" className="font-semibold text-vault-gold hover:text-vault-goldsoft">privacy notice</a>, and I am authorised to create a workspace for this business.
          </span>
        </label>
        <FormMessage msg={msg} />
        <div>
          <button type="submit" disabled={busy} aria-disabled={busy || !ready} className={`${goldBtn} min-h-12 w-full`}>{busy ? "Creating your workspace…" : "Create your workspace"}</button>
          <p role="status" id="to-continue" className={`mt-2 min-h-[1.25rem] text-xs leading-relaxed ${pressed ? "font-medium text-[#8e2318]" : "text-muted"}`}>
            {!ready && !busy && started ? `To continue: ${problems.join("; ")}.` : ""}
          </p>
        </div>
      </form>
    </AuthShell>
  );
}

/** One line of the form: it says "right" as soon as it is, and what is wrong
 *  only after the person has left the box or pressed the button. */
function Field({ label, value, onChange, ok, error, pressed, hint, max, autoComplete, placeholder }: {
  label: string; value: string; onChange: (v: string) => void; ok: boolean; error: string; pressed: boolean; hint?: string; max: number; autoComplete: HTMLInputAutoCompleteAttribute; placeholder?: string;
}) {
  const [left, setLeft] = useState(false), id = `reg-${autoComplete}`, bad = !ok && (pressed || (left && value !== "")), phone = autoComplete === "tel";
  return (
    <div>
      <label htmlFor={id} className="block text-sm font-medium text-ink">{label}</label>
      <div className="relative mt-1.5">
        <input id={id} className={`${inputCls} min-h-12 pr-10 ${bad ? "!border-[#c0392b]" : ""}`} type={phone ? "tel" : "text"} inputMode={phone ? "tel" : undefined} autoComplete={autoComplete} placeholder={placeholder} maxLength={max}
          value={value} aria-invalid={bad} aria-describedby={bad || hint ? `${id}-h` : undefined} onChange={(e) => onChange(e.target.value)} onBlur={() => setLeft(true)} />
        {ok && <span aria-hidden="true" className="absolute inset-y-0 right-3.5 flex items-center font-bold text-accent">✓</span>}
      </div>
      {(bad || hint) && <p id={`${id}-h`} className={`mt-1.5 text-xs ${bad ? "font-medium text-[#8e2318]" : "text-muted"}`}>{bad ? error : hint}</p>}
    </div>
  );
}

const FIRST: [string, string][] = [
  ["Bring in your shops", "Upload a sheet, photograph a khata page, or type them in. You check every row before it is saved."],
  ["Invite your team", "Each person gets a link and sees only what their job needs."],
  ["Send the first bill link", "The shop checks its bill. Nothing is shared with a retailer until you send it."],
];
const ASKED: [string, string][] = [
  ["What does it cost?", "Nothing for 30 days, and no card. Planned price later: ৳750 to ৳3,500 a month, only if you agree in writing."],
  ["What changes after approval?", "The trial limits lift, and bKash links can be connected. We confirm your number with you first."],
  ["Who sees my data?", "Only your business. Download it at any time."],
  ["Will an AI call my shops?", "No. The Bangla AI is a practice-only conversation for training your staff. It never talks to a retailer."],
];

// The workspace as it will look on the first day, written from the form.
// It starts empty, so every count here is a true zero.
function Preview({ business, owner, mobile }: { business: string; owner: string; mobile: string }) {
  return (
    <>
      <h2 className="text-[1.35rem] font-extrabold leading-snug tracking-[-0.02em]">Your workspace on day 1</h2>
      <div className="mt-4 overflow-hidden rounded-xl bg-surface text-ink">
        <div className="flex items-center gap-3 border-b border-hairline px-4 py-3.5 sm:px-5">
          <span aria-hidden="true" className="grid h-10 w-10 shrink-0 place-items-center rounded-lg bg-accent-sun text-lg font-extrabold text-accent-deep">{[...business][0]?.toUpperCase() ?? "?"}</span>
          <div className="min-w-0 flex-1">
            <p className={`truncate text-[1.05rem] font-bold leading-snug ${business ? "" : "text-muted"}`}>{business || "The name of your business"}</p>
            <p className="truncate text-sm text-muted">{owner ? `${owner}, owner` : "You, the owner"}{mobile && <span className="tabular-nums"> · {mobile}</span>}</p>
          </div>
        </div>
        <dl className="grid grid-cols-3 divide-x divide-hairline border-b border-hairline text-sm">
          {[["Shops", "0", "of 20"], ["Bills", "0", "of 100"], ["Trial day", "1", "of 30"]].map(([k, v, of]) => <div key={k} className="px-4 py-3 sm:px-5"><dt className="text-muted">{k}</dt><dd className="mt-0.5"><b className="text-[1.15rem] font-bold tabular-nums">{v}</b> <span className="whitespace-nowrap text-muted">{of}</span></dd></div>)}
        </dl>
        <p className="px-4 pb-1 pt-3.5 text-sm font-semibold sm:px-5">Your first three steps</p>
        <div className="divide-y divide-hairline px-4 pb-1 sm:px-5">
          {FIRST.map(([k, v], i) => <More key={k} title={<><span aria-hidden="true" className="mr-3 inline-grid h-6 w-6 place-items-center rounded-full border border-[#b9c6bf] text-xs font-bold text-muted">{i + 1}</span>{k}</>} open={i === 0}>{v}</More>)}
        </div>
      </div>
      <div className="mt-5 divide-y divide-white/15 border-y border-white/15">
        {ASKED.map(([k, v]) => <More key={k} title={k} dark>{v}</More>)}
      </div>
    </>
  );
}

function More({ title, open, dark = false, children }: { title: React.ReactNode; open?: boolean; dark?: boolean; children: React.ReactNode }) {
  return (
    <details open={open} className="group text-[0.95rem]">
      <summary className={`flex min-h-12 cursor-pointer list-none items-center justify-between gap-3 font-semibold [&::-webkit-details-marker]:hidden ${dark ? "hover:text-accent-sun focus-visible:outline-accent-sun" : "hover:text-accent"}`}><span>{title}</span><span aria-hidden="true" className={`text-xl font-normal leading-none transition-transform group-open:rotate-45 ${dark ? "text-accent-sun" : "text-accent"}`}>+</span></summary>
      <p className={`pb-3.5 leading-relaxed ${dark ? "text-white/80" : "pl-9 text-sm text-muted"}`}>{children}</p>
    </details>
  );
}
