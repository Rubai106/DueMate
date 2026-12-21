import type { Metadata } from "next";
import { getDemoHeroReceipt } from "@/lib/db";
import { formatDateBD } from "@/lib/dates";
import { formatTaka } from "@/lib/format";
import LandingClient from "./LandingClient";
import { Icon, type IconName } from "./dashboard/icons";

export const metadata: Metadata = {
  title: "DueMate — Unpaid invoices become promises retailers set themselves",
  description:
    "Check the bill, agree a date, and track each payment.",
};

// v0.12.1, post-§16 owner-approved batch (audit J-P2-01): the hero
// states the proposition in one sentence, and the artefact below it is
// a REAL record from the database — the latest receipt on the demo
// seed — never a made-up number. The page is force-dynamic so the
// artefact is read fresh per request (and hidden entirely on any
// non-demo database, so no real retailer's record ever appears on the
// public landing). A failed read renders no artefact, never a crash.
export const dynamic = "force-dynamic";

// Public landing page (v0.11.10) — Direction A "The Vault", from the
// approved duemate-homepage artifact. No session needed, no data read:
// the dashboard moved to /dashboard. Both entry buttons go to /login;
// there is no signup flow — staff accounts are created by the
// distributor's admin, and the page says so next to the buttons
// (v0.11.11, review items 2–3). "Pricing" has no nav link: the pricing
// line states the model (subscription + usage-based calls) without
// amounts, so it is a statement, not a destination.
export default async function LandingPage() {
  let heroReceipt: Awaited<ReturnType<typeof getDemoHeroReceipt>> = null;
  try {
    heroReceipt = await getDemoHeroReceipt();
  } catch {
    heroReceipt = null;
  }
  return (
    <div className="relative min-h-screen overflow-x-hidden bg-paper font-body text-[#3f4a44] antialiased">
      {/* ---------- nav ---------- */}
      <header className="sticky top-0 z-50 border-b border-hairline bg-surface/95">
        <div className="mx-auto flex h-[64px] max-w-[1160px] items-center gap-7 px-6">
          <a href="#top" className="flex flex-none items-center gap-2 text-[1.12rem] font-extrabold text-ink">
            <span aria-hidden="true" className="grid h-7 w-7 place-items-center rounded-lg bg-accent text-[0.9rem] text-white">D</span>
            <span>Due<span className="text-accent">Mate</span></span>
          </a>
          <nav className="ml-auto hidden items-center gap-7 min-[761px]:flex" aria-label="Main">
            <a href="#how" className={NAV}>How it works</a>
            <a href="#features" className={NAV}>Features</a>
            <a href="#trial" className={NAV}>Trial terms</a>
            <a href="/login" className={NAV}>Sign in</a>
            <a href="/register" className="inline-flex min-h-[2.75rem] items-center rounded-lg bg-accent px-4 text-[0.92rem] font-semibold text-white transition hover:bg-accent-panel">
              Create your workspace
            </a>
          </nav>
          <div className="ml-auto flex items-center gap-3 min-[761px]:hidden">
            <a href="/login" className={NAV}>Sign in</a>
            <a href="/register" className="inline-flex min-h-[2.75rem] items-center rounded-lg bg-accent px-3 text-[0.88rem] font-semibold text-white">
              Free trial
            </a>
          </div>
        </div>
      </header>

      <main id="top" className="relative z-[1]">
        {/* ---------- hero (v0.27.0: two columns — the promise, then the
            four money states DueMate keeps apart) ---------- */}
        <section className="mx-auto grid max-w-[1160px] items-center gap-10 px-6 pt-12 max-[600px]:pt-8 min-[961px]:grid-cols-[minmax(0,1.1fr)_minmax(0,0.9fr)]">
          <div>
            <p className="inline-flex items-center gap-2 rounded-full bg-accent-soft px-3 py-1 text-xs font-semibold text-accent">
              <Icon name="shield" className="h-4 w-4" /> Trade credit for Bangladeshi distributors
            </p>
            <h1 className="mt-5 max-w-[620px] text-[clamp(2.2rem,5.4vw,3.5rem)] font-extrabold leading-[1.08] tracking-[-0.03em] text-ink">
              Check the bill, agree a date, and track each payment.
            </h1>
            <p className="mt-5 max-w-[560px] text-[1.05rem] leading-[1.65]">
              Retailers confirm, dispute, or propose a payment date — and promised money stays separate from money received.
            </p>
            <div className="mt-8 flex flex-wrap gap-3">
              <a href="/register" className={`${CTA} bg-accent text-white hover:bg-accent-panel`}>
                Create your workspace <Icon name="arrow" className="h-4 w-4" />
              </a>
              <a href="/login" className={`${CTA} border border-hairline bg-surface text-ink hover:border-accent`}>
                Sign in
              </a>
            </div>
            <p className="mt-4 max-w-[480px] text-[0.88rem] leading-[1.6] text-muted">
              30-day free trial for distributors. Retailers use their controls free, via a private link.
            </p>
          </div>

          <div className="rounded-2xl border border-hairline bg-surface p-5 shadow-card min-[601px]:p-6">
            {/* The taka coin, recoloured (design apply) — 3D via
                LandingClient, static SVG fallback when WebGL is unavailable. */}
            <div className="flex items-center gap-4">
              <div className="relative w-[96px] shrink-0 [&_canvas]:!h-[96px] [&_canvas]:!w-[96px] [&_.landing-coin-fallback]:!h-[96px] [&_.landing-coin-fallback]:!w-[96px]">
                <LandingClient />
                <div className="landing-coin-fallback" aria-hidden="true">
                  <svg viewBox="0 0 100 100"><circle cx="50" cy="50" r="46" fill="#136a4f" stroke="#0d3b2d" strokeWidth="3" /><circle cx="50" cy="50" r="34" fill="none" stroke="#e0f0e8" strokeWidth="2" /><text x="50" y="66" fontSize="42" textAnchor="middle" fill="#f4f6f5" fontWeight="bold">{"\u09f3"}</text></svg>
                </div>
              </div>
              <div>
                <p className="text-sm font-semibold text-ink">Four states, never mixed</p>
                <p className="mt-0.5 text-[0.85rem] text-muted">Only the last one reduces what a retailer owes.</p>
              </div>
            </div>
            <ol className="mt-5 space-y-2">
              {STATES.map((st, i) => (
                <li key={st.label} className="flex items-center gap-3 rounded-xl border border-hairline px-3 py-2.5">
                  <span className={`grid h-8 w-8 shrink-0 place-items-center rounded-lg ${st.tint}`}><Icon name={st.icon} className="h-[18px] w-[18px]" /></span>
                  <span className="min-w-0 flex-1">
                    <span className="block text-[0.92rem] font-semibold text-ink">{st.label}</span>
                    <span className="block text-[0.8rem] text-muted">{st.note}</span>
                  </span>
                  <span className="text-xs font-semibold text-muted">{i + 1}</span>
                </li>
              ))}
            </ol>
          </div>
        </section>

          {/* v0.12.0, §16 item 10: the fake payout-schedule card is
              deleted — DueMate resolves receivables; it does not
              schedule payouts, and the card said otherwise. Nothing
              replaces it here; the hero stands on its own. */}

          {/* v0.12.1, post-§16 owner-approved batch (audit J-P2-01):
              the hero artefact is REAL — the latest receipt on the
              demo seed (kept promise + its receipt code, read from
              the database at request time). It renders only on demo
              seed data; on any other database it is absent, never
              faked. The seed's LOCKED promise carries no receipt
              (receipts mint on KEPT), so the artefact is the kept
              promise + DM-1042. */}
          {heroReceipt && (
            <div className="mx-auto mt-8 max-w-[1160px] px-6">
              <div className="flex flex-wrap items-center gap-x-5 gap-y-3 rounded-xl border border-accent/30 bg-accent-soft px-5 py-4 text-left">
                <span className="grid h-9 w-9 shrink-0 place-items-center rounded-lg bg-surface text-accent"><Icon name="receipt" /></span>
                <div className="min-w-0 flex-1">
                  <p className="text-xs font-semibold text-accent">
                    Synthetic sample · commitment receipt
                  </p>
                  <p className="mt-0.5 text-[0.95rem] leading-relaxed text-ink">
                    {heroReceipt.shop_name} · {heroReceipt.invoice_number} · {formatTaka(heroReceipt.amount)} ·{" "}
                    {formatDateBD(heroReceipt.promised_date)} · Receipt <span className="font-bold text-accent">{heroReceipt.code}</span>
                  </p>
                </div>
                <a
                  href={`/receipts/verify?code=${heroReceipt.code}`}
                  className="inline-flex min-h-10 items-center rounded-lg bg-vault-gold px-4 text-sm font-semibold text-white"
                  style={{ color: "#ffffff", textDecoration: "none" }}
                >
                  Check this receipt — anyone can verify it →
                </a>
              </div>
            </div>
          )}

        {/* ---------- who uses it (v0.21.1) ---------- */}
        <section className="mx-auto max-w-[1160px] px-6 pt-16 max-[600px]:pt-12" aria-labelledby="who-heading">
          <h2 id="who-heading" className={EYEBROW}>
            Who uses DueMate
          </h2>
          <div className="mt-5 grid grid-cols-1 gap-4 text-left min-[761px]:grid-cols-3">
            {WHO.map((w) => (
              <div key={w.title} className={CARD}>
                <span className="grid h-10 w-10 place-items-center rounded-xl bg-accent-soft text-accent"><Icon name={w.icon} /></span>
                <h3 className="mt-4 text-[1.02rem] font-bold text-ink">{w.title}</h3>
                <p className="mt-1.5 text-[0.92rem] leading-[1.55] text-muted">{w.text}</p>
              </div>
            ))}
          </div>
        </section>

        {/* ---------- how it works ---------- */}
        <section className="mx-auto max-w-[1160px] px-6 pt-16 max-[600px]:pt-12" id="how">
          <div className="rv max-w-[640px]">
            <p className={EYEBROW}>
              How it works
            </p>
            <h2 className={H2}>
              Three steps, each one checked by a person.
            </h2>
          </div>
          <ol className="mt-8 grid grid-cols-1 gap-4 text-left min-[901px]:grid-cols-3">
            {STEPS.map((st, i) => (
              <li key={st.title} className={`rv ${CARD}`}>
                <div className="flex items-center gap-3">
                  <span className="grid h-9 w-9 place-items-center rounded-full bg-accent text-sm font-bold text-white">{i + 1}</span>
                  <Icon name={st.icon} className="h-5 w-5 text-accent" />
                </div>
                <h3 className="mt-4 text-[1.05rem] font-bold text-ink">{st.title}</h3>
                <p className="mt-1.5 text-[0.92rem] leading-[1.55] text-muted">{st.text}</p>
              </li>
            ))}
          </ol>
        </section>

        {/* ---------- features ---------- */}
        <section className="mx-auto max-w-[1160px] px-6 pt-16 max-[600px]:pt-12" id="features">
          <div className="rv max-w-[640px]">
            <p className={EYEBROW}>
              The essentials
            </p>
            <h2 className={H2}>
              Every taka owed, accounted for.
            </h2>
          </div>
          <div className="mt-8 grid grid-cols-1 gap-4 text-left min-[601px]:grid-cols-2 min-[1025px]:grid-cols-4">
            {FEATURES.map((f) => (
              <div key={f.title} className={`rv ${CARD}`}>
                <span className="grid h-10 w-10 place-items-center rounded-xl bg-accent-soft text-accent"><Icon name={f.icon} /></span>
                <h3 className="mt-4 text-base font-bold text-ink">{f.title}</h3>
                <p className="mt-1.5 text-[0.9rem] leading-[1.55] text-muted">{f.text}</p>
              </div>
            ))}
          </div>
        </section>

        {/* ---------- why a retailer can trust it (v0.21.1) ---------- */}
        <section className="mx-auto max-w-[1160px] px-6 pt-16 max-[600px]:pt-12" id="trust" aria-labelledby="trust-heading">
          <div className="max-w-[640px]">
            <p className={EYEBROW}>
              Retailer control and financial integrity
            </p>
            <h2 id="trust-heading" className={H2}>
              The retailer decides. DueMate only counts real money.
            </h2>
          </div>
          <div className="mt-8 grid grid-cols-1 gap-4 text-left min-[901px]:grid-cols-2">
            <div className={CARD}>
              <h3 className="flex items-center gap-2 text-base font-bold text-ink"><Icon name="shop" className="h-5 w-5 text-accent" />What the retailer controls</h3>
              <ul className="mt-4 space-y-2.5 text-[0.92rem] leading-[1.5]">
                {CONTROLS.map((t) => <li key={t} className="flex gap-2.5"><Icon name="check" className="mt-0.5 h-[18px] w-[18px] text-accent" /><span>{t}</span></li>)}
              </ul>
            </div>
            <div className={CARD}>
              <h3 className="flex items-center gap-2 text-base font-bold text-ink"><Icon name="shield" className="h-5 w-5 text-accent" />What DueMate refuses to count</h3>
              <ul className="mt-4 space-y-2.5 text-[0.92rem] leading-[1.5]">
                {REFUSES.map((t) => <li key={t} className="flex gap-2.5"><span aria-hidden="true" className="mt-[3px] grid h-[18px] w-[18px] shrink-0 place-items-center rounded-full border-[1.8px] border-[#a1261b] text-[11px] font-bold leading-none text-[#a1261b]">×</span><span>{t}</span></li>)}
              </ul>
            </div>
          </div>
        </section>

        {/* ---------- what you can use today (v0.21.1) — a status list,
            each row with a worded chip (never colour alone) ---------- */}
        <section className="mx-auto max-w-[1160px] px-6 pt-16 max-[600px]:pt-12" id="status" aria-labelledby="status-heading">
          <h2 id="status-heading" className={H2}>
            What you can use today
          </h2>
          <div className="mt-6 overflow-x-auto rounded-xl border border-hairline bg-surface shadow-card">
            <table className="w-full border-collapse text-left text-[0.92rem]">
              <caption className="sr-only">Capability status as of December 2026</caption>
              <thead>
                <tr className="border-b border-hairline bg-[#f7f9f8] text-xs text-muted">
                  <th scope="col" className="px-4 py-2.5 font-semibold">Capability</th>
                  <th scope="col" className="px-4 py-2.5 font-semibold">Status</th>
                </tr>
              </thead>
              <tbody>
                {CAPABILITIES.map((c, i) => (
                  <tr key={c.what} className={i < CAPABILITIES.length - 1 ? "border-b border-hairline" : ""}>
                    <td className="px-4 py-3 align-top">{c.what}</td>
                    <td className="px-4 py-3 align-top"><span className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-[0.8rem] font-semibold ring-1 ring-inset ${c.chip}`}><span aria-hidden="true">{c.mark}</span>{c.status}</span></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>

        {/* ---------- trial terms (v0.21.1) + pricing statement ---------- */}
        <section className="mx-auto max-w-[1160px] px-6 pt-16 max-[600px]:pt-12" id="trial" aria-labelledby="trial-heading">
          <div className="rounded-2xl border border-hairline bg-surface p-6 text-left shadow-card min-[601px]:p-8">
            <h2 id="trial-heading" className="text-[1.35rem] font-extrabold text-ink">Free trial terms</h2>
            <dl className="mt-5 grid grid-cols-2 gap-3 min-[761px]:grid-cols-4">
              {TRIAL.map(([k, v]) => (
                <div key={k} className="rounded-xl bg-paper px-4 py-3"><dt className="text-[0.8rem] text-muted">{k}</dt><dd className="mt-0.5 text-lg font-bold text-ink">{v}</dd></div>
              ))}
            </dl>
            <ul className="mt-5 grid gap-2 text-[0.9rem] leading-[1.55] min-[761px]:grid-cols-2">
              <li className="flex gap-2"><Icon name="check" className="mt-0.5 h-[18px] w-[18px] text-accent" />An import over a limit is refused whole — nothing half-saved.</li>
              <li className="flex gap-2"><Icon name="check" className="mt-0.5 h-[18px] w-[18px] text-accent" />No card at signup.</li>
              <li className="flex gap-2"><Icon name="check" className="mt-0.5 h-[18px] w-[18px] text-accent" />No SMS code. Your mobile number is your sign-in name, unverified until we confirm it before approval.</li>
              <li className="flex gap-2"><Icon name="check" className="mt-0.5 h-[18px] w-[18px] text-accent" />Approval unlocks bKash links and lifts trial limits. The Bangla AI conversation stays practice-only either way.</li>
            </ul>
            <p className="mt-5 border-t border-hairline pt-4 text-[0.9rem] text-muted" id="pricing">
              <b className="font-bold text-ink">Pricing:</b> not set yet — a monthly subscription plus
              usage pricing agreed with pilot distributors before anyone is charged.
            </p>
          </div>
        </section>

        {/* ---------- final CTA ---------- */}
        <section className="mx-auto max-w-[1160px] px-6 pb-4 pt-16 max-[600px]:pt-12" id="start">
          <div className="flex flex-wrap items-center justify-between gap-6 rounded-2xl bg-accent-deep px-6 py-8 text-white min-[601px]:px-10">
            <div className="max-w-[560px]">
              <h2 className="text-[clamp(1.5rem,3.6vw,2.1rem)] font-extrabold leading-[1.15] tracking-[-0.02em]">
                Start with the khata you already keep.
              </h2>
              <p className="mt-2 text-white/80">
                Nothing is shared with a retailer until you send it.
              </p>
            </div>
            <div className="flex flex-wrap gap-3">
              <a href="/register" className={`${CTA} bg-white text-accent-deep hover:bg-accent-soft`}>
                Create your workspace
              </a>
              <a href="/login" className={`${CTA} border border-white/30 text-white hover:bg-white/10`}>
                Sign in
              </a>
            </div>
          </div>
        </section>
      </main>

      <footer className="relative z-[1] mt-16 border-t border-hairline bg-surface pb-8 pt-6">
        <div className="mx-auto flex max-w-[1160px] flex-wrap items-center justify-between gap-[18px] px-6">
          <span className="font-extrabold text-ink">
            Due<span className="text-accent">Mate</span>
          </span>
          <nav className="flex flex-wrap gap-x-6 gap-y-1" aria-label="Footer">
            <a href="#how" className={FOOT}>
              How it works
            </a>
            <a href="#features" className={FOOT}>
              Features
            </a>
            <a href="/login" className={FOOT}>
              Sign in
            </a>
            <a href="/privacy" className={FOOT}>
              Privacy
            </a>
            <a href="/terms" className={FOOT}>
              Terms
            </a>
            <a href="/docs" className={FOOT}>
              Docs
            </a>
          </nav>
          <p className="w-full text-xs text-muted">
            © 2026 DueMate
          </p>
        </div>
      </footer>
    </div>
  );
}

// v0.27.0 — the landing's content as data, so each section renders as
// cards/rows instead of paragraphs. Every statement is the same claim the
// page made before, shortened; limitations are kept word for word where
// they set expectations (AI practice-only, no automated calls, bKash sandbox).
const NAV = "inline-flex min-h-[2.75rem] items-center px-0.5 text-[0.92rem] font-medium text-muted hover:text-ink";
const FOOT = "inline-flex min-h-[2.25rem] items-center py-2 text-[0.88rem] text-muted hover:text-ink";
const CTA = "inline-flex min-h-12 items-center justify-center gap-2 rounded-lg px-6 text-base font-semibold transition active:translate-y-[1px]";
const CARD = "rounded-xl border border-hairline bg-surface p-5 shadow-card";
const EYEBROW = "text-sm font-semibold text-accent";
const H2 = "mt-2 text-[clamp(1.6rem,3.8vw,2.25rem)] font-extrabold leading-[1.15] tracking-[-0.02em] text-ink";

const STATES: { label: string; note: string; icon: IconName; tint: string }[] = [
  { label: "Proposed", note: "Terms sent — waiting for the retailer", icon: "agreements", tint: "bg-[#e8eef6] text-[#24466b]" },
  { label: "Confirmed commitment", note: "The retailer agreed — still not money", icon: "calendar", tint: "bg-[#fbf1d3] text-[#6b4a00]" },
  { label: "Reported cash", note: "Recorded by staff — pending until the owner confirms", icon: "wallet", tint: "bg-[#eef1ef] text-[#585d55]" },
  { label: "Verified payment", note: "Confirmed and allocated — the balance goes down", icon: "check", tint: "bg-accent-soft text-accent" },
];

const WHO: { title: string; text: string; icon: IconName }[] = [
  { title: "Distributor owner", text: "Every open invoice, every dispute, and which money has really arrived. Approves cash.", icon: "chart" },
  { title: "Collection staff", text: "A ranked follow-up list of overdue invoices. Record cash, log problems, hand disputes to the owner.", icon: "followup" },
  { title: "Retailer", text: "Opens a private link — no app, no account. Confirms, disputes, or proposes a date.", icon: "shop" },
];

const STEPS: { title: string; text: string; icon: IconName }[] = [
  { title: "Bring your khata in", text: "Import invoices or photograph the khata. You confirm each entry before it counts.", icon: "upload" },
  { title: "Both sides confirm", text: "The retailer confirms, disputes, or proposes an amount and date — within a weekly limit they set themselves.", icon: "agreements" },
  { title: "Paid, matched, receipted", text: "A promise is not a payment. Cash counts only after the owner confirms it.", icon: "receipt" },
];

const FEATURES: { title: string; text: string; icon: IconName }[] = [
  { title: "Promise Lock", text: "One weekly limit for all of a retailer's commitments. Only the workspace owner sees the figure; other staff see only whether a proposal fits.", icon: "shield" },
  { title: "Khata import", text: "Photograph a page or upload a sheet. Every row is shown for correction; nothing is saved until you confirm.", icon: "upload" },
  { title: "Verified receipts", text: "Matched first, then settled. Commitments and verified payments carry separate receipts anyone can check.", icon: "receipt" },
  { title: "Shared view", text: "Both sides, same record. Disputes pause collection until a person resolves them.", icon: "users" },
];

const CONTROLS = [
  "Confirm the balance, or dispute it — a dispute stops collection on that invoice.",
  "Propose a different amount and date; nothing is agreed until they confirm the read-back.",
  "Decline further collection contact; DueMate stops, and a later call is refused.",
  "Ask for a person instead of the assistant at any point.",
  "Share a weekly limit only by their own consent — the figure is shown to the workspace owner only, never to other staff.",
];

const REFUSES = [
  "A promise is not a payment.",
  "Cash a collector reports is pending until the owner confirms it.",
  "Sample or simulated payments never enter collected totals.",
  "A written-off amount is not collected money.",
  "Old payment records are never edited away: decisions are appended, and reopening an invoice asks the retailer to re-confirm only the unverified remainder.",
];

const CAP_OK = "bg-[#e3f1e6] text-[#1d5b2c] ring-[#bcdcc4]";
const CAP_WARN = "bg-[#fbf1d3] text-[#6b4a00] ring-[#ecd894]";
const CAP_NO = "bg-[#eef1ef] text-[#585d55] ring-[#dde3df]";
const CAPABILITIES = [
  { what: "Retailer records, khata import, retailer links, disputes, cash recording, owner review", status: "Open during the trial", chip: CAP_OK, mark: "✓" },
  { what: "Bangla AI practice conversation in the browser (staff training only — it never commits a real retailer)", status: "Practice only; needs AI configured by the operator", chip: CAP_WARN, mark: "◐" },
  { what: "bKash payment links", status: "After approval; tested against the bKash sandbox only", chip: CAP_WARN, mark: "◐" },
  { what: "Automated outbound phone calls", status: "Not offered — live calling has not been demonstrated", chip: CAP_NO, mark: "—" },
  { what: "Independent accuracy figures for Bangla understanding", status: "Not yet available — evaluation is being prepared", chip: CAP_NO, mark: "—" },
];

const TRIAL: [string, string][] = [["Length", "30 days"], ["Shops", "Up to 20"], ["Invoices", "Up to 100"], ["Bangla AI practice conversation", "Training only"]];
