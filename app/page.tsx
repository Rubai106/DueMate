import type { Metadata } from "next";
import LandingClient from "./LandingClient";
import { getDemoHeroReceipt } from "@/lib/db";
import { formatDateBD } from "@/lib/dates";

export const metadata: Metadata = {
  title: "DueMate — Unpaid invoices become promises retailers set themselves",
  description:
    "Unpaid wholesale invoices become dated promises your retailers set themselves — confirmed by a Bangla call, verified by receipt.",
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
  let heroReceipt: ReturnType<typeof getDemoHeroReceipt> = null;
  try {
    heroReceipt = getDemoHeroReceipt();
  } catch {
    heroReceipt = null;
  }
  return (
    <div className="relative min-h-screen overflow-x-hidden bg-[#070d1d] font-body text-[#c3ccd9] antialiased">
      <LandingClient />

      {/* ---------- nav ---------- */}
      <header className="sticky top-0 z-50 border-b border-[#262b36] bg-[rgba(7,13,29,0.88)] backdrop-blur-md">
        <div className="mx-auto flex h-[68px] max-w-[1120px] items-center gap-7 px-6">
          <a href="#top" className="flex-none text-[1.12rem] font-extrabold tracking-[-0.02em] text-white">
            Due<span className="text-[#d9a441]">Mate</span>
          </a>
          <nav className="ml-auto hidden items-center gap-[30px] min-[601px]:flex" aria-label="Main">
            <a href="#how" className="inline-flex min-h-[2.75rem] items-center px-0.5 text-[0.92rem] font-medium text-[#8493a8] hover:text-white">
              How it works
            </a>
            <a href="#features" className="inline-flex min-h-[2.75rem] items-center px-0.5 text-[0.92rem] font-medium text-[#8493a8] hover:text-white">
              Features
            </a>
            <a href="/login" className="inline-flex min-h-[2.75rem] items-center px-0.5 text-[0.92rem] font-medium text-[#8493a8] hover:text-white">
              Sign in
            </a>
          </nav>
          <a href="/login" className="ml-auto inline-flex min-h-[2.75rem] items-center px-0.5 text-[0.92rem] font-medium text-[#8493a8] hover:text-white min-[601px]:hidden">
            Sign in
          </a>
        </div>
      </header>

      <main id="top" className="relative z-[1]">
        {/* ---------- hero ---------- */}
        <div className="relative overflow-hidden pt-[84px] text-center max-[600px]:pt-14">
          <div className="landing-hero-glow" aria-hidden="true" />
          {/* Static fallback coin (v0.12.0, §16 item 15c): an inline SVG
              gold ৳ coin, shown only when WebGL (or the three.js load)
              fails — body gets .no-webgl. Inline SVG, not a file: the
              repo stays 100% text. */}
          <div className="landing-coin-fallback" aria-hidden="true">
            <svg viewBox="0 0 300 300" role="img" aria-label="Gold taka coin">
              <defs>
                <radialGradient id="coinFace" cx="36%" cy="30%" r="75%">
                  <stop offset="0%" stopColor="#f7dd8e" />
                  <stop offset="55%" stopColor="#d9a92f" />
                  <stop offset="100%" stopColor="#9a7414" />
                </radialGradient>
              </defs>
              <circle cx="150" cy="150" r="146" fill="url(#coinFace)" stroke="#8a680f" strokeWidth="3" />
              <circle cx="150" cy="150" r="118" fill="none" stroke="rgba(122,92,13,.65)" strokeWidth="4" />
              <text x="150" y="192" textAnchor="middle" fontSize="130" fontWeight="700" fill="rgba(90,66,8,.8)" fontFamily="sans-serif">৳</text>
            </svg>
          </div>
          <div className="relative z-[2] mx-auto max-w-[880px] px-6">
            <span className="landing-mono inline-block rounded border border-[rgba(217,164,65,0.45)] bg-[rgba(217,164,65,0.04)] px-[18px] py-[9px] pl-[21px] text-[0.72rem] font-medium uppercase tracking-[0.28em] text-[#e9b949]">
              Credit for distributors
            </span>
            <h1 className="mx-auto mt-[30px] max-w-[760px] text-[clamp(2.35rem,6.2vw,3.9rem)] font-extrabold leading-[1.08] tracking-[-0.03em] text-white">
              Unpaid wholesale invoices become dated promises your retailers set themselves — confirmed by a Bangla call, verified by receipt.
            </h1>
            <div className="relative z-[2] mt-9 flex flex-wrap justify-center gap-[14px]">
              <a
                href="/login"
                className="inline-flex items-center justify-center gap-2 rounded-md bg-[#e9b949] px-8 py-[15px] text-base font-bold text-[#241a02] shadow-[0_8px_24px_rgba(217,164,65,0.22)] transition hover:bg-[#f5d67b] active:translate-y-[1px]"
              >
                Sign in
              </a>
              <a
                href="#how"
                className="inline-flex items-center justify-center gap-2 rounded-md border border-[#2c333f] bg-[#151922] px-8 py-[15px] text-base font-bold text-white transition hover:border-[#8493a8]"
              >
                See how it works
              </a>
            </div>
            <p className="relative z-[2] mx-auto mt-5 max-w-[480px] text-[0.88rem] leading-[1.6] text-[#8493a8]">
              Distributors pay the subscription. Retailers pay nothing.
            </p>
            <p className="relative z-[2] mx-auto mt-2 max-w-[480px] text-[0.88rem] leading-[1.6] text-[#8493a8]">
              Staff sign in with the account their distributor&apos;s admin created — new here? Ask your
              distributor&apos;s admin to create one for you.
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
              <div className="rounded-xl border border-[rgba(217,164,65,0.45)] bg-[rgba(217,164,65,0.06)] px-5 py-4 text-left">
                <p className="landing-mono text-[0.68rem] font-medium uppercase tracking-[0.28em] text-[#e9b949]">
                  Promise kept — real record
                </p>
                <p className="mt-2 text-[0.95rem] leading-relaxed text-white">
                  {heroReceipt.shop_name} · {heroReceipt.invoice_number} · ৳{heroReceipt.amount.toLocaleString("en-IN")} ·{" "}
                  {formatDateBD(heroReceipt.promised_date)}
                </p>
                <p className="mt-1 text-[0.9rem] leading-relaxed text-[#8493a8]">
                  Receipt <span className="font-bold text-[#e9b949]">{heroReceipt.code}</span> — verify it yourself.
                </p>
                <a
                  href={`/receipts/verify?code=${heroReceipt.code}`}
                  className="mt-3 inline-block rounded-full bg-[#c9a227] px-3 py-1 text-xs font-semibold text-[#14213d]"
                  style={{ color: "#14213d", textDecoration: "none" }}
                >
                  Check this receipt — anyone can verify it →
                </a>
              </div>
            </div>
          )}

          <div
            className="landing-mono flex flex-wrap justify-center gap-[clamp(22px,6vw,72px)] px-6 pb-2 pt-[58px] text-[0.74rem] font-medium uppercase tracking-[0.34em] text-[#5d6d84] max-[600px]:gap-[18px] max-[600px]:tracking-[0.24em]"
            aria-label="Built for"
          >
            <span>Distributor</span>
            <span>Supplier</span>
            <span>Retail</span>
            <span>Wholesale</span>
          </div>
        </div>

        {/* ---------- how it works ---------- */}
        <section className="mx-auto max-w-[1120px] px-6 pt-[140px] max-[600px]:pt-24" id="how">
          <div className="rv mx-auto max-w-[600px] text-center">
            <p className="landing-mono mb-[18px] text-[0.68rem] font-medium uppercase tracking-[0.3em] text-[#e9b949]">
              How it works
            </p>
            <h2 className="text-[clamp(1.8rem,4.4vw,2.5rem)] font-extrabold leading-[1.15] tracking-[-0.02em] text-white">
              Three steps, then it runs itself.
            </h2>
          </div>
          <div className="mt-16 grid grid-cols-1 gap-12 text-left min-[901px]:grid-cols-3">
            <div className="rv border-t border-[#262b36] pt-[26px]">
              <span className="landing-mono mb-4 block text-[0.72rem] tracking-[0.24em] text-[#e9b949]">Step 01</span>
              <h3 className="text-[1.08rem] font-bold text-white">Bring your ledger in</h3>
              <p className="mt-[10px] text-[0.95rem] leading-[1.65] text-[#8493a8]">
                Import invoices or photograph the khata. DueMate reads the entries; you confirm each one before it counts.
              </p>
            </div>
            <div className="rv border-t border-[#262b36] pt-[26px]">
              <span className="landing-mono mb-4 block text-[0.72rem] tracking-[0.24em] text-[#e9b949]">Step 02</span>
              <h3 className="text-[1.08rem] font-bold text-white">Both sides confirm</h3>
              <p className="mt-[10px] text-[0.95rem] leading-[1.65] text-[#8493a8]">
                The retailer sees the same record, confirms delivery, and promises a payment date inside your Promise Lock cap.
              </p>
            </div>
            <div className="rv border-t border-[#262b36] pt-[26px]">
              <span className="landing-mono mb-4 block text-[0.72rem] tracking-[0.24em] text-[#e9b949]">Step 03</span>
              <h3 className="text-[1.08rem] font-bold text-white">Paid, matched, receipted</h3>
              <p className="mt-[10px] text-[0.95rem] leading-[1.65] text-[#8493a8]">
                The retailer pays from their own phone. You verify, the invoice settles, and both sides keep the receipt.
              </p>
            </div>
          </div>
        </section>

        {/* ---------- features ---------- */}
        <section className="mx-auto max-w-[1120px] px-6 pt-[140px] max-[600px]:pt-24" id="features">
          <div className="rv mx-auto max-w-[600px] text-center">
            <p className="landing-mono mb-[18px] text-[0.68rem] font-medium uppercase tracking-[0.3em] text-[#e9b949]">
              The essentials
            </p>
            <h2 className="text-[clamp(1.8rem,4.4vw,2.5rem)] font-extrabold leading-[1.15] tracking-[-0.02em] text-white">
              Every taka owed, accounted for.
            </h2>
          </div>
          <div className="mt-20 grid grid-cols-1 gap-9 text-left min-[601px]:grid-cols-2 min-[901px]:grid-cols-4 min-[901px]:gap-14">
            <div className="rv border-t border-[#262b36] pt-[30px]">
              <h3 className="text-base font-bold text-white">Promise Lock</h3>
              <p className="mt-[10px] text-[0.92rem] leading-[1.6] text-[#8493a8]">One weekly cap on promises.</p>
            </div>
            <div className="rv border-t border-[#262b36] pt-[30px]">
              <h3 className="text-base font-bold text-white">Khata import</h3>
              <p className="mt-[10px] text-[0.92rem] leading-[1.6] text-[#8493a8]">A photo becomes your ledger.</p>
            </div>
            <div className="rv border-t border-[#262b36] pt-[30px]">
              <h3 className="text-base font-bold text-white">Verified receipts</h3>
              <p className="mt-[10px] text-[0.92rem] leading-[1.6] text-[#8493a8]">Matched first, then settled.</p>
            </div>
            <div className="rv border-t border-[#262b36] pt-[30px]">
              <h3 className="text-base font-bold text-white">Shared view</h3>
              <p className="mt-[10px] text-[0.92rem] leading-[1.6] text-[#8493a8]">Both sides, same record.</p>
            </div>
          </div>
        </section>

        {/* ---------- pricing ---------- */}
        <p className="rv mx-auto max-w-[640px] px-6 pt-[140px] text-center text-base leading-[1.7] text-[#8493a8] max-[600px]:pt-24" id="pricing">
          <b className="font-bold text-white">Pricing:</b> one monthly subscription for the ledger, plus usage-based
          charges for AI voice calls — no cut of your payments, ever.
        </p>

        {/* ---------- final CTA ---------- */}
        <section className="relative mx-auto max-w-[880px] px-6 pb-10 pt-[150px] text-center max-[600px]:pt-[104px]" id="start">
          <h2 className="mx-auto max-w-[640px] text-[clamp(1.9rem,5vw,3rem)] font-extrabold leading-[1.12] tracking-[-0.02em] text-white">
            Start with the khata you already keep.
          </h2>
          <p className="mx-auto mt-5 max-w-[480px] text-[#8493a8]">
            Your ledger stays yours — nothing is shared with a retailer until you send it. Bring the khata, confirm the
            entries, and the first call queue builds itself.
          </p>
          <div className="mt-9 flex flex-wrap justify-center gap-[14px]">
            <a
              href="/login"
              className="inline-flex items-center justify-center gap-2 rounded-md bg-[#e9b949] px-8 py-[15px] text-base font-bold text-[#241a02] shadow-[0_8px_24px_rgba(217,164,65,0.22)] transition hover:bg-[#f5d67b] active:translate-y-[1px]"
            >
              Start with your khata
            </a>
          </div>
          <p className="mx-auto mt-5 max-w-[480px] text-[0.88rem] leading-[1.6] text-[#8493a8]">
            Sign in with the staff account your distributor&apos;s admin created.
          </p>
        </section>
      </main>

      <footer className="relative z-[1] mt-[110px] border-t border-[#262b36] pb-10 pt-[34px]">
        <div className="mx-auto flex max-w-[1120px] flex-wrap items-center justify-between gap-[18px] px-6">
          <span className="font-extrabold text-white">
            Due<span className="text-[#d9a441]">Mate</span>
          </span>
          <nav className="flex flex-wrap gap-6" aria-label="Footer">
            <a href="#how" className="inline-flex min-h-[2.25rem] items-center py-2 text-[0.88rem] text-[#8493a8] hover:text-white">
              How it works
            </a>
            <a href="#features" className="inline-flex min-h-[2.25rem] items-center py-2 text-[0.88rem] text-[#8493a8] hover:text-white">
              Features
            </a>
            <a href="/login" className="inline-flex min-h-[2.25rem] items-center py-2 text-[0.88rem] text-[#8493a8] hover:text-white">
              Sign in
            </a>
          </nav>
          <p className="landing-mono mt-[14px] w-full text-[0.64rem] uppercase tracking-[0.14em] text-[#5d6d84]">
            © 2026 DueMate
          </p>
        </div>
      </footer>
    </div>
  );
}
