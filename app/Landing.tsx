"use client";

import { formatDateBD } from "@/lib/dates";
import { formatTaka } from "@/lib/format";
import { LANDING, type LandingCopy } from "@/lib/landing-copy";
import LandingClient from "./LandingClient";
import Wordmark from "./Wordmark";
import { Icon } from "./dashboard/icons";
import { Chip } from "./dashboard/kit";

/** The few facts of the sample receipt this page shows. */
export type HeroReceipt = { shop_name: string; invoice_number: string; amount: number; promised_date: string; code: string };

// The home page: what DueMate does for a distributor, how a day looks, what
// it costs, and how to start. Its words, English and Bangla, are in
// lib/landing-copy.ts. No session needed.
//
// One client component on purpose. As a server page its sections were sent
// as separate pieces after the HTML; when a piece arrived while React was
// already attaching, React lost its place, reported error #418 and rebuilt
// the whole page. Sent as one component there is nothing to wait for.
export default function Landing({ heroReceipt, lang = "en", support = null }: { heroReceipt: HeroReceipt | null; lang?: "en" | "bn"; support?: { text: string; href: string } | null }) {
  const t = LANDING[lang], bn = lang === "bn" ? "?lang=bn" : "";
  return (
    <div lang={lang} className="relative min-h-screen overflow-x-clip bg-surface font-body text-[#3f4a44] antialiased">
      <header className="sticky top-0 z-40 border-b border-hairline bg-surface">
        <div className={`${WRAP} flex h-16 items-center gap-4 sm:gap-6`}>
          <Wordmark size="md" href="#top" />
          <nav className="ml-4 hidden items-center gap-6 min-[961px]:flex" aria-label="Main">
            <a href="#how" className={NAV}>{t.nav.how}</a>
            <a href="#features" className={NAV}>{t.nav.features}</a>
            <a href="#plans" className={NAV}>{t.nav.plans}</a>
            <a href="#questions" className={NAV}>{t.nav.faq}</a>
          </nav>
          <div className="ml-auto flex items-center gap-3 sm:gap-5">
            <a href={t.nav.otherHref} lang={lang === "bn" ? "en" : "bn"} className={NAV}>{t.nav.other}</a>
            <a href="/login" className={`${NAV} max-sm:hidden`}>{t.nav.signIn}</a>
            <a href="/register" className="inline-flex min-h-11 items-center whitespace-nowrap rounded-lg bg-accent px-4 text-[0.92rem] font-semibold text-white transition-colors hover:bg-accent-panel">
              <span className="sm:hidden">{t.nav.short}</span><span className="hidden sm:inline">{t.nav.start}</span>
            </a>
          </div>
        </div>
      </header>

      <main id="top">
        <section className="border-b border-hairline bg-paper">
          <div className={`${WRAP} grid items-center gap-x-12 gap-y-10 py-10 sm:py-14 min-[1025px]:grid-cols-[minmax(0,1fr)_minmax(0,1.08fr)] min-[1025px]:py-16`}>
            <div>
              <p className="text-sm font-semibold text-accent">{t.hero.kicker}</p>
              <h1 className="mt-3 max-w-[20ch] text-[clamp(2.1rem,4.4vw,3.2rem)] font-extrabold leading-[1.12] tracking-[-0.03em] text-ink [text-wrap:balance] [&:lang(bn)]:leading-[1.3] [&:lang(bn)]:tracking-normal">{t.hero.title}</h1>
              <p className="mt-5 max-w-[34rem] text-[1.05rem] leading-[1.65]">{t.hero.sub}</p>
              <div className="mt-7 flex flex-wrap gap-3">
                <a href="/register" className={`${CTA} bg-accent text-white hover:bg-accent-panel`}>{t.hero.start}</a>
                {support && <a href={support.href} className={`${CTA} border border-[#c9d3cd] bg-surface text-ink hover:border-accent`}>{t.hero.talk}: {support.text}</a>}
              </div>
              <p className="mt-4 text-[0.88rem] text-muted">{t.hero.note}</p>
              <p className="mt-1 flex flex-wrap items-center gap-x-2 text-[0.92rem]">{t.hero.have} <a href="/login" className="inline-flex min-h-11 items-center font-semibold text-accent">{t.nav.signIn}</a></p>
            </div>
            <Preview t={t.preview} />
          </div>
        </section>

        <section className={`${WRAP} pt-16`} aria-labelledby="problems-heading">
          <h2 id="problems-heading" className={H2}>{t.problems.title}</h2>
          <dl className="mt-7 grid gap-5 min-[901px]:grid-cols-3">
            {t.problems.items.map(([k, v]) => (
              <div key={k} className="rounded-xl border border-hairline p-5">
                <dt className="text-[1.08rem] font-bold leading-snug text-ink">{k}</dt>
                <dd className="mt-2 text-[0.95rem] leading-[1.6]">{v}</dd>
              </div>
            ))}
          </dl>
        </section>

        <section className={`${WRAP} pt-16`} id="how" aria-labelledby="how-heading">
          <h2 id="how-heading" className={H2}>{t.day.title}</h2>
          <p className="mt-2 text-[1.02rem]">{t.day.sub}</p>
          <ol className="mt-7 grid gap-x-8 gap-y-7 sm:grid-cols-2 min-[1025px]:grid-cols-4">
            {t.day.items.map((d) => (
              <li key={d.when} className="border-t-2 border-accent pt-4">
                <p className="text-sm font-semibold text-accent">{d.when}</p>
                <h3 className="mt-0.5 text-[1.1rem] font-bold text-ink">{d.who}</h3>
                <p className="mt-1.5 text-[0.95rem] leading-[1.6]">{d.text}</p>
              </li>
            ))}
          </ol>
        </section>

        <section className={`${WRAP} pt-16 min-[901px]:pt-20`} aria-labelledby="steps-heading">
          <div className="flex items-center justify-between gap-6">
            <div>
              <h2 id="steps-heading" className={H2}>{t.steps.title}</h2>
              <p className="mt-3 max-w-[38rem] text-[1.02rem] leading-[1.6]">{t.steps.sub}</p>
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
            {t.steps.items.map((st, i) => (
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
                  {t.steps.owed} <b className={`text-[1.15rem] font-bold tabular-nums ${i === 3 ? "text-accent" : "text-ink"}`}>{st.owed}</b>
                </p>
              </li>
            ))}
          </ol>
          <p className="mt-2 text-xs text-muted">{t.steps.sample}</p>

          {/* v0.12.1 (audit J-P2-01): a real record of the sample workspace, read
              at request time. On any other database it is absent, never faked. */}
          {heroReceipt && (
            <div className="mt-8 flex flex-wrap items-center gap-x-6 gap-y-3 rounded-xl border border-hairline bg-paper px-5 py-4">
              <div className="min-w-0 flex-1 basis-[18rem]">
                <p className="text-xs font-semibold text-accent">{t.receipt.label}</p>
                <p className="mt-0.5 text-[0.95rem] text-ink">
                  {heroReceipt.shop_name} · {heroReceipt.invoice_number} · {formatTaka(heroReceipt.amount)} · {formatDateBD(heroReceipt.promised_date, lang)} · {t.receipt.word} <b className="font-bold">{heroReceipt.code}</b>
                </p>
              </div>
              <a href={`/receipts/verify?code=${heroReceipt.code}`} className="inline-flex min-h-11 items-center rounded-lg border border-[#c9d3cd] bg-surface px-4 text-sm font-semibold text-ink transition-colors hover:border-accent">{t.receipt.check}</a>
            </div>
          )}
        </section>

        <section className={`${WRAP} pt-16 min-[901px]:pt-20`} id="features" aria-labelledby="features-heading">
          <h2 id="features-heading" className={H2}>{t.roles.title}</h2>
          <div className="mt-7 grid gap-px overflow-hidden rounded-xl border border-hairline bg-hairline sm:grid-cols-2 min-[1025px]:grid-cols-4">
            {t.roles.items.map((r) => (
              <div key={r.who} className="bg-surface p-5">
                <h3 className="text-[1.1rem] font-bold text-ink">{r.who}</h3>
                <ul className="mt-3 space-y-2.5 text-[0.94rem] leading-[1.55]">{r.points.map((p) => <Tick key={p}>{p}</Tick>)}</ul>
              </div>
            ))}
          </div>
        </section>

        <section className="mt-16 border-y border-hairline bg-paper min-[901px]:mt-20" id="start" aria-labelledby="start-heading">
          <div className={`${WRAP} py-14`}>
            <h2 id="start-heading" className={H2}>{t.start.title}</h2>
            <ol className="mt-7 grid gap-x-8 gap-y-6 sm:grid-cols-2 min-[1025px]:grid-cols-4">
              {t.start.items.map(([k, v], i) => (
                <li key={k}>
                  <span aria-hidden="true" className="grid h-9 w-9 place-items-center rounded-full bg-accent font-bold text-white">{i + 1}</span>
                  <h3 className="mt-3 font-bold text-ink">{k}</h3>
                  <p className="mt-1 text-[0.94rem] leading-[1.55]">{v}</p>
                </li>
              ))}
            </ol>
          </div>
        </section>

        <section className={`${WRAP} pt-16`} id="plans" aria-labelledby="plans-heading">
          <h2 id="plans-heading" className={H2}>{t.plans.title}</h2>
          <p className="mt-2 text-[1.02rem]">{t.plans.sub}</p>
          <div className="mt-7 grid gap-4 sm:grid-cols-2 min-[1025px]:grid-cols-4">
            {[t.plans.trial, ...t.plans.items].map((p, i) => (
              <div key={p.name} className={`flex flex-col rounded-xl border p-5 ${i === 0 ? "border-accent bg-accent-soft" : "border-hairline bg-surface"}`}>
                <h3 className="font-bold text-ink">{p.name}</h3>
                <p className="mt-2 text-ink"><b className="text-[1.9rem] font-extrabold tracking-[-0.02em] tabular-nums">{p.price}</b>{i > 0 && <span className="ml-1.5 text-sm text-muted">{t.plans.month}</span>}</p>
                <ul className="mt-4 flex-1 space-y-2 text-[0.94rem]">{p.points.map((x) => <Tick key={x}>{x}</Tick>)}</ul>
                {i === 0 && <a href="/register" className="mt-5 inline-flex min-h-11 items-center justify-center rounded-lg bg-accent px-4 font-semibold text-white transition-colors hover:bg-accent-panel">{t.hero.start}</a>}
              </div>
            ))}
          </div>
          <p className="mt-4 max-w-[46rem] text-[0.94rem] leading-[1.6]">{t.plans.note}</p>
        </section>

        <section className={`${WRAP} pt-16 min-[901px]:pt-20`} id="trust" aria-labelledby="trust-heading">
          <h2 id="trust-heading" className={H2}>{t.trust.title}</h2>
          <dl className="mt-7 grid gap-x-12 gap-y-6 sm:grid-cols-2">
            {t.trust.items.map(([k, v]) => (
              <div key={k} className="border-l-2 border-accent pl-4"><dt className="font-bold text-ink">{k}</dt><dd className="mt-1 text-[0.95rem] leading-[1.6]">{v}</dd></div>
            ))}
          </dl>
        </section>

        <section className={`${WRAP} grid gap-x-16 gap-y-10 pt-16 min-[961px]:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)] min-[961px]:pt-20`} id="questions">
          <div>
            <h2 className={H2}>{t.faq.title}</h2>
            <div className="mt-6 divide-y divide-hairline border-y border-hairline">
              {t.faq.items.map(([k, v]) => (
                <details key={k} className="group">
                  <summary className="flex min-h-14 cursor-pointer items-center justify-between gap-4 py-2 font-semibold text-ink hover:text-accent">{k}<span aria-hidden="true" className="text-xl leading-none text-accent group-open:rotate-45">+</span></summary>
                  <p className="pb-5 text-[0.96rem] leading-[1.65]">{v}</p>
                </details>
              ))}
            </div>
          </div>
          <div>
            <h2 className="text-[1.15rem] font-bold text-ink min-[961px]:mt-2">{t.know.title}</h2>
            <dl className="mt-5 grid gap-5">
              {t.know.items.map(([k, v]) => <div key={k}><dt className="font-semibold text-ink">{k}</dt><dd className="mt-0.5 text-[0.94rem] leading-[1.6]">{v}</dd></div>)}
            </dl>
          </div>
        </section>

        <section className="mt-16 bg-accent-deep text-white min-[901px]:mt-20" aria-labelledby="close-heading">
          <div className={`${WRAP} flex flex-wrap items-center justify-between gap-6 py-12`}>
            <div>
              <h2 id="close-heading" className="text-[clamp(1.5rem,3vw,2rem)] font-extrabold leading-[1.25] tracking-[-0.02em]">{t.close.title}</h2>
              <p className="mt-2 text-white/85">{t.close.sub}</p>
            </div>
            <a href="/register" className={`${CTA} bg-white text-accent-deep hover:bg-accent-soft`}>{t.hero.start}</a>
          </div>
        </section>
      </main>

      <footer className="bg-surface py-7">
        <div className={`${WRAP} flex flex-wrap items-center justify-between gap-x-8 gap-y-3`}>
          <p className="text-sm text-muted">© 2026 DueMate{support && <> · <a href={support.href} className="hover:text-ink">{support.text}</a></>}</p>
          <nav className="flex flex-wrap gap-x-6" aria-label="Footer">
            <a href="/login" className={FOOT}>{t.nav.signIn}</a>
            <a href={`/help${bn}`} className={FOOT}>{t.foot.help}</a>
            <a href="/privacy" className={FOOT}>{t.foot.privacy}</a>
            <a href="/terms" className={FOOT}>{t.foot.terms}</a>
            <a href="/docs" className={FOOT}>Docs</a>
          </nav>
        </div>
      </footer>
    </div>
  );
}

