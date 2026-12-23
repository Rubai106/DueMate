"use client";

import { formatDateBD } from "@/lib/dates";
import { formatTaka } from "@/lib/format";
import { LANDING, type LandingCopy } from "@/lib/landing-copy";
import LandingClient from "./LandingClient";
import Wordmark from "./Wordmark";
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
      <header className="sticky top-0 z-40 bg-accent-deep text-white">
        <div className={`${WRAP} flex h-16 items-center gap-4 sm:gap-6`}>
          <Wordmark size="md" href="#top" dark />
          <nav className="ml-6 hidden items-center gap-7 min-[961px]:flex" aria-label="Main">
            <a href="#how" className={NAV}>{t.nav.how}</a>
            <a href="#features" className={NAV}>{t.nav.features}</a>
            <a href="#plans" className={NAV}>{t.nav.plans}</a>
            <a href="#questions" className={NAV}>{t.nav.faq}</a>
          </nav>
          <div className="ml-auto flex items-center gap-4 sm:gap-6">
            <a href={t.nav.otherHref} lang={lang === "bn" ? "en" : "bn"} className={NAV}>{t.nav.other}</a>
            <a href="/login" className={`${NAV}`}>{t.nav.signIn}</a>
            <a href="/register" className="hidden min-h-11 items-center whitespace-nowrap rounded-lg border border-white/35 px-4 text-[0.95rem] font-semibold text-white transition-colors hover:border-white focus-visible:outline-accent-sun min-[600px]:inline-flex">{t.nav.start}</a>
          </div>
        </div>
      </header>

      <main id="top">
        <section className="bg-accent-deep text-white">
          <div className={`${WRAP} grid items-center gap-x-14 gap-y-12 pb-14 pt-9 sm:pt-14 min-[1025px]:grid-cols-[minmax(0,1fr)_minmax(0,1.05fr)] min-[1025px]:pb-20 min-[1025px]:pt-16`}>
            <div>
              <h1 className="max-w-[15ch] text-[clamp(2.4rem,5.4vw,4.1rem)] font-extrabold leading-[1.04] tracking-[-0.04em] [text-wrap:balance] [&:lang(bn)]:max-w-[18ch] [&:lang(bn)]:text-[clamp(2rem,4.2vw,3.1rem)] [&:lang(bn)]:leading-[1.32] [&:lang(bn)]:tracking-normal">{t.hero.title}</h1>
              <p className="mt-6 max-w-[33rem] text-[1.12rem] leading-[1.65] text-white/85">{t.hero.sub}</p>
              <div className="mt-8 flex flex-wrap items-center gap-x-6 gap-y-3">
                <a href="/register" className={`${CTA} bg-accent-sun text-accent-deep hover:bg-[#ffd95e]`}>{t.hero.start}</a>
                <p className="flex flex-wrap items-center gap-x-1.5 text-white/85">{t.hero.have} <a href="/login" className="inline-flex min-h-12 items-center font-semibold text-white hover:text-accent-sun focus-visible:outline-accent-sun">{t.nav.signIn}</a></p>
              </div>
              <p className="mt-5 max-w-[33rem] text-[0.95rem] leading-relaxed text-white/75">{t.hero.note}</p>
              {support && <p className="mt-2"><a href={support.href} className="inline-flex min-h-11 items-center font-semibold text-accent-sun focus-visible:outline-accent-sun">{t.hero.talk}: {support.text}</a></p>}
            </div>
            <Preview t={t.preview} />
          </div>
          <p className="border-t border-white/10 bg-black/15"><span className={`${WRAP} block py-3.5 text-[0.95rem] text-white/85`}>{t.hero.kicker}</span></p>
        </section>

        {/* What is said at the counter, and the answer beside it. */}
        <section className={`${WRAP} pt-16 min-[901px]:pt-24`} aria-labelledby="problems-heading">
          <h2 id="problems-heading" className={H2}>{t.problems.title}</h2>
          <dl className="mt-8 border-b border-hairline min-[901px]:mt-10">
            {t.problems.items.map(([k, v]) => (
              <div key={k} className="grid gap-x-12 gap-y-2 border-t border-hairline py-7 min-[901px]:grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)] min-[901px]:items-center min-[901px]:py-9">
                <dt className="text-[clamp(1.35rem,2.6vw,1.95rem)] font-bold leading-[1.25] tracking-[-0.02em] text-ink [&:lang(bn)]:tracking-normal">{k}</dt>
                <dd className="max-w-[34rem] text-[1.05rem] leading-[1.65]">{v}</dd>
              </div>
            ))}
          </dl>
        </section>

        {/* The day as a route: one road, four stops. */}
        <section className={`${WRAP} scroll-mt-16 pt-16 min-[901px]:pt-24`} id="how" aria-labelledby="how-heading">
          <h2 id="how-heading" className={H2}>{t.day.title}</h2>
          <p className="mt-2 text-[1.08rem]">{t.day.sub}</p>
          <ol className="mt-10 grid min-[901px]:grid-cols-4">
            {t.day.items.map((d, i) => (
              <li key={d.when} className={`relative pb-9 pl-9 min-[901px]:pb-0 min-[901px]:pl-0 min-[901px]:pr-7 min-[901px]:pt-10 ${i < 3 ? "before:absolute before:bottom-0 before:left-[8px] before:top-3 before:w-[3px] before:bg-accent min-[901px]:before:bottom-auto min-[901px]:before:left-3 min-[901px]:before:right-0 min-[901px]:before:top-[8px] min-[901px]:before:h-[3px] min-[901px]:before:w-auto" : ""}`}>
                <span aria-hidden="true" className={`absolute left-0 top-1 h-[19px] w-[19px] rounded-full border-[4px] border-accent min-[901px]:top-0 ${i === 3 ? "bg-accent-sun" : "bg-surface"}`} />
                <h3 className="text-[1.3rem] font-bold leading-tight text-ink">{d.who}</h3>
                <p className="mt-0.5 font-semibold text-accent">{d.when}</p>
                <p className="mt-2.5 text-[0.98rem] leading-[1.6]">{d.text}</p>
              </li>
            ))}
          </ol>
        </section>

        {/* The bill's story as a khata page. */}
        <section className="mt-16 bg-[#e6efe9] min-[901px]:mt-24" aria-labelledby="steps-heading">
          <div className={`${WRAP} py-14 min-[901px]:py-20`}>
          <div className="flex items-center justify-between gap-6">
            <div>
              <h2 id="steps-heading" className="text-[clamp(1.9rem,4.4vw,3rem)] font-extrabold leading-[1.1] tracking-[-0.03em] text-ink [&:lang(bn)]:leading-[1.3] [&:lang(bn)]:tracking-normal">{t.steps.title}</h2>
              <p className="mt-3 max-w-[38rem] text-[1.08rem] leading-[1.6]">{t.steps.sub}</p>
            </div>
            {/* The taka coin — 3D via LandingClient, static SVG when WebGL is unavailable. */}
            <div className="relative hidden w-[104px] shrink-0 sm:block [&_.landing-coin-fallback]:!h-[104px] [&_.landing-coin-fallback]:!w-[104px] [&_canvas]:!h-[104px] [&_canvas]:!w-[104px]">
              <LandingClient />
              <div className="landing-coin-fallback" aria-hidden="true">
                <svg viewBox="0 0 100 100"><circle cx="50" cy="50" r="46" fill="#0b7a54" stroke="#0a2e22" strokeWidth="3" /><circle cx="50" cy="50" r="34" fill="none" stroke="#e0f0e8" strokeWidth="2" /><text x="50" y="66" fontSize="42" textAnchor="middle" fill="#f4f6f5" fontWeight="bold">{"\u09f3"}</text></svg>
              </div>
            </div>
          </div>
          <div className="khata mt-9 overflow-hidden rounded-lg border border-[#cbd8d1] [--margin:3rem] sm:[--margin:4.5rem]">
            <div aria-hidden="true" className="khata-row flex justify-between gap-4 py-2.5 pl-[4.25rem] pr-4 text-sm font-semibold text-muted sm:pl-[6.25rem] sm:pr-7"><span>INV-218</span><span>{t.steps.owed}</span></div>
            <ol>
              {t.steps.items.map((st, i) => (
                <li key={st.title} className={`khata-row grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-5 gap-y-1 py-4 pl-[4.25rem] pr-4 last:border-0 sm:pl-[6.25rem] sm:pr-7 min-[901px]:grid-cols-[13rem_minmax(0,1fr)_9rem_8.5rem] min-[901px]:py-5 ${i === 3 ? "bg-[#fffbe9]" : ""}`}>
                  <h3 className="text-[1.2rem] font-bold leading-tight text-ink"><span aria-hidden="true" className="absolute left-0 w-12 text-center text-base font-semibold text-muted sm:w-[4.5rem]">{i + 1}</span>{st.title}</h3>
                  <p className="text-right min-[901px]:order-last"><span className="sr-only">{t.steps.owed}: </span><b className={`text-[1.35rem] font-extrabold tracking-[-0.02em] tabular-nums sm:text-[1.6rem] ${i === 3 ? "text-accent" : "text-ink"}`}>{st.owed}</b></p>
                  <p className="col-span-full text-[0.98rem] leading-[1.5] min-[901px]:col-span-1"><b className="block font-semibold text-ink">{st.lead}</b>{st.text}</p>
                  <p className="col-span-full pt-1 min-[901px]:col-span-1 min-[901px]:pt-0 min-[901px]:text-center">{i === 3 ? <span className="stamp text-[#c0392b]">{st.chip}</span> : <span className="text-[0.95rem] font-medium text-muted">{st.chip}</span>}</p>
                </li>
              ))}
            </ol>
          </div>
          <p className="mt-3 text-sm text-[#4b5750]">{t.steps.sample}</p>

          {/* v0.12.1 (audit J-P2-01): a real record of the sample workspace, read
              at request time. On any other database it is absent, never faked. */}
          {heroReceipt && (
            <div className="mt-8 flex flex-wrap items-center gap-x-6 gap-y-3 border-t border-hairline pt-5">
              <div className="min-w-0 flex-1 basis-[18rem]">
                <p className="text-xs font-semibold text-accent">{t.receipt.label}</p>
                <p className="mt-0.5 text-[0.95rem] text-ink">
                  {heroReceipt.shop_name} · {heroReceipt.invoice_number} · {formatTaka(heroReceipt.amount)} · {formatDateBD(heroReceipt.promised_date, lang)} · {t.receipt.word} <b className="font-bold">{heroReceipt.code}</b>
                </p>
              </div>
              <a href={`/receipts/verify?code=${heroReceipt.code}`} className="inline-flex min-h-11 items-center rounded-lg border border-[#c9d3cd] bg-surface px-4 text-sm font-semibold text-ink transition-colors hover:border-accent">{t.receipt.check}</a>
            </div>
          )}
          </div>
        </section>

        <section className={`${WRAP} scroll-mt-16 pt-16 min-[901px]:pt-24`} id="features" aria-labelledby="features-heading">
          <h2 id="features-heading" className={H2}>{t.roles.title}</h2>
          <div className="mt-9 grid gap-4 min-[901px]:grid-cols-12">
            {t.roles.items.map((r, i) => {
              const dark = i === 3;
              return (
                <div key={r.who} className={`grid content-between gap-7 rounded-xl p-6 sm:p-8 ${i === 0 || dark ? "min-[901px]:col-span-7" : "min-[901px]:col-span-5"} ${dark ? "bg-accent-deep text-white/90" : i === 0 ? "bg-[#fdf3cf]" : "bg-paper"}`}>
                  <div>
                    <h3 className={`text-[1.5rem] font-extrabold tracking-[-0.02em] ${dark ? "text-white" : "text-ink"}`}>{r.who}</h3>
                    <ul className="mt-3 grid gap-1.5 text-[1.02rem] leading-[1.55]">{r.points.map((p) => <li key={p}>{p}</li>)}</ul>
                  </div>
                  <Piece i={i} t={t.pieces} />
                </div>
              );
            })}
          </div>
        </section>

        <section className={`${WRAP} grid gap-x-16 gap-y-8 pt-16 min-[901px]:grid-cols-[minmax(0,1fr)_minmax(0,1.5fr)] min-[901px]:pt-24`} id="start" aria-labelledby="start-heading">
          <div className="min-[901px]:sticky min-[901px]:top-24 min-[901px]:self-start">
            <h2 id="start-heading" className={H2}>{t.start.title}</h2>
            <a href="/register" className={`${CTA} mt-6 bg-accent text-white hover:bg-accent-panel`}>{t.hero.start}</a>
          </div>
          <ol className="border-b border-hairline">
            {t.start.items.map(([k, v], i) => (
              <li key={k} className="grid grid-cols-[3.25rem_minmax(0,1fr)] border-t border-hairline py-5">
                <span aria-hidden="true" className="text-[2rem] font-extrabold leading-none text-accent">{i + 1}</span>
                <div><h3 className="text-[1.15rem] font-bold leading-snug text-ink">{k}</h3><p className="mt-1 leading-[1.6]">{v}</p></div>
              </li>
            ))}
          </ol>
        </section>

        <section className={`${WRAP} scroll-mt-16 pt-16 min-[901px]:pt-24`} id="plans" aria-labelledby="plans-heading">
          <h2 id="plans-heading" className={H2}>{t.plans.title}</h2>
          <p className="mt-2 text-[1.08rem]">{t.plans.sub}</p>
          <div className="mt-8 grid overflow-hidden rounded-xl border border-hairline min-[901px]:grid-cols-[1.25fr_1fr_1fr_1fr]">
            {[t.plans.trial, ...t.plans.items].map((p, i) => (
              <div key={p.name} className={`flex flex-col p-6 ${i === 0 ? "bg-accent text-white" : "border-hairline max-[900px]:border-t min-[901px]:[&:not(:nth-child(2))]:border-l"}`}>
                <h3 className={`text-[1.1rem] font-bold ${i === 0 ? "" : "text-ink"}`}>{p.name}</h3>
                <p className={`mt-1 ${i === 0 ? "" : "text-ink"}`}><b className="text-[2.4rem] font-extrabold leading-tight tracking-[-0.03em] tabular-nums">{p.price}</b>{i > 0 && <span className="ml-1.5 text-muted">{t.plans.month}</span>}</p>
                <ul className="mt-3 flex-1 space-y-1">{p.points.map((x) => <li key={x}>{x}</li>)}</ul>
                {i === 0 && <a href="/register" className={`${CTA} mt-6 bg-white text-accent-deep hover:bg-accent-soft`}>{t.hero.start}</a>}
              </div>
            ))}
          </div>
          <p className="mt-4 max-w-[46rem] leading-[1.6]">{t.plans.note}</p>
        </section>

        <section className={`${WRAP} pt-16 min-[901px]:pt-24`} id="trust" aria-labelledby="trust-heading">
          <h2 id="trust-heading" className={H2}>{t.trust.title}</h2>
          <dl className="mt-8 grid gap-x-14 border-b border-hairline sm:grid-cols-2">
            {t.trust.items.map(([k, v]) => (
              <div key={k} className="border-t border-hairline py-6"><dt className="text-[1.2rem] font-bold tracking-[-0.01em] text-ink">{k}</dt><dd className="mt-1.5 leading-[1.65]">{v}</dd></div>
            ))}
          </dl>
        </section>

        <section className={`${WRAP} grid scroll-mt-16 gap-x-16 gap-y-10 pt-16 min-[961px]:grid-cols-[minmax(0,1.7fr)_minmax(0,1fr)] min-[961px]:pt-24`} id="questions">
          <div>
            <h2 className={H2}>{t.faq.title}</h2>
            <div className="mt-6 divide-y divide-hairline border-y border-hairline">
              {t.faq.items.map(([k, v]) => (
                <details key={k} className="group">
                  <summary className="flex min-h-[3.75rem] cursor-pointer items-center justify-between gap-4 py-2 text-[1.08rem] font-semibold text-ink hover:text-accent">{k}<span aria-hidden="true" className="text-2xl leading-none text-accent group-open:rotate-45">+</span></summary>
                  <p className="max-w-[42rem] pb-6 leading-[1.7]">{v}</p>
                </details>
              ))}
            </div>
          </div>
          <div className="self-start rounded-xl bg-paper p-6 sm:p-7">
            <h2 className="text-[1.2rem] font-bold text-ink">{t.know.title}</h2>
            <dl className="mt-4 grid gap-5">
              {t.know.items.map(([k, v]) => <div key={k}><dt className="font-semibold text-ink">{k}</dt><dd className="mt-0.5 text-[0.98rem] leading-[1.6]">{v}</dd></div>)}
            </dl>
          </div>
        </section>
      </main>

      <footer className="mt-16 bg-accent-deep text-white min-[901px]:mt-24">
        <section className={`${WRAP} py-14 min-[901px]:py-20`} aria-labelledby="close-heading">
          <h2 id="close-heading" className="max-w-[20ch] text-[clamp(1.9rem,4.4vw,3rem)] font-extrabold leading-[1.12] tracking-[-0.03em] [&:lang(bn)]:leading-[1.32] [&:lang(bn)]:tracking-normal">{t.close.title}</h2>
          <p className="mt-3 text-[1.08rem] text-white/85">{t.close.sub}</p>
          <a href="/register" className={`${CTA} mt-7 bg-accent-sun text-accent-deep hover:bg-[#ffd95e]`}>{t.hero.start}</a>
        </section>
        <div className="border-t border-white/15">
        <div className={`${WRAP} flex flex-wrap items-center justify-between gap-x-8 gap-y-3 py-5`}>
          <p className="text-[0.95rem] text-white/75">© 2026 DueMate{support && <> · <a href={support.href} className="hover:text-white">{support.text}</a></>}</p>
          <nav className="flex flex-wrap gap-x-6" aria-label="Footer">
            <a href="/login" className={FOOT}>{t.nav.signIn}</a>
            <a href={`/help${bn}`} className={FOOT}>{t.foot.help}</a>
            <a href="/privacy" className={FOOT}>{t.foot.privacy}</a>
            <a href="/terms" className={FOOT}>{t.foot.terms}</a>
            <a href="/docs" className={FOOT}>Docs</a>
          </nav>
        </div>
        </div>
      </footer>
    </div>
  );
}

