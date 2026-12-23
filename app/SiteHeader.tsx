import Wordmark from "./Wordmark";

/** The deep green bar of every public page (new look), so help, terms, docs and
 *  a receipt look like the same place as the home page. */
export default function SiteHeader({ label, links = [], width = "max-w-[1080px]" }: { label?: string; links?: [href: string, text: string, lang?: "en" | "bn"][]; width?: string }) {
  return (
    <header className="bg-accent-deep text-white print:hidden">
      <div className={`mx-auto flex min-h-16 w-full items-center justify-between gap-5 px-5 sm:px-8 ${width}`}>
        <Wordmark size="md" dark />
        {links.length > 0 && (
          <nav aria-label={label} className="flex gap-5">
            {links.map(([href, text, lang]) => <a key={href} href={href} lang={lang} className="inline-flex min-h-11 items-center text-[0.95rem] font-medium text-white/85 hover:text-white focus-visible:outline-accent-sun">{text}</a>)}
          </nav>
        )}
      </div>
    </header>
  );
}