function Tick({ children }: { children: string }) {
  return <li className="flex gap-2.5"><Icon name="check" className="mt-[3px] h-[18px] w-[18px] shrink-0 text-accent" /><span>{children}</span></li>;
}

// The product as it looks, drawn in HTML so it stays sharp and never goes
// stale as a screenshot would. A picture, not controls: nothing in it works.
function Preview({ t }: { t: LandingCopy["preview"] }) {
  return (
    <figure className="min-w-0">
      <div className="relative rounded-xl border border-[#d3dcd7] bg-surface shadow-pop sm:mb-10 sm:mr-10">
        <div className="flex items-center justify-between gap-3 border-b border-hairline px-4 py-2.5 text-[0.8rem]">
          <span className="font-semibold text-ink">{t.crumb}</span>
          <span className="rounded-md bg-[#fdf6e2] px-2 py-0.5 text-[0.72rem] font-semibold text-[#5c4200] ring-1 ring-inset ring-[#ecd894]">{t.sample}</span>
        </div>
        <div className="px-4 pb-5 pt-4 sm:px-5 sm:pb-6 sm:pr-[13.5rem]">
          <p className="text-[0.8rem] text-muted">{t.bill}</p>
          <p className="mt-0.5 text-[1.9rem] font-extrabold leading-tight tracking-[-0.02em] text-ink tabular-nums">৳15,000</p>
          <p className="text-[0.8rem] text-muted">{t.owed}</p>
          <ul className="mt-4 divide-y divide-hairline border-y border-hairline text-[0.85rem]">
            {t.rows.map((r) => (
              <li key={r.t} className="py-2.5">
                <span className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1"><b className="font-semibold text-ink">{r.t}</b><Chip tone={r.tone}>{r.s}</Chip></span>
                <span className="mt-0.5 block text-[0.78rem] text-muted">{r.d}</span>
              </li>
            ))}
          </ul>
          <span className="mt-4 inline-flex min-h-10 items-center rounded-lg bg-accent px-4 py-1.5 text-[0.85rem] font-semibold text-white">{t.verify}</span>
        </div>
        {/* The retailer's phone: the same bill, their choices. */}
        <div className="border-t border-hairline bg-paper p-4 sm:absolute sm:-bottom-10 sm:-right-10 sm:w-[14.5rem] sm:rounded-2xl sm:border sm:border-[#c3cfc8] sm:shadow-pop">
          <p className="text-[0.76rem] font-semibold text-accent">{t.link}</p>
          <p className="mt-2 flex items-baseline justify-between text-ink"><span className="text-[0.82rem] font-semibold">INV-218</span><b className="text-[1.1rem] font-extrabold tabular-nums">৳15,000</b></p>
          <ul className="mt-2.5 grid gap-1.5 text-[0.78rem] font-semibold text-ink">
            {t.options.map((o) => <li key={o} className="rounded-lg border border-hairline bg-surface px-2.5 py-2 [text-wrap:balance]">{o}</li>)}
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
const H2 = "text-[clamp(1.55rem,3vw,2.1rem)] font-extrabold leading-[1.22] tracking-[-0.02em] text-ink";