// One piece of the product for each person, drawn in HTML like Preview below.
// Pictures, not controls.
function Piece({ i, t }: { i: number; t: LandingCopy["pieces"] }) {
  const box = "rounded-lg bg-surface text-ink ring-1 ring-black/[0.08]";
  if (i === 0) return (
    <div className={`${box} flex flex-wrap items-center justify-between gap-3 px-5 py-4`}>
      <span><span className="block text-sm text-muted">{t.waiting}</span><b className="text-[1.7rem] font-extrabold tracking-[-0.03em] tabular-nums">৳10,000</b></span>
      <span className="rounded-lg bg-accent px-4 py-2.5 text-[0.95rem] font-semibold text-white">{t.confirm}</span>
    </div>
  );
  if (i === 1) return (
    <ul className={`${box} divide-y divide-hairline overflow-hidden text-[0.95rem]`}>
      {t.rows.map(([shop, amount, mark]) => (
        <li key={shop} className={`flex flex-wrap items-baseline justify-between gap-x-3 px-4 py-2.5 ${mark ? "bg-[#fff6da]" : ""}`}><span className="font-medium">{shop}</span><b className="font-bold tabular-nums">{amount}</b>{mark && <span className="w-full text-sm text-[#7a4a00]">{mark}</span>}</li>
      ))}
    </ul>
  );
  if (i === 2) return (
    <div className={`${box} px-4 py-3.5`}>
      <p className="flex items-baseline justify-between gap-3"><b className="font-bold">{t.shop}</b><b className="font-bold tabular-nums">৳15,000</b></p>
      <p className="mt-3 flex gap-2 text-center text-[0.95rem] font-semibold"><span className="flex-1 rounded-lg bg-accent py-2.5 text-white">{t.cash}</span><span className="flex-1 rounded-lg border border-[#c9d3cd] py-2.5">{t.visit}</span></p>
    </div>
  );
  return (
    <div className={`${box} flex flex-wrap items-center justify-between gap-4 px-5 py-4`}>
      <span><span className="block text-sm text-muted">{t.receipt}</span><b className="text-[1.7rem] font-extrabold tracking-[-0.03em] tabular-nums">৳10,000</b><span className="block text-sm text-muted">{t.left}</span></span>
      <span className="stamp text-[#c0392b]">{t.stamp}</span>
    </div>
  );
}

