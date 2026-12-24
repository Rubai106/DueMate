import { Children, cloneElement, isValidElement, type ReactElement } from "react";
import SiteHeader from "@/app/SiteHeader";
import { LegalChips, LegalFind, LegalRail } from "./LegalTools";
// Shared shell for /privacy and /terms (v0.21.2, final audit B1). Plain,
// readable text pages in the site's colours — no decoration.
// v0.28.0: a contents rail on wide screens (chips on phones), built from the
// page's own h2 headings so it can never drift from the text. `short` is a plain
// summary above the text; the text itself is what counts, and says so.
export default function LegalPage({
  title,
  updated,
  version,
  short,
  children,
}: {
  title: string;
  updated: string;
  version: string;
  short: React.ReactNode;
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
  const other = title === "Privacy" ? ["/terms", "Terms"] : ["/privacy", "Privacy"];
  return (
    <div className="min-h-screen bg-surface font-body text-ink">
      <SiteHeader label="Legal" links={[[other[0], other[1]], ["/login", "Sign in"]]} />
      <div className="mx-auto grid max-w-[1080px] gap-x-16 px-5 pb-24 pt-10 sm:px-8 lg:grid-cols-[13rem_minmax(0,1fr)]">
        <nav aria-label="On this page" className="hidden lg:sticky lg:top-8 lg:block lg:self-start print:!hidden">
          <p className="text-sm font-semibold">On this page</p>
          <LegalRail topics={toc} />
        </nav>
        <main className="min-w-0 max-w-[48rem] text-[0.98rem] leading-[1.7] text-[#33403a] [&_b]:text-ink [&_h2]:mt-10 [&_h2]:scroll-mt-20 lg:[&_h2]:scroll-mt-6 [&_h2]:text-[1.2rem] [&_h2]:font-bold [&_h2]:text-ink [&_li:target]:rounded-md [&_li:target]:bg-[#fbf1d3] [&_li:target]:shadow-[0_0_0_6px_#fbf1d3] [&_li]:mt-2 [&_li]:scroll-mt-24 [&_p]:mt-3 [&_ul]:mt-3 [&_ul]:list-disc [&_ul]:pl-5 [&_ul]:marker:text-[#9db0a6]">
          <h1 className="text-[2.2rem] font-extrabold leading-tight tracking-[-0.03em] text-ink sm:text-[2.9rem]">{title}</h1>
          <p className="!mt-2 text-sm text-muted">
            Version {version} · last updated {updated}. Written to match what the software does today.
            A lawyer has not reviewed it yet.
          </p>
          <section aria-label="In short" className="mt-6 rounded-xl border border-hairline p-5 sm:p-6 print:hidden">
            <p className="!mt-0 flex flex-wrap items-baseline justify-between gap-x-4 text-ink"><b className="text-[1.2rem]">In short</b><span className="text-sm text-muted">A summary. The full text below is what counts.</span></p>
            {short}
          </section>
          <LegalChips topics={toc} />
          <LegalFind boxId="full-text" />
          <div id="full-text" className="[&>h2:first-child]:mt-6">{body}</div>
        </main>
      </div>
    </div>
  );
}
