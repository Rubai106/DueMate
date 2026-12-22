import { Children, cloneElement, isValidElement, type ReactElement } from "react";
import Wordmark from "@/app/Wordmark";
// Shared shell for /privacy and /terms (v0.21.2, final audit B1). Plain,
// readable text pages in the site's colours — no decoration.
// v0.28.0: a contents rail on wide screens (a folded list on phones), built
// from the page's own h2 headings so it can never drift from the text.
export default function LegalPage({
  title,
  updated,
  version,
  children,
}: {
  title: string;
  updated: string;
  version: string;
  children: React.ReactNode;
}) {
  const toc: { id: string; label: string }[] = [];
  const body = Children.map(children, (c) => {
    if (!isValidElement(c) || c.type !== "h2") return c;
    const label = String((c.props as { children?: unknown }).children);
    const id = label.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
    toc.push({ id, label });
    return cloneElement(c as ReactElement<{ id?: string }>, { id });
  });
  const links = toc.map((t) => <li key={t.id}><a href={`#${t.id}`} className="block py-1.5 text-sm text-muted hover:text-accent">{t.label}</a></li>);
  const other = title === "Privacy" ? ["/terms", "Terms"] : ["/privacy", "Privacy"];
  return (
    <div className="min-h-screen bg-surface font-body text-ink">
      <header className="border-b border-hairline">
        <div className="mx-auto flex h-16 max-w-[1080px] items-center justify-between px-5 sm:px-8">
          <Wordmark size="md" />
          <nav aria-label="Legal" className="flex gap-5 text-sm font-medium">
            <a href={other[0]} className="inline-flex min-h-11 items-center text-muted hover:text-accent">{other[1]}</a>
            <a href="/login" className="inline-flex min-h-11 items-center text-muted hover:text-accent">Sign in</a>
          </nav>
        </div>
      </header>
      <div className="mx-auto grid max-w-[1080px] gap-x-16 px-5 pb-24 pt-10 sm:px-8 lg:grid-cols-[13rem_minmax(0,1fr)]">
        <nav aria-label="On this page" className="hidden lg:sticky lg:top-8 lg:block lg:self-start">
          <p className="text-sm font-semibold">On this page</p>
          <ul className="mt-2 border-l border-hairline pl-4">{links}</ul>
        </nav>
        <main className="min-w-0 max-w-[44rem] text-[0.98rem] leading-[1.7] text-[#33403a] [&_b]:text-ink [&_h2]:mt-10 [&_h2]:scroll-mt-6 [&_h2]:text-[1.2rem] [&_h2]:font-bold [&_h2]:text-ink [&_li]:mt-2 [&_p]:mt-3 [&_ul]:mt-3 [&_ul]:list-disc [&_ul]:pl-5 [&_ul]:marker:text-[#9db0a6]">
          <h1 className="text-[2rem] font-extrabold leading-tight tracking-[-0.02em] text-ink sm:text-[2.3rem]">{title}</h1>
          <p className="!mt-2 text-sm text-muted">
            Version {version} · last updated {updated}. Pilot-stage document, written to match what the software
            does today; it has not yet been reviewed by a lawyer.
          </p>
          <details className="mt-5 rounded-lg border border-hairline px-4 lg:hidden">
            <summary className="flex min-h-11 cursor-pointer items-center text-sm font-semibold text-ink">On this page</summary>
            <ul className="!mt-0 !list-none !pl-0 pb-2 [&_li]:!mt-0">{links}</ul>
          </details>
          {body}
        </main>
      </div>
    </div>
  );
}
