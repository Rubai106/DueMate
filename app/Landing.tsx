"use client";

import type { ReactNode } from "react";
import { formatDateBD } from "@/lib/dates";
import { formatTaka } from "@/lib/format";
import { LANDING } from "@/lib/landing-copy";
import { DayTabs, PlanPicker, Screen } from "./LandingClient";
import { Icon, type IconName } from "./dashboard/icons";
import SampleBill from "./SampleBill";
import Wordmark from "./Wordmark";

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
      <noscript><style>{".js-only{display:none!important}.js-panel{display:block!important}"}</style></noscript>
      <header className="sticky top-0 z-40 bg-accent-deep text-white">
        <div className={`${WRAP} flex h-16 items-center gap-4 sm:gap-6`}>
          <Wordmark size="md" href="#top" dark />
          <nav className="ml-6 hidden items-center gap-7 min-[961px]:flex" aria-label="Main">
            <a href="#features" className={NAV}>{t.nav.features}</a>
            <a href="#how" className={NAV}>{t.nav.how}</a>
            <a href="#plans" className={NAV}>{t.nav.plans}</a>
            <a href="#questions" className={NAV}>{t.nav.faq}</a>
          </nav>
          <div className="ml-auto flex items-center gap-4 sm:gap-6">
            {/* Both languages from 600px; on a phone, the one to change to. */}
            <p className="flex rounded-lg border border-white/35 p-0.5 text-[0.95rem] font-semibold">
              <b lang={lang} aria-current="true" className="hidden min-h-10 items-center rounded-md bg-white px-3 font-semibold text-accent-deep min-[600px]:inline-flex">{lang === "bn" ? "বাংলা" : "English"}</b>
              <a href={t.nav.otherHref} lang={lang === "bn" ? "en" : "bn"} className="inline-flex min-h-10 items-center rounded-md px-3 text-white hover:text-accent-sun focus-visible:outline-accent-sun">{t.nav.other}</a>
            </p>
            <a href="/login" className={`${NAV}`}>{t.nav.signIn}</a>
            <a href="/register" className="hidden min-h-11 items-center whitespace-nowrap rounded-lg border border-white/35 px-4 text-[0.95rem] font-semibold text-white transition-colors hover:border-white focus-visible:outline-accent-sun min-[600px]:inline-flex">{t.nav.start}</a>
          </div>
        </div>
      </header>

      <main id="top">
        <section className="bg-accent-deep text-white">
          <div className={`${WRAP} grid items-center gap-x-14 gap-y-8 pb-9 pt-7 sm:pt-14 min-[1025px]:grid-cols-[minmax(0,1fr)_minmax(0,1.05fr)] min-[1025px]:pb-20 min-[1025px]:pt-16`}>
            <div>
              <p className="mb-4 text-[0.95rem] font-medium text-accent-sun">{t.hero.kicker}</p>
              <h1 className="max-w-[15ch] text-[clamp(2.4rem,5.4vw,4.1rem)] font-extrabold leading-[1.04] tracking-[-0.04em] [text-wrap:balance] [&:lang(bn)]:max-w-[18ch] [&:lang(bn)]:text-[clamp(2rem,4.2vw,3.1rem)] [&:lang(bn)]:leading-[1.32] [&:lang(bn)]:tracking-normal">{t.hero.title}</h1>
              <p className="mt-6 max-w-[33rem] text-[1.12rem] leading-[1.65] text-white/85">{t.hero.sub}</p>
              <div className="mt-8 flex flex-wrap items-center gap-x-6 gap-y-3">
                <a href="/register" className={`${CTA} bg-accent-sun text-accent-deep hover:bg-[#ffd95e]`}>{t.hero.start}</a>
                {/* On a phone the bar above already has Sign in, and the facts below say the rest. */}
                <p className="flex flex-wrap items-center gap-x-1.5 text-white/85 max-[599px]:hidden">{t.hero.have} <a href="/login" className="inline-flex min-h-12 items-center font-semibold text-white hover:text-accent-sun focus-visible:outline-accent-sun">{t.nav.signIn}</a></p>
              </div>
              <p className="mt-5 max-w-[33rem] text-[0.95rem] leading-relaxed text-white/75 max-[599px]:hidden">{t.hero.note}</p>
              {support && <p className="mt-2"><a href={support.href} className="inline-flex min-h-11 items-center font-semibold text-accent-sun focus-visible:outline-accent-sun">{t.hero.talk}: {support.text}</a></p>}
            </div>
            <SampleBill t={t.sample} word={t.sampleWord} />
          </div>
          <div className={WRAP}><ul className="grid grid-cols-2 gap-x-5 border-t border-white/15 pb-5 pt-3 min-[901px]:grid-cols-4 min-[901px]:pb-8 min-[901px]:pt-5">
            {t.facts.map((f) => (
              <li key={f.href}><a href={f.href} className="group flex h-full min-h-16 flex-col justify-center py-2.5 focus-visible:outline-accent-sun"><b className="font-bold leading-snug group-hover:text-accent-sun">{f.text}</b><span className="mt-0.5 text-sm text-white/75">{f.more}</span></a></li>
            ))}
          </ul></div>
        </section>

        {/* What is said at the counter; opening one shows the screen that answers it. */}
        <section className={`${WRAP} scroll-mt-16 pt-11 min-[901px]:pt-24`} id="features" aria-labelledby="problems-heading">
          <h2 id="problems-heading" className={H2}>{t.problems.title}</h2>
          <div className="mt-5 divide-y divide-hairline border-y border-hairline min-[901px]:mt-7">
            {t.problems.items.map((p, i) => (
              <details key={p.said} name="said" open={i === 0} className="group">
                <summary className="flex min-h-16 cursor-pointer list-none items-center justify-between gap-5 py-3 min-[901px]:min-h-[4.5rem] min-[901px]:py-4 text-[clamp(1.2rem,2.4vw,1.65rem)] font-bold leading-snug tracking-[-0.02em] text-ink hover:text-accent [&::-webkit-details-marker]:hidden [&:lang(bn)]:tracking-normal">{p.said}<Plus /></summary>
                <div className="grid items-start gap-x-14 gap-y-4 pb-6 min-[901px]:grid-cols-2 min-[901px]:pb-8">
                  <p className="max-w-[34rem] text-[1.05rem] leading-[1.65]">{p.answer}</p>
                  <Screen s={p.screen} word={t.sampleWord} />
                </div>
              </details>
            ))}
          </div>
        </section>

        <section className={`${WRAP} band [--band:#e8f6f0] scroll-mt-16 mt-11 pb-11 pt-11 min-[901px]:pt-24 min-[901px]:mt-24 min-[901px]:pb-24`} id="how" aria-labelledby="how-heading">
          <h2 id="how-heading" className={H2}>{t.day.title}</h2>
          <p className="mt-2 text-[1.08rem]">{t.day.sub}</p>
          <DayTabs t={t.day} word={t.sampleWord} />
        </section>

        <section className={`${WRAP} scroll-mt-16 pt-11 min-[901px]:pt-24`} id="plans" aria-labelledby="plans-heading">
          <h2 id="plans-heading" className={H2}>{t.plans.title}</h2>
          <p className="mt-2 text-[1.08rem]">{t.plans.sub}</p>
          <PlanPicker t={t.plans} />
          <p className="mt-4 max-w-[46rem] leading-[1.6]">{t.plans.note}</p>
          <a href="/register" className={`${CTA} mt-5 bg-accent text-white hover:bg-accent-panel`}>{t.hero.start}</a>
        </section>

        <section className={`${WRAP} band [--band:#fff6dc] scroll-mt-16 mt-11 pb-11 pt-11 min-[901px]:pt-24 min-[901px]:mt-24 min-[901px]:pb-24`} id="trust" aria-labelledby="trust-heading">
          <h2 id="trust-heading" className={H2}>{t.trust.title}</h2>
          <dl className="mt-5 grid gap-3 sm:grid-cols-2 sm:gap-4 min-[901px]:mt-7">
            {t.trust.items.map(([k, v], i) => (
              <div key={k} data-part={TRUST[i][0]} className="relative rounded-xl bg-surface py-4 pl-[4.5rem] pr-4 sm:py-6 sm:pl-[5.25rem] sm:pr-6"><dt className="text-[1.2rem] font-bold tracking-[-0.01em] text-ink"><span aria-hidden="true" className="absolute left-4 top-4 grid h-10 w-10 place-items-center rounded-lg bg-[var(--hue)] text-white sm:left-6 sm:top-6"><Icon name={TRUST[i][1]} /></span>{k}</dt><dd className="mt-1 leading-[1.6] sm:mt-1.5">{v}</dd></div>
            ))}
          </dl>
          {/* A real record of the sample workspace, read at request time. On any
              other database it is absent, never faked (v0.12.1, audit J-P2-01). */}
          {heroReceipt && (
            <div className="mt-6 flex flex-wrap items-center gap-x-6 gap-y-3 rounded-xl bg-surface px-5 py-4">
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

        <section className={`${WRAP} scroll-mt-16 pt-11 min-[901px]:pt-24`} id="questions" aria-labelledby="questions-heading">
          <h2 id="questions-heading" className={H2}>{t.faq.title}</h2>
          {/* Two columns that open on their own, so one answer does not push the other column. */}
          <div className="mt-6 grid items-start gap-x-14 border-t border-hairline min-[901px]:grid-cols-2">
            {[t.faq.items.slice(0, 4), t.faq.items.slice(4)].map((half, i) => (
              <div key={i}>
                {half.map(([k, v]) => (
                  <details key={k} className="group border-b border-hairline">
                    <summary className="flex min-h-[3.25rem] cursor-pointer list-none items-center justify-between gap-4 py-2 text-[1.05rem] font-semibold text-ink hover:text-accent [&::-webkit-details-marker]:hidden">{k}<Plus /></summary>
                    <p className="max-w-[42rem] pb-6 leading-[1.7]">{v}</p>
                  </details>
                ))}
              </div>
            ))}
          </div>
        </section>
      </main>

      <footer className="mt-12 bg-accent-deep text-white min-[901px]:mt-24">
        <section className={`${WRAP} grid scroll-mt-16 gap-x-16 gap-y-8 py-11 min-[901px]:grid-cols-2 min-[901px]:py-20`} id="start" aria-labelledby="close-heading">
          <div>
            <h2 id="close-heading" className="max-w-[16ch] text-[clamp(1.9rem,4.4vw,3rem)] font-extrabold leading-[1.12] tracking-[-0.03em] [&:lang(bn)]:leading-[1.32] [&:lang(bn)]:tracking-normal">{t.close.title}</h2>
            <p className="mt-3 text-[1.08rem] text-white/85">{t.close.sub}</p>
            <a href="/register" className={`${CTA} mt-6 bg-accent-sun text-accent-deep hover:bg-[#ffd95e]`}>{t.hero.start}</a>
          </div>
          <div>
            <h3 className="font-semibold text-accent-sun">{t.start.title}</h3>
            <ol className="mt-3 divide-y divide-white/15 border-y border-white/15">
              {t.start.items.map(([k, v], i) => (
                <li key={k} className="grid grid-cols-[2.5rem_minmax(0,1fr)] py-3 sm:py-3.5">
                  <span aria-hidden="true" className="text-[1.35rem] font-extrabold leading-snug text-accent-sun">{i + 1}</span>
                  <p><b className="block text-[1.05rem] font-bold">{k}</b><span className="mt-0.5 block text-[0.95rem] leading-normal text-white/80">{v}</span></p>
                </li>
              ))}
            </ol>
          </div>
        </section>
        <div className="border-t border-white/15">
          <div className={`${WRAP} py-8 min-[901px]:py-10`}>
            <nav className="grid grid-cols-2 gap-x-6 gap-y-5 min-[901px]:grid-cols-4" aria-label="Footer">
              <FootGroup title={t.foot.groups[0]}><a href="#sample" className={FOOT}>{t.foot.try}</a><a href="#how" className={FOOT}>{t.nav.how}</a><a href="#plans" className={FOOT}>{t.nav.plans}</a></FootGroup>
              <FootGroup title={t.foot.groups[1]}><a href="#questions" className={FOOT}>{t.foot.questions}</a><a href={`/help${bn}`} className={FOOT}>{t.foot.help}</a>{support && <a href={support.href} className={FOOT}>{support.text}</a>}</FootGroup>
              <FootGroup title={t.foot.groups[2]}><a href="/receipts/verify" className={FOOT}>{t.foot.receipt}</a><a href="/privacy" className={FOOT}>{t.foot.privacy}</a><a href="/terms" className={FOOT}>{t.foot.terms}</a><a href="/docs" className={FOOT}>Docs</a></FootGroup>
              <FootGroup title={t.foot.groups[3]}><a href="/login" className={FOOT}>{t.nav.signIn}</a><a href="/register" className={FOOT}>{t.hero.start}</a><a href={t.nav.otherHref} lang={lang === "bn" ? "en" : "bn"} className={FOOT}>{t.nav.other}</a></FootGroup>
            </nav>
            <p className="mt-6 flex flex-wrap justify-between gap-x-8 gap-y-1 text-[0.95rem] text-white/75"><span>{t.foot.limit}</span><span>© 2026 DueMate</span></p>
          </div>
        </div>
      </footer>
    </div>
  );
}

