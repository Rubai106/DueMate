import type { Metadata } from "next";
import { getDemoHeroReceipt } from "@/lib/db";
import { formatDateBD } from "@/lib/dates";
import { formatTaka } from "@/lib/format";
import LandingClient from "./LandingClient";
import Wordmark from "./Wordmark";
import { Icon } from "./dashboard/icons";
import { Chip, type Tone } from "./dashboard/kit";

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

// v0.28.0 — the page is built around one picture: Promise → Confirm → Report
// → Verify, with the balance under each step, because "a promise is not a
// payment" is what makes DueMate different. Before that it was five rows of
// near-identical cards. Every limitation the page stated is still stated.
//
// No session needed. "Pricing" has no nav link: the pricing line states the
// model without amounts, so it is a statement, not a destination.
export default async function LandingPage() {
  let heroReceipt: Awaited<ReturnType<typeof getDemoHeroReceipt>> = null;
  try {
    heroReceipt = await getDemoHeroReceipt();
  } catch {
    heroReceipt = null;
  }
  return (
    <div className="relative min-h-screen overflow-x-clip bg-surface font-body text-[#3f4a44] antialiased">
      <header className="sticky top-0 z-40 border-b border-hairline bg-surface">
        <div className={`${WRAP} flex h-16 items-center gap-6`}>
          <Wordmark size="md" href="#top" />
          <nav className="ml-6 hidden items-center gap-6 min-[901px]:flex" aria-label="Main">
            <a href="#how" className={NAV}>How it works</a>
            <a href="#features" className={NAV}>Features</a>
            <a href="#status" className={NAV}>What works today</a>
            <a href="#trial" className={NAV}>Trial terms</a>
          </nav>
          <div className="ml-auto flex items-center gap-3 sm:gap-5">
            <a href="/login" className={NAV}>Sign in</a>
            <a href="/register" className="inline-flex min-h-11 items-center rounded-lg bg-accent px-4 text-[0.92rem] font-semibold text-white transition-colors hover:bg-accent-panel">
              <span className="sm:hidden">Free trial</span><span className="hidden sm:inline">Create your workspace</span>
            </a>
          </div>
        </div>
      </header>

      <main id="top">
        {/* ---------- hero: the promise on the left, the product on the right ---------- */}
        <section className="border-b border-hairline bg-paper">
          <div className={`${WRAP} grid items-center gap-x-12 gap-y-10 py-10 sm:py-14 min-[1025px]:grid-cols-[minmax(0,1fr)_minmax(0,1.08fr)] min-[1025px]:py-16`}>
            <div>
              <p className="text-sm font-semibold text-accent">For distributors in Bangladesh who sell on credit</p>
              <h1 className="mt-3 max-w-[15ch] text-[clamp(2.1rem,4.6vw,3.3rem)] font-extrabold leading-[1.08] tracking-[-0.03em] text-ink [text-wrap:balance] min-[601px]:max-w-[18ch]">
                Check the bill, agree a date, and track each payment.
              </h1>
              <p className="mt-5 max-w-[34rem] text-[1.05rem] leading-[1.65]">
                Follow up retailer dues without pressure. Retailers confirm, dispute, or propose a payment date — and promised money stays separate from money received.
              </p>
              <div className="mt-7 flex flex-wrap gap-3">
                <a href="/register" className={`${CTA} bg-accent text-white hover:bg-accent-panel`}>Create your workspace</a>
                <a href="/login" className={`${CTA} border border-[#c9d3cd] bg-surface text-ink hover:border-accent`}>Sign in</a>
              </div>
              <p className="mt-4 text-[0.88rem] text-muted">30-day free trial, no card. Retailers use their controls free, via a private link.</p>
            </div>
            <Preview />
          </div>
        </section>

        {/* ---------- the workflow: one bill, four steps, one balance ---------- */}
        <section className={`${WRAP} pt-16`} id="how" aria-labelledby="how-heading">
          <div className="flex items-center justify-between gap-6">
            <div>
              <h2 id="how-heading" className={H2}>A promise is not a payment.</h2>
              <p className="mt-3 max-w-[38rem] text-[1.02rem] leading-[1.6]">Follow one ৳15,000 bill. The balance does not move until the money is verified.</p>
            </div>
            {/* The taka coin — 3D via LandingClient, static SVG when WebGL is unavailable. */}
            <div className="relative hidden w-[104px] shrink-0 sm:block [&_.landing-coin-fallback]:!h-[104px] [&_.landing-coin-fallback]:!w-[104px] [&_canvas]:!h-[104px] [&_canvas]:!w-[104px]">
              <LandingClient />
              <div className="landing-coin-fallback" aria-hidden="true">
                <svg viewBox="0 0 100 100"><circle cx="50" cy="50" r="46" fill="#136a4f" stroke="#0d3b2d" strokeWidth="3" /><circle cx="50" cy="50" r="34" fill="none" stroke="#e0f0e8" strokeWidth="2" /><text x="50" y="66" fontSize="42" textAnchor="middle" fill="#f4f6f5" fontWeight="bold">{"\u09f3"}</text></svg>
              </div>
            </div>
          </div>
          <ol className="mt-8 grid overflow-hidden rounded-xl border border-hairline min-[901px]:grid-cols-4">
            {STEPS.map((st, i) => (
              <li key={st.title} className={`flex flex-col border-hairline max-[900px]:[&:not(:last-child)]:border-b min-[901px]:[&:not(:last-child)]:border-r ${i === 3 ? "bg-accent-soft" : "bg-surface"}`}>
                <div className="flex-1 p-5">
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="text-[1.1rem] font-bold text-ink"><span className="mr-2 text-accent">{i + 1}</span>{st.title}</h3>
                    <Chip tone={st.tone}>{st.chip}</Chip>
                  </div>
                  <p className="mt-3 text-[0.94rem] font-semibold text-ink">{st.lead}</p>
                  <p className="mt-1 text-[0.92rem] leading-[1.55]">{st.text}</p>
                </div>
                <p className={`flex items-baseline justify-between gap-2 border-t px-5 py-3 text-[0.82rem] ${i === 3 ? "border-[#bfdccd] text-[#33463c]" : "border-hairline text-muted"}`}>
                  Still owed <b className={`text-[1.15rem] font-bold tabular-nums ${i === 3 ? "text-accent" : "text-ink"}`}>{st.owed}</b>
                </p>
              </li>
            ))}
          </ol>
          <p className="mt-2 text-xs text-muted">Sample figures.</p>

          {/* What can interrupt those four steps — the retailer's side. */}
          <dl className="mt-6 grid gap-x-10 gap-y-5 min-[901px]:grid-cols-3">
            {EXCEPTIONS.map(([k, v]) => (
              <div key={k} className="border-l-2 border-accent pl-4">
                <dt className="font-bold text-ink">{k}</dt>
                <dd className="mt-1 text-[0.92rem] leading-[1.55]">{v}</dd>
              </div>
            ))}
          </dl>

          {/* v0.12.1 (audit J-P2-01): a REAL record from the sample seed, read
              at request time. On any other database it is absent, never faked. */}
          {heroReceipt && (
            <div className="mt-10 flex flex-wrap items-center gap-x-6 gap-y-3 rounded-xl border border-hairline bg-paper px-5 py-4">
              <div className="min-w-0 flex-1 basis-[18rem]">
                <p className="text-xs font-semibold text-accent">Synthetic sample · commitment receipt</p>
                <p className="mt-0.5 text-[0.95rem] text-ink">
                  {heroReceipt.shop_name} · {heroReceipt.invoice_number} · {formatTaka(heroReceipt.amount)} · {formatDateBD(heroReceipt.promised_date)} · Receipt <b className="font-bold">{heroReceipt.code}</b>
                </p>
              </div>
              <a href={`/receipts/verify?code=${heroReceipt.code}`} className="inline-flex min-h-11 items-center rounded-lg border border-[#c9d3cd] bg-surface px-4 text-sm font-semibold text-ink transition-colors hover:border-accent">
                Check this receipt — anyone can verify it
              </a>
            </div>
          )}
        </section>

        {/* ---------- features and who uses them ---------- */}
        <section className={`${WRAP} grid gap-x-16 gap-y-10 pt-16 min-[901px]:grid-cols-2 min-[901px]:pt-20`} id="features">
          <div>
            <h2 className={H2}>Every taka owed, accounted for.</h2>
            <dl className="mt-6 divide-y divide-hairline border-y border-hairline">
              {FEATURES.map(([k, v]) => (
                <div key={k} className="grid gap-x-6 gap-y-1 py-4 sm:grid-cols-[9.5rem_minmax(0,1fr)]">
                  <dt className="font-bold text-ink">{k}</dt>
                  <dd className="text-[0.94rem] leading-[1.55]">{v}</dd>
                </div>
              ))}
            </dl>
          </div>
          <div>
            <h2 className={H2}>Who uses DueMate</h2>
            <dl className="mt-6 divide-y divide-hairline border-y border-hairline">
              {WHO.map(([k, v]) => (
                <div key={k} className="grid gap-x-6 gap-y-1 py-4 sm:grid-cols-[9.5rem_minmax(0,1fr)]">
                  <dt className="font-bold text-ink">{k}</dt>
                  <dd className="text-[0.94rem] leading-[1.55]">{v}</dd>
                </div>
              ))}
            </dl>
          </div>
        </section>

        {/* ---------- why a retailer can trust it (v0.21.1) ---------- */}
        <section className="mt-16 border-y border-hairline bg-paper min-[901px]:mt-20" id="trust" aria-labelledby="trust-heading">
          <div className={`${WRAP} py-14`}>
            <h2 id="trust-heading" className={H2}>The retailer decides. DueMate only counts real money.</h2>
            <div className="mt-8 grid gap-x-16 gap-y-8 min-[901px]:grid-cols-2">
              <div>
                <h3 className="font-bold text-ink">What the retailer controls</h3>
                <ul className="mt-3 space-y-2.5 text-[0.94rem] leading-[1.55]">
                  {CONTROLS.map((t) => <li key={t} className="flex gap-2.5"><Icon name="check" className="mt-[3px] h-[18px] w-[18px] shrink-0 text-accent" /><span>{t}</span></li>)}
                </ul>
              </div>
              <div>
                <h3 className="font-bold text-ink">What DueMate refuses to count</h3>
                <ul className="mt-3 space-y-2.5 text-[0.94rem] leading-[1.55]">
                  {REFUSES.map((t) => <li key={t} className="flex gap-2.5"><span aria-hidden="true" className="mt-[4px] grid h-[17px] w-[17px] shrink-0 place-items-center rounded-full border-[1.6px] border-[#a1261b] text-[11px] font-bold leading-none text-[#a1261b]">×</span><span>{t}</span></li>)}
                </ul>
              </div>
            </div>
          </div>
        </section>

        {/* ---------- what you can use today (v0.21.1) — every row has a
            worded status, never colour alone ---------- */}
        <section className={`${WRAP} pt-16`} id="status" aria-labelledby="status-heading">
          <h2 id="status-heading" className={H2}>What you can use today</h2>
          <div className="mt-6 overflow-hidden rounded-xl border border-hairline">
            <table className="w-full border-collapse text-left text-[0.94rem]">
              <caption className="sr-only">Capability status as of December 2026</caption>
              <thead className="max-sm:sr-only">
                <tr className="bg-[#f7f9f8] text-xs text-muted">
                  <th scope="col" className="w-[42%] px-5 py-2.5 font-semibold">Capability</th>
                  <th scope="col" className="w-[9.5rem] px-5 py-2.5 font-semibold">Status</th>
                  <th scope="col" className="px-5 py-2.5 font-semibold">Good to know</th>
                </tr>
              </thead>
              <tbody>
                {CAPABILITIES.map((c) => (
                  <tr key={c.what} className="border-t border-hairline max-sm:block max-sm:px-4 max-sm:py-3 max-sm:first:border-t-0">
                    <td className="px-5 py-3.5 font-medium text-ink max-sm:block max-sm:p-0">{c.what}</td>
                    <td className="px-5 py-3.5 max-sm:block max-sm:px-0 max-sm:py-1.5"><Chip tone={c.tone}>{c.status}</Chip></td>
                    <td className="px-5 py-3.5 max-sm:block max-sm:p-0">{c.note}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>

        {/* ---------- trial terms (v0.21.1) + pricing statement ---------- */}
        <section className={`${WRAP} grid gap-x-16 gap-y-8 pt-16 min-[901px]:grid-cols-[minmax(0,1fr)_minmax(0,1.25fr)] min-[901px]:pt-20`} id="trial" aria-labelledby="trial-heading">
          <div>
            <h2 id="trial-heading" className={H2}>Free trial terms</h2>
            <dl className="mt-6 grid grid-cols-3 gap-4 border-y border-hairline py-5">
              {TRIAL.map(([k, v]) => (
                <div key={k}><dt className="text-[0.82rem] text-muted">{k}</dt><dd className="mt-0.5 text-[1.35rem] font-extrabold tracking-[-0.02em] text-ink sm:text-[1.6rem]">{v}</dd></div>
              ))}
            </dl>
            <p className="mt-5 text-[0.94rem] leading-[1.6]" id="pricing">
              <b className="font-bold text-ink">Pricing:</b> not set yet — a monthly subscription plus usage pricing agreed with pilot distributors before anyone is charged.
            </p>
          </div>
          <dl className="grid content-start gap-x-10 gap-y-6 sm:grid-cols-2">
            {TERMS.map(([k, v]) => (
              <div key={k}><dt className="font-bold text-ink">{k}</dt><dd className="mt-1 text-[0.92rem] leading-[1.55]">{v}</dd></div>
            ))}
          </dl>
        </section>

        {/* ---------- one closing call ---------- */}
        <section className="mt-16 bg-accent-deep text-white min-[901px]:mt-20" id="start" aria-labelledby="start-heading">
          <div className={`${WRAP} flex flex-wrap items-center justify-between gap-6 py-12`}>
            <div>
              <h2 id="start-heading" className="text-[clamp(1.5rem,3vw,2rem)] font-extrabold leading-[1.15] tracking-[-0.02em]">Start with the khata you already keep.</h2>
              <p className="mt-2 text-white/85">Nothing is shared with a retailer until you send it.</p>
            </div>
            <a href="/register" className={`${CTA} bg-white text-accent-deep hover:bg-accent-soft`}>Create your workspace</a>
          </div>
        </section>
      </main>

      <footer className="bg-surface py-7">
        <div className={`${WRAP} flex flex-wrap items-center justify-between gap-x-8 gap-y-3`}>
          <p className="text-sm text-muted">© 2026 DueMate</p>
          <nav className="flex flex-wrap gap-x-6" aria-label="Footer">
            <a href="/login" className={FOOT}>Sign in</a>
            <a href="/privacy" className={FOOT}>Privacy</a>
            <a href="/terms" className={FOOT}>Terms</a>
            <a href="/docs" className={FOOT}>Docs</a>
          </nav>
        </div>
      </footer>
    </div>
  );
}

// The product as it looks, drawn in HTML so it stays sharp and never goes
// stale as a screenshot would. One image to assistive technology: nothing in
// it is a control.
function Preview() {
  return (
    <figure className="min-w-0">
      <div role="img" aria-label="Sample screens. Staff see New Market Store, invoice INV-218, still owing 15,000 taka: a 10,000 taka promise confirmed by the retailer, and 10,000 taka cash reported and waiting for the owner. The retailer sees the same bill on their phone and can confirm it, report a problem, or say when they can pay."
        className="relative rounded-xl border border-[#d3dcd7] bg-surface shadow-pop sm:mr-10 sm:mb-10">
        <div className="flex items-center justify-between gap-3 border-b border-hairline px-4 py-2.5 text-[0.8rem]">
          <span className="font-semibold text-ink">Follow-up <span className="font-normal text-muted">› New Market Store</span></span>
          <span className="rounded-md bg-[#fdf6e2] px-2 py-0.5 text-[0.72rem] font-semibold text-[#5c4200] ring-1 ring-inset ring-[#ecd894]">Sample data</span>
        </div>
        <div className="px-4 pb-5 pt-4 sm:px-5 sm:pb-6 sm:pr-[13.5rem]">
          <p className="text-[0.8rem] text-muted">INV-218 · 7 days overdue</p>
          <p className="mt-0.5 text-[1.9rem] font-extrabold leading-tight tracking-[-0.02em] text-ink tabular-nums">৳15,000</p>
          <p className="text-[0.8rem] text-muted">still owed</p>
          <ul className="mt-4 divide-y divide-hairline border-y border-hairline text-[0.85rem]">
            {PREVIEW.map((r) => (
              <li key={r.t} className="py-2.5">
                <span className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1"><b className="font-semibold text-ink">{r.t}</b><Chip tone={r.tone}>{r.s}</Chip></span>
                <span className="mt-0.5 block text-[0.78rem] text-muted">{r.d}</span>
              </li>
            ))}
          </ul>
          <span className="mt-4 inline-flex h-10 items-center rounded-lg bg-accent px-4 text-[0.85rem] font-semibold text-white">Verify ৳10,000 cash</span>
        </div>
        {/* The retailer's phone: the same bill, their choices. */}
        <div className="border-t border-hairline bg-paper p-4 sm:absolute sm:-bottom-10 sm:-right-10 sm:w-[14.5rem] sm:rounded-2xl sm:border sm:border-[#c3cfc8] sm:shadow-pop">
          <p className="text-[0.72rem] font-semibold text-accent">The retailer’s private link</p>
          <p className="mt-2 flex items-baseline justify-between text-ink"><span className="text-[0.82rem] font-semibold">INV-218</span><b className="text-[1.1rem] font-extrabold tabular-nums">৳15,000</b></p>
          <ul className="mt-2.5 grid gap-1.5 text-[0.76rem] font-semibold text-ink">
            {["The amount is right — confirm it", "Something is wrong — report it", "Say when I can pay, or ask for help"].map((t) => <li key={t} className="rounded-lg border border-hairline bg-surface px-2.5 py-2 [text-wrap:balance]">{t}</li>)}
          </ul>
        </div>
      </div>
    </figure>
  );
}

const WRAP = "mx-auto w-full max-w-[1240px] px-5 sm:px-8";
const NAV = "inline-flex min-h-11 items-center whitespace-nowrap text-[0.92rem] font-medium text-[#3f4a44] hover:text-accent";
const FOOT = "inline-flex min-h-11 items-center text-[0.9rem] text-muted hover:text-ink";
const CTA = "inline-flex min-h-12 items-center justify-center rounded-lg px-6 text-base font-semibold transition-colors";
const H2 = "text-[clamp(1.55rem,3vw,2.1rem)] font-extrabold leading-[1.18] tracking-[-0.02em] text-ink";

// The content as data. Every statement is a claim the page made before (or
// one the product's own pages state), shortened; limitations keep their words.
const PREVIEW: { t: string; s: string; d: string; tone: Tone }[] = [
  { t: "Promise · ৳10,000", s: "Confirmed", d: "By the retailer, on their own link", tone: "info" },
  { t: "Cash · ৳10,000", s: "Reported", d: "Waiting for the owner to verify", tone: "warn" },
];

const STEPS: { title: string; chip: string; tone: Tone; lead: string; text: string; owed: string }[] = [
  { title: "Promise", chip: "Proposed", tone: "muted", lead: "৳10,000 by Friday", text: "Promise Lock checks it against the weekly limit the retailer set. Over the limit, it is refused.", owed: "৳15,000" },
  { title: "Confirm", chip: "Agreed", tone: "info", lead: "The retailer says yes", text: "On their private link, or in person with staff recording the answer. No answer, no agreement.", owed: "৳15,000" },
  { title: "Report", chip: "Not verified", tone: "warn", lead: "Staff record ৳10,000 cash", text: "Cash a collector reports is pending until the owner confirms it.", owed: "৳15,000" },
  { title: "Verify", chip: "Verified", tone: "ok", lead: "The owner confirms it arrived", text: "Matched to the bill, and a receipt is issued. Now the balance goes down.", owed: "৳5,000" },
];

const EXCEPTIONS: [string, string][] = [
  ["A dispute comes first", "Disputes pause collection on that invoice until a person resolves them."],
  ["Commitments go both ways", "If the distributor delivers late, the retailer’s payment date moves too."],
  ["No is an answer", "A retailer can decline further contact. DueMate stops, and a later call is refused."],
];

const WHO: [string, string][] = [
  ["Distributor owner", "Sees every open invoice, every dispute, and which money has really arrived. Approves cash."],
  ["Collection staff", "Work from a ranked list of overdue invoices, record cash, and hand disputes to the owner."],
  ["Retailer", "Opens a private link — no app, no account. Confirms, disputes, or proposes a date."],
];

const FEATURES: [string, string][] = [
  ["Promise Lock", "One weekly limit for all of a retailer’s commitments. Only the workspace owner sees the figure; other staff see only whether a proposal fits."],
  ["Khata import", "Photograph a page or upload a sheet. Every row is shown for correction; nothing is saved until you confirm."],
  ["Verified receipts", "Commitments and verified payments carry separate receipts anyone can check."],
];

const CONTROLS = [
  "Confirm the balance, or dispute it.",
  "Propose a different amount and date; nothing is agreed until they confirm the read-back.",
  "Ask for a person at any point.",
  "Share a weekly limit only by their own consent — the figure is shown to the workspace owner only, never to other staff.",
];

const REFUSES = [
  "Sample or simulated payments never enter collected totals.",
  "A written-off amount is not collected money.",
  "Old payment records are never edited away: decisions are appended, and reopening an invoice asks the retailer to re-confirm only the unverified remainder.",
];

const CAPABILITIES: { what: string; status: string; tone: Tone; note: string }[] = [
  { what: "Retailer records, khata import, retailer links, disputes, cash recording, owner review", status: "Available", tone: "ok", note: "Open during the trial." },
  { what: "bKash payment links", status: "After approval", tone: "warn", note: "Tested against the bKash sandbox only." },
  { what: "Bangla AI practice conversation in the browser", status: "Practice only", tone: "warn", note: "Staff training — it never commits a real retailer. Needs AI configured by the operator." },
  { what: "Automated outbound phone calls", status: "Not offered", tone: "muted", note: "Live calling has not been demonstrated." },
  { what: "Independent accuracy figures for Bangla understanding", status: "Not available", tone: "muted", note: "Evaluation is being prepared." },
];

const TRIAL: [string, string][] = [["Length", "30 days"], ["Shops", "Up to 20"], ["Invoices", "Up to 100"]];
const TERMS: [string, string][] = [
  ["No card at signup", "Nobody is charged during the pilot; any price is agreed in writing first."],
  ["No SMS code", "Your mobile number is your sign-in name, unverified until we confirm it before approval."],
  ["Limits are firm", "An import over a limit is refused whole — nothing half-saved."],
  ["What approval unlocks", "bKash links, and no trial limits. The Bangla AI conversation stays practice-only either way."],
];