// The product as it looks, drawn in HTML so it stays sharp and never goes
// stale as a screenshot would. A picture, not controls: nothing in it works.
function Preview({ t }: { t: LandingCopy["preview"] }) {
  return (
    <figure className="min-w-0 text-ink sm:pb-12">
      <div className="relative sm:pr-14">
        <div className="overflow-hidden rounded-xl bg-paper shadow-pop">
          <div className="flex items-center justify-between gap-3 bg-surface px-5 py-3 text-[0.88rem]">
            <b className="font-bold">{t.crumb}</b>
            <span className="text-muted">{t.sample}</span>
          </div>
          <div className="border-t border-hairline px-5 pb-6 pt-5 sm:pr-[12.5rem]">
            <p className="text-[2.6rem] font-extrabold leading-none tracking-[-0.04em] tabular-nums">৳15,000</p>
            <p className="mt-1.5 text-[0.92rem] text-muted">{t.owed}</p>
            <p className="mt-1 text-[0.92rem] font-semibold text-[#a1261b]">{t.bill}</p>
            <ul className="mt-5 grid gap-2">
              {t.rows.map((r) => (
                <li key={r.t} className="rounded-lg border border-hairline bg-surface px-3.5 py-2.5 text-[0.92rem]">
                  <span className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1"><b className="font-semibold">{r.t}</b><Chip tone={r.tone}>{r.s}</Chip></span>
                  <span className="mt-0.5 block text-[0.84rem] text-muted">{r.d}</span>
                </li>
              ))}
            </ul>
            <span className="mt-4 inline-flex min-h-11 items-center rounded-lg bg-accent px-4 py-1.5 text-[0.95rem] font-semibold text-white">{t.verify}</span>
          </div>
        </div>
        {/* The retailer's phone: the same bill, their choices. */}
        <div className="mx-auto -mt-3 w-[15rem] rounded-[1.9rem] bg-[#10130f] p-2 shadow-pop ring-1 ring-white/20 sm:absolute sm:-bottom-12 sm:right-0 sm:mt-0 sm:w-[13.75rem]">
          <div className="overflow-hidden rounded-[1.45rem] bg-surface">
            <div className="bg-accent px-4 pb-4 pt-5 text-white">
              <p className="text-[0.8rem] text-white/90">{t.link}</p>
              <p className="mt-1 text-[1.7rem] font-extrabold leading-tight tracking-[-0.03em] tabular-nums">৳15,000</p>
              <p className="text-[0.8rem] text-white/90">INV-218</p>
            </div>
            <ul className="grid gap-2 p-3 pb-4 text-[0.82rem] font-semibold leading-snug">
              {t.options.map((o, i) => <li key={o} className={`rounded-lg px-3 py-2.5 ${i === 0 ? "bg-accent-soft text-accent-panel" : "border border-hairline"}`}>{o}</li>)}
            </ul>
          </div>
        </div>
      </div>
    </figure>
  );
}

const WRAP = "mx-auto w-full max-w-[1200px] px-5 sm:px-8";
const NAV = "inline-flex min-h-11 items-center whitespace-nowrap text-[0.95rem] font-medium text-white/85 hover:text-white focus-visible:outline-accent-sun";
const FOOT = "inline-flex min-h-11 items-center text-[0.95rem] text-white/80 hover:text-white focus-visible:outline-accent-sun";
const CTA = "inline-flex min-h-[3.25rem] items-center justify-center rounded-lg px-6 text-[1.05rem] font-bold transition-colors focus-visible:outline-accent-sun";
const H2 = "max-w-[24ch] text-[clamp(1.75rem,3.6vw,2.6rem)] font-extrabold leading-[1.14] tracking-[-0.03em] text-ink [&:lang(bn)]:leading-[1.32] [&:lang(bn)]:tracking-normal";