function FootGroup({ title, children }: { title: string; children: ReactNode }) {
  return <div className="flex flex-col items-start"><p className="mb-1 text-sm font-semibold text-white/65">{title}</p>{children}</div>;
}

/** Opens and closes: a plus that turns into a cross. */
function Plus() {
  return <span aria-hidden="true" className="shrink-0 text-2xl font-normal leading-none text-accent transition-transform group-open:rotate-45">+</span>;
}

/** A colour and a picture for each of the four points. */
const TRUST: [string, IconName][] = [["agreements", "file"], ["retailers", "agreements"], ["money", "money"], ["follow-up", "followup"]];
const WRAP = "mx-auto w-full max-w-[1200px] px-5 sm:px-8";
const NAV = "inline-flex min-h-11 items-center whitespace-nowrap text-[0.95rem] font-medium text-white/85 hover:text-white focus-visible:outline-accent-sun";
const FOOT = "inline-flex min-h-11 items-center text-[0.95rem] text-white/80 hover:text-white focus-visible:outline-accent-sun";
const CTA = "inline-flex min-h-[3.25rem] items-center justify-center rounded-lg px-6 text-[1.05rem] font-bold transition-colors focus-visible:outline-accent-sun";
const H2 = "max-w-[24ch] text-[clamp(1.75rem,3.6vw,2.6rem)] font-extrabold leading-[1.14] tracking-[-0.03em] text-ink [&:lang(bn)]:leading-[1.32] [&:lang(bn)]:tracking-normal";
