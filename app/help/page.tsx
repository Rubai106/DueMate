import type { Metadata } from "next";
import { HELP, HELP_SCREENS } from "@/lib/help-copy";
import { supportContact } from "@/lib/support";
import SiteHeader from "../SiteHeader";
import HelpFinder from "./HelpFinder";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Help — DueMate", description: "Short steps for owners, staff, SRs and shopkeepers." };

export default async function HelpPage({ searchParams }: { searchParams: Promise<{ lang?: string }> }) {
  const lang = (await searchParams).lang === "bn" ? "bn" : "en", t = HELP[lang], support = supportContact();
  return (
    <div lang={lang} className="min-h-screen bg-[linear-gradient(#def3f6,#fff_26rem)] bg-no-repeat font-body text-ink">
      <SiteHeader label="Help" links={[[t.otherHref, t.other, lang === "bn" ? "en" : "bn"], ["/login", lang === "bn" ? "সাইন ইন" : "Sign in"]]} />
      <main className="mx-auto max-w-[1080px] px-5 pb-24 pt-10 sm:px-8">
        <h1 className="text-[2.2rem] font-extrabold leading-tight tracking-[-0.03em] sm:text-[2.9rem]">{t.title}</h1>
        <HelpFinder sections={t.sections} screens={HELP_SCREENS} lang={lang} />
        <section id="contact" className="mt-12 scroll-mt-6 rounded-xl bg-paper p-5 sm:p-6">
          <h2 className="text-[1.25rem] font-bold">{t.contact}</h2>
          {support ? <><p className="mt-2"><a href={support.href} className="inline-flex min-h-11 items-center text-[1.15rem] font-bold text-accent">{support.text}</a></p><p className="leading-relaxed text-muted">{t.contactText}</p></> : <p className="mt-2 leading-relaxed text-muted">{t.noContact}</p>}
        </section>
      </main>
    </div>
  );
}
