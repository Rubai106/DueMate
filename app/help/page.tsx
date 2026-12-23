import type { Metadata } from "next";
import { HELP } from "@/lib/help-copy";
import { supportContact } from "@/lib/support";
import Wordmark from "../Wordmark";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Help — DueMate", description: "Short steps for owners, staff, SRs and shopkeepers." };

const LINK = "inline-flex min-h-11 items-center text-sm font-medium text-muted hover:text-accent";

export default async function HelpPage({ searchParams }: { searchParams: Promise<{ lang?: string }> }) {
  const lang = (await searchParams).lang === "bn" ? "bn" : "en", t = HELP[lang], support = supportContact();
  const toc = [...t.sections.map((s) => [s.id, s.title]), ["contact", t.contact]];
  return (
    <div lang={lang} className="min-h-screen bg-surface font-body text-ink">
      <header className="border-b border-hairline">
        <div className="mx-auto flex h-16 max-w-[1080px] items-center justify-between px-5 sm:px-8">
          <Wordmark size="md" />
          <nav aria-label="Help" className="flex gap-5"><a href={t.otherHref} className={LINK}>{t.other}</a><a href="/login" className={LINK}>{lang === "bn" ? "সাইন ইন" : "Sign in"}</a></nav>
        </div>
      </header>
      <div className="mx-auto grid max-w-[1080px] gap-x-16 px-5 pb-24 pt-10 sm:px-8 lg:grid-cols-[13rem_minmax(0,1fr)]">
        <nav aria-label={t.contents} className="mb-8 lg:sticky lg:top-8 lg:mb-0 lg:self-start">
          <ul className="flex flex-wrap gap-x-5 lg:block">{toc.map(([id, title]) => <li key={id}><a href={`#${id}`} className={LINK}>{title}</a></li>)}</ul>
        </nav>
        <main className="min-w-0 max-w-[44rem]">
          <h1 className="text-[2rem] font-extrabold leading-tight tracking-[-0.02em] sm:text-[2.3rem]">{t.title}</h1>
          <p className="mt-2 text-muted">{t.sub}</p>
          {t.sections.map((s) => (
            <section key={s.id} id={s.id} className="mt-9 scroll-mt-6">
              <h2 className="text-[1.25rem] font-bold">{s.title}</h2>
              <div className="mt-3 divide-y divide-hairline border-y border-hairline">
                {s.items.map((it) => (
                  <details key={it.q} className="group">
                    <summary className="flex min-h-[3.25rem] cursor-pointer items-center justify-between gap-4 py-2 font-semibold hover:text-accent">{it.q}<span aria-hidden="true" className="text-xl leading-none text-accent group-open:rotate-45">+</span></summary>
                    <ol className="list-decimal space-y-1.5 pb-5 pl-5 leading-[1.65] text-[#33403a]">{it.steps.map((x) => <li key={x}>{x}</li>)}</ol>
                  </details>
                ))}
              </div>
            </section>
          ))}
          <section id="contact" className="mt-10 scroll-mt-6 rounded-xl border border-hairline bg-paper p-5">
            <h2 className="text-[1.25rem] font-bold">{t.contact}</h2>
            {support ? <><p className="mt-2"><a href={support.href} className="inline-flex min-h-11 items-center text-[1.15rem] font-bold text-accent">{support.text}</a></p><p className="leading-relaxed text-muted">{t.contactText}</p></> : <p className="mt-2 leading-relaxed text-muted">{t.noContact}</p>}
          </section>
        </main>
      </div>
    </div>
  );
}
