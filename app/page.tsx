import type { Metadata } from "next";
import { getDemoHeroReceipt } from "@/lib/db";
import { formatDateBD } from "@/lib/dates";
import { formatTaka } from "@/lib/format";
import LandingClient from "./LandingClient";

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
    <div className="relative min-h-screen overflow-x-hidden bg-paper font-body text-[#454b42] antialiased">


      {/* ---------- nav ---------- */}
      <header className="sticky top-0 z-50 border-b border-hairline bg-paper">
        <div className="mx-auto flex h-[68px] max-w-[1120px] items-center gap-7 px-6">
          <a href="#top" className="flex-none text-[1.12rem] font-extrabold tracking-[-0.02em] text-ink">
            Due<span className="text-accent">Mate</span>
          </a>
          <nav className="ml-auto hidden items-center gap-[30px] min-[601px]:flex" aria-label="Main">
            <a href="#how" className="inline-flex min-h-[2.75rem] items-center px-0.5 text-[0.92rem] font-medium text-muted hover:text-ink">
              How it works
            </a>
            <a href="#features" className="inline-flex min-h-[2.75rem] items-center px-0.5 text-[0.92rem] font-medium text-muted hover:text-ink">
              Features
            </a>
            <a href="#trial" className="inline-flex min-h-[2.75rem] items-center px-0.5 text-[0.92rem] font-medium text-muted hover:text-ink">
              Trial terms
            </a>
            <a href="/login" className="inline-flex min-h-[2.75rem] items-center px-0.5 text-[0.92rem] font-medium text-muted hover:text-ink">
              Sign in
            </a>
            <a href="/register" className="inline-flex min-h-[2.75rem] items-center rounded-md bg-accent px-4 text-[0.92rem] font-bold text-white transition hover:bg-accent-panel">
              Create your workspace
            </a>
          </nav>
          <div className="ml-auto flex items-center gap-4 min-[601px]:hidden">
            <a href="/login" className="inline-flex min-h-[2.75rem] items-center px-0.5 text-[0.92rem] font-medium text-muted hover:text-ink">
              Sign in
            </a>
            <a href="/register" className="inline-flex min-h-[2.75rem] items-center rounded-md bg-accent px-3 text-[0.88rem] font-bold text-white">
              Free trial
            </a>
          </div>
        </div>
      </header>

      <main id="top" className="relative z-[1]">
        {/* ---------- hero ---------- */}
        <div className="relative overflow-hidden pt-10 text-center max-[600px]:pt-6">
          <div className="relative z-[2] mx-auto max-w-[880px] px-6">
            <h1 className="mx-auto mt-[10px] max-w-[760px] text-[clamp(2.35rem,6.2vw,3.9rem)] font-extrabold leading-[1.08] tracking-[-0.03em] text-ink">
              Check the bill, agree a date, and track each payment.
            </h1>
            <p className="mx-auto mt-6 max-w-[660px] text-[1.05rem] leading-[1.65] text-[#454b42]">
              For Bangladeshi distributors selling on credit. Retailers confirm, dispute, or
              propose a payment date — and promised money stays separate from money received.
            </p>
            {/* The taka coin, recoloured deep green / paper (design
                apply) — 3D via LandingClient, static SVG fallback
                when WebGL is unavailable. */}
            <div className="relative z-[2] mt-8">
              <LandingClient />
              <div className="landing-coin-fallback" aria-hidden="true">
                <svg viewBox="0 0 100 100"><circle cx="50" cy="50" r="46" fill="#17603c" stroke="#123524" strokeWidth="3" /><circle cx="50" cy="50" r="34" fill="none" stroke="#dcebe0" strokeWidth="2" /><text x="50" y="66" fontSize="42" textAnchor="middle" fill="#f7f4ec" fontWeight="bold">{"\u09f3"}</text></svg>
              </div>
            </div>
            <div className="relative z-[2] mt-9 flex flex-wrap justify-center gap-[14px]">
              <a
                href="/register"
                className="inline-flex items-center justify-center gap-2 rounded-md bg-accent px-8 py-[15px] text-base font-bold text-white transition hover:bg-accent-panel active:translate-y-[1px]"
              >
                Create your workspace
              </a>
              <a
                href="/login"
                className="inline-flex items-center justify-center gap-2 rounded-md border border-hairline bg-surface px-8 py-[15px] text-base font-bold text-ink transition hover:border-accent"
              >
                Sign in
              </a>
              <a
                href="#how"
                className="inline-flex items-center justify-center gap-2 rounded-md border border-hairline bg-surface px-8 py-[15px] text-base font-bold text-ink transition hover:border-accent"
              >
                See how it works
              </a>
            </div>
            <p className="relative z-[2] mx-auto mt-5 max-w-[480px] text-[0.88rem] leading-[1.6] text-muted">
              30-day free trial for distributors. Retailers use their controls free, via a private link.
            </p>
          </div>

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
            <div className="relative z-[2] mx-auto mt-10 max-w-[560px] px-6">
              <div className="rounded-xl border border-accent/40 bg-accent-soft px-5 py-4 text-left">
                <p className="landing-mono text-[0.68rem] font-medium uppercase tracking-[0.28em] text-accent">
                  Synthetic sample · commitment receipt
                </p>
                <p className="mt-2 text-[0.95rem] leading-relaxed text-ink">
                  {heroReceipt.shop_name} · {heroReceipt.invoice_number} · {formatTaka(heroReceipt.amount)} ·{" "}
                  {formatDateBD(heroReceipt.promised_date)}
                </p>
                <p className="mt-1 text-[0.9rem] leading-relaxed text-muted">
                  Receipt <span className="font-bold text-accent">{heroReceipt.code}</span> — verify it yourself.
                </p>
                <a
                  href={`/receipts/verify?code=${heroReceipt.code}`}
                  className="mt-3 inline-block rounded-full bg-vault-gold px-3 py-1 text-xs font-semibold text-white"
                  style={{ color: "#ffffff", textDecoration: "none" }}
                >
                  Check this receipt — anyone can verify it →
                </a>
              </div>
            </div>
          )}

        </div>

        {/* ---------- who uses it (v0.21.1) ---------- */}
        <section className="mx-auto max-w-[1120px] px-6 pt-16 max-[600px]:pt-12" aria-labelledby="who-heading">
          <h2 id="who-heading" className="landing-mono mb-8 text-center text-[0.72rem] font-medium uppercase tracking-[0.3em] text-accent">
            Who uses DueMate
          </h2>
          <div className="grid grid-cols-1 gap-6 text-left min-[761px]:grid-cols-3">
            <div className="rounded-xl border border-hairline bg-surface p-6">
              <h3 className="text-[1.02rem] font-bold text-ink">Distributor owner</h3>
              <p className="mt-2 text-[0.93rem] leading-[1.6] text-muted">
                Every open invoice, every dispute, and which money has really arrived. Approves cash.
              </p>
            </div>
            <div className="rounded-xl border border-hairline bg-surface p-6">
              <h3 className="text-[1.02rem] font-bold text-ink">Collection staff</h3>
              <p className="mt-2 text-[0.93rem] leading-[1.6] text-muted">
                A ranked follow-up list of overdue invoices. Record cash, log problems, hand disputes to the owner.
              </p>
            </div>
            <div className="rounded-xl border border-hairline bg-surface p-6">
              <h3 className="text-[1.02rem] font-bold text-ink">Retailer</h3>
              <p className="mt-2 text-[0.93rem] leading-[1.6] text-muted">
                Opens a private link — no app, no account. Confirms, disputes, or proposes a date.
              </p>
            </div>
          </div>
        </section>

        {/* ---------- how it works ---------- */}
        <section className="mx-auto max-w-[1120px] px-6 pt-16 max-[600px]:pt-12" id="how">
          <div className="rv mx-auto max-w-[600px] text-center">
            <p className="landing-mono mb-[18px] text-[0.68rem] font-medium uppercase tracking-[0.3em] text-accent">
              How it works
            </p>
            <h2 className="text-[clamp(1.8rem,4.4vw,2.5rem)] font-extrabold leading-[1.15] tracking-[-0.02em] text-ink">
              Three steps, each one checked by a person.
            </h2>
          </div>
          <div className="mt-16 grid grid-cols-1 gap-12 text-left min-[901px]:grid-cols-3">
            <div className="rv border-t border-hairline pt-[26px]">
              <span className="landing-mono mb-4 block text-[0.72rem] tracking-[0.24em] text-accent">Step 01</span>
              <h3 className="text-[1.08rem] font-bold text-ink">Bring your khata in</h3>
              <p className="mt-[10px] text-[0.95rem] leading-[1.65] text-muted">
                Import invoices or photograph the khata. DueMate reads the entries; you confirm each one before it counts.
              </p>
            </div>
            <div className="rv border-t border-hairline pt-[26px]">
              <span className="landing-mono mb-4 block text-[0.72rem] tracking-[0.24em] text-accent">Step 02</span>
              <h3 className="text-[1.08rem] font-bold text-ink">Both sides confirm</h3>
              <p className="mt-[10px] text-[0.95rem] leading-[1.65] text-muted">
                The retailer confirms, disputes, or proposes an amount and date — within a weekly
                limit they set themselves.
              </p>
            </div>
            <div className="rv border-t border-hairline pt-[26px]">
              <span className="landing-mono mb-4 block text-[0.72rem] tracking-[0.24em] text-accent">Step 03</span>
              <h3 className="text-[1.08rem] font-bold text-ink">Paid, matched, receipted</h3>
              <p className="mt-[10px] text-[0.95rem] leading-[1.65] text-muted">
                A promise is not a payment. Cash counts only after the owner confirms it.
              </p>
            </div>
          </div>
        </section>

        {/* ---------- features ---------- */}
        <section className="mx-auto max-w-[1120px] px-6 pt-16 max-[600px]:pt-12" id="features">
          <div className="rv mx-auto max-w-[600px] text-center">
            <p className="landing-mono mb-[18px] text-[0.68rem] font-medium uppercase tracking-[0.3em] text-accent">
              The essentials
            </p>
            <h2 className="text-[clamp(1.8rem,4.4vw,2.5rem)] font-extrabold leading-[1.15] tracking-[-0.02em] text-ink">
              Every taka owed, accounted for.
            </h2>
          </div>
          <div className="mt-20 grid grid-cols-1 gap-9 text-left min-[601px]:grid-cols-2 min-[901px]:grid-cols-4 min-[901px]:gap-14">
            <div className="rv border-t border-hairline pt-[30px]">
              <h3 className="text-base font-bold text-ink">Promise Lock</h3>
              <p className="mt-[10px] text-[0.92rem] leading-[1.6] text-muted">The retailer sets one weekly limit for all their commitments. Only the workspace owner sees the figure; other staff see only whether a proposal fits.</p>
            </div>
            <div className="rv border-t border-hairline pt-[30px]">
              <h3 className="text-base font-bold text-ink">Khata import</h3>
              <p className="mt-[10px] text-[0.92rem] leading-[1.6] text-muted">Photograph a khata page or upload a sheet. Every row is shown for correction; nothing is saved until you confirm.</p>
            </div>
            <div className="rv border-t border-hairline pt-[30px]">
              <h3 className="text-base font-bold text-ink">Verified receipts</h3>
              <p className="mt-[10px] text-[0.92rem] leading-[1.6] text-muted">Matched first, then settled. Commitments and verified payments carry separate receipts anyone can check.</p>
            </div>
            <div className="rv border-t border-hairline pt-[30px]">
              <h3 className="text-base font-bold text-ink">Shared view</h3>
              <p className="mt-[10px] text-[0.92rem] leading-[1.6] text-muted">Both sides, same record. Disputes pause collection until a person resolves them.</p>
            </div>
          </div>
        </section>

        {/* ---------- why a retailer can trust it (v0.21.1) ---------- */}
        <section className="mx-auto max-w-[1120px] px-6 pt-16 max-[600px]:pt-12" id="trust" aria-labelledby="trust-heading">
          <div className="mx-auto max-w-[640px] text-center">
            <p className="landing-mono mb-[18px] text-[0.68rem] font-medium uppercase tracking-[0.3em] text-accent">
              Retailer control and financial integrity
            </p>
            <h2 id="trust-heading" className="text-[clamp(1.8rem,4.4vw,2.5rem)] font-extrabold leading-[1.15] tracking-[-0.02em] text-ink">
              The retailer decides. DueMate only counts real money.
            </h2>
          </div>
          <div className="mt-12 grid grid-cols-1 gap-10 text-left min-[901px]:grid-cols-2">
            <div>
              <h3 className="text-base font-bold text-ink">What the retailer controls</h3>
              <ul className="mt-3 space-y-2 text-[0.93rem] leading-[1.6] text-muted">
                <li>Confirm the balance, or dispute it — a dispute stops collection on that invoice.</li>
                <li>Propose a different amount and date; nothing is agreed until they confirm the read-back.</li>
                <li>Decline further collection contact; DueMate stops, and a later call is refused.</li>
                <li>Ask for a person instead of the assistant at any point.</li>
                <li>Share a weekly limit with a distributor only by their own consent — the figure is shown to the workspace owner only, never to other staff.</li>
              </ul>
            </div>
            <div>
              <h3 className="text-base font-bold text-ink">What DueMate refuses to count</h3>
              <ul className="mt-3 space-y-2 text-[0.93rem] leading-[1.6] text-muted">
                <li>A promise is not a payment.</li>
                <li>Cash a collector reports is pending until the owner confirms it.</li>
                <li>Sample or simulated payments never enter collected totals.</li>
                <li>A written-off amount is not collected money.</li>
                <li>Old payment records are reviewed by the owner, never edited away: decisions are appended, and reopening an
                  invoice asks the retailer to re-confirm only the unverified remainder.</li>
              </ul>
            </div>
          </div>
        </section>

        {/* ---------- what you can use today (v0.21.1) ---------- */}
        <section className="mx-auto max-w-[1120px] px-6 pt-16 max-[600px]:pt-12" id="status" aria-labelledby="status-heading">
          <h2 id="status-heading" className="text-center text-[clamp(1.5rem,3.6vw,2rem)] font-extrabold tracking-[-0.02em] text-ink">
            What you can use today
          </h2>
          <div className="mt-8 overflow-x-auto">
            <table className="w-full border-collapse text-left text-[0.92rem]">
              <caption className="sr-only">Capability status as of December 2026</caption>
              <thead>
                <tr className="border-b border-hairline text-muted">
                  <th scope="col" className="py-3 pr-4 font-semibold">Capability</th>
                  <th scope="col" className="py-3 font-semibold">Status</th>
                </tr>
              </thead>
              <tbody className="text-[#454b42]">
                <tr className="border-b border-hairline">
                  <td className="py-3 pr-4">Retailer records, khata import, retailer links, disputes, cash recording, owner review</td>
                  <td className="py-3 text-accent">Open during the trial</td>
                </tr>
                <tr className="border-b border-hairline">
                  <td className="py-3 pr-4">Bangla AI practice conversation in the browser (staff training only — it never commits a real retailer)</td>
                  <td className="py-3 text-[#7a5500] font-semibold">Practice only; needs AI configured by the operator</td>
                </tr>
                <tr className="border-b border-hairline">
                  <td className="py-3 pr-4">bKash payment links</td>
                  <td className="py-3 text-[#7a5500] font-semibold">After approval; tested against the bKash sandbox only</td>
                </tr>
                <tr className="border-b border-hairline">
                  <td className="py-3 pr-4">Automated outbound phone calls</td>
                  <td className="py-3 text-muted">Not offered — live calling has not been demonstrated</td>
                </tr>
                <tr>
                  <td className="py-3 pr-4">Independent accuracy figures for Bangla understanding</td>
                  <td className="py-3 text-muted">Not yet available — evaluation is being prepared</td>
                </tr>
              </tbody>
            </table>
          </div>
        </section>

        {/* ---------- trial terms (v0.21.1) ---------- */}
        <section className="mx-auto max-w-[1120px] px-6 pt-16 max-[600px]:pt-12" id="trial" aria-labelledby="trial-heading">
          <div className="rounded-xl border border-accent/40 bg-surface p-6 text-left min-[601px]:p-8">
            <h2 id="trial-heading" className="text-[1.35rem] font-extrabold text-ink">Free trial terms</h2>
            <dl className="mt-5 grid grid-cols-2 gap-x-6 gap-y-4 min-[601px]:grid-cols-4">
              <div><dt className="text-[0.8rem] text-muted">Length</dt><dd className="text-xl font-bold text-ink">30 days</dd></div>
              <div><dt className="text-[0.8rem] text-muted">Shops</dt><dd className="text-xl font-bold text-ink">Up to 20</dd></div>
              <div><dt className="text-[0.8rem] text-muted">Invoices</dt><dd className="text-xl font-bold text-ink">Up to 100</dd></div>
              <div><dt className="text-[0.8rem] text-muted">Bangla AI practice conversation</dt><dd className="text-xl font-bold text-ink">Training only</dd></div>
            </dl>
            <ul className="mt-5 space-y-2 text-[0.92rem] leading-[1.6] text-[#454b42]">
              <li>An import over a limit is refused whole — nothing half-saved.</li>
              <li>No SMS code. Your mobile number is your sign-in name, unverified until we confirm it before approval.</li>
              <li>Approval unlocks bKash links and lifts trial limits. The Bangla AI conversation stays practice-only either way.</li>
              <li>No card at signup.</li>
            </ul>
          </div>
        </section>

        {/* ---------- pricing ---------- */}
        <p className="rv mx-auto max-w-[640px] px-6 pt-16 text-center text-base leading-[1.7] text-muted max-[600px]:pt-12" id="pricing">
          <b className="font-bold text-ink">Pricing:</b> not set yet — a monthly subscription plus
          usage pricing agreed with pilot distributors before anyone is charged.
        </p>

        {/* ---------- final CTA ---------- */}
        <section className="relative mx-auto max-w-[880px] px-6 pb-10 pt-16 text-center max-[600px]:pt-12" id="start">
          <h2 className="mx-auto max-w-[640px] text-[clamp(1.9rem,5vw,3rem)] font-extrabold leading-[1.12] tracking-[-0.02em] text-ink">
            Start with the khata you already keep.
          </h2>
          <p className="mx-auto mt-5 max-w-[480px] text-muted">
            Nothing is shared with a retailer until you send it.
          </p>
          <div className="mt-9 flex flex-wrap justify-center gap-[14px]">
            <a
              href="/register"
              className="inline-flex items-center justify-center gap-2 rounded-md bg-accent px-8 py-[15px] text-base font-bold text-white transition hover:bg-accent-panel active:translate-y-[1px]"
            >
              Create your workspace
            </a>
            <a
              href="/login"
              className="inline-flex items-center justify-center gap-2 rounded-md border border-hairline bg-surface px-8 py-[15px] text-base font-bold text-ink transition hover:border-accent"
            >
              Sign in
            </a>
          </div>
        </section>
      </main>

      <footer className="relative z-[1] mt-[110px] border-t border-hairline pb-10 pt-[34px]">
        <div className="mx-auto flex max-w-[1120px] flex-wrap items-center justify-between gap-[18px] px-6">
          <span className="font-extrabold text-ink">
            Due<span className="text-accent">Mate</span>
          </span>
          <nav className="flex flex-wrap gap-6" aria-label="Footer">
            <a href="#how" className="inline-flex min-h-[2.25rem] items-center py-2 text-[0.88rem] text-muted hover:text-ink">
              How it works
            </a>
            <a href="#features" className="inline-flex min-h-[2.25rem] items-center py-2 text-[0.88rem] text-muted hover:text-ink">
              Features
            </a>
            <a href="/login" className="inline-flex min-h-[2.25rem] items-center py-2 text-[0.88rem] text-muted hover:text-ink">
              Sign in
            </a>
            <a href="/privacy" className="inline-flex min-h-[2.25rem] items-center py-2 text-[0.88rem] text-muted hover:text-ink">
              Privacy
            </a>
            <a href="/terms" className="inline-flex min-h-[2.25rem] items-center py-2 text-[0.88rem] text-muted hover:text-ink">
              Terms
            </a>
            <a href="/docs" className="inline-flex min-h-[2.25rem] items-center py-2 text-[0.88rem] text-muted hover:text-ink">
              Docs
            </a>
            <a href="/register" className="inline-flex min-h-[2.25rem] items-center py-2 text-[0.88rem] font-semibold text-accent hover:text-accent-panel">
              Create your workspace
            </a>
          </nav>
          <p className="landing-mono mt-[14px] w-full text-[0.64rem] uppercase tracking-[0.14em] text-muted">
            © 2026 DueMate
          </p>
        </div>
      </footer>
    </div>
  );
}
