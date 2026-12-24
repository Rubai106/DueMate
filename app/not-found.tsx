import type { ReactNode } from "react";
import SiteHeader from "@/app/SiteHeader";
import PasteLinkForm from "@/app/retailer/PasteLinkForm";
import { RETAILER_STRINGS } from "@/lib/retailer-i18n";
import { inputCls, goldBtn } from "@/lib/ui";
// v0.21.3 (R4): a custom not-found page, rendered per request so its
// inline scripts carry the middleware CSP nonce. Next's built-in
// not-found page is prerendered without a nonce, and the strict
// script-src would block its bootstrap scripts.
export const dynamic = "force-dynamic";

// Whoever lands here wanted something: most often a shopkeeper with an old
// bill link. So the page asks what, and does that, in both languages.
export default function NotFound() {
  return (
    <div className="flex min-h-screen flex-col bg-surface font-body text-ink">
      <SiteHeader links={[["/", "Home"], ["/help", "Help"]]} label="Site" />
      <main aria-label="Page not found" className="mx-auto w-full max-w-[40rem] flex-1 px-5 pb-20 pt-10 sm:pt-16">
        <h1 className="text-[2rem] font-extrabold leading-tight tracking-[-0.02em]">Page not found <span lang="bn" className="block text-[1.35rem] font-bold text-muted">পাতাটি পাওয়া যায়নি</span></h1>
        <p className="mt-3 leading-relaxed text-muted">The page may have moved, or the link may have expired.</p>
        <h2 className="mt-8 text-[1.1rem] font-bold">What were you looking for? <span lang="bn" className="font-semibold text-muted max-sm:block">কী খুঁজছিলেন?</span></h2>
        <div className="mt-3 divide-y divide-hairline border-y border-hairline">
          <Choice title="My shop’s bills" bn="আমার দোকানের বিল">
            <p className="text-sm leading-relaxed text-muted">A bill link works once and lasts 24 hours. If yours is older, ask your distributor for a new one. <span lang="bn">লিংক একবারই খোলে, 24 ঘণ্টা চলে। পুরনো হলে পরিবেশকের কাছে নতুন লিংক চান।</span></p>
            <PasteLinkForm t={{ ...RETAILER_STRINGS.en, pasteHeading: "Your bill link · বিলের লিংক", pasteLabel: "Paste the link here · লিংকটি এখানে বসান", pastePlaceholder: "https://…", pasteButton: "Open my bills · বিল খুলুন", pasteEmptyHint: "Paste the link first. আগে লিংকটি বসান।", pasteInvalidHint: "That is not a bill link. Paste the whole link your distributor sent. পুরো লিংকটি বসান।" }} />
          </Choice>
          <Choice title="Check a receipt" bn="রসিদ যাচাই">
            <form action="/receipts/verify" className="flex flex-col gap-2 sm:flex-row sm:items-end">
              <label className="min-w-0 flex-1 text-sm font-medium">Receipt code · রসিদের কোড<input name="code" required placeholder="DM-K7M2QX9P4R8T3W6Z" autoComplete="off" autoCapitalize="characters" spellCheck={false} className={`${inputCls} mt-1.5 min-h-12`} /></label>
              <button type="submit" className={`${goldBtn} min-h-12 shrink-0`}>Check · যাচাই করুন</button>
            </form>
          </Choice>
          <a href="/dashboard" className="flex min-h-[4.25rem] items-center justify-between gap-4 py-3 text-[1.05rem] font-semibold hover:text-accent"><span>My DueMate workspace<span className="block text-sm font-normal text-muted">Signs you in first if you are signed out</span></span><span aria-hidden="true" className="text-accent">→</span></a>
        </div>
      </main>
    </div>
  );
}

function Choice({ title, bn, children }: { title: string; bn: string; children: ReactNode }) {
  return (
    <details name="wanted" className="group">
      <summary className="flex min-h-[4.25rem] cursor-pointer list-none items-center justify-between gap-4 py-3 text-[1.05rem] font-semibold hover:text-accent [&::-webkit-details-marker]:hidden"><span>{title}<span lang="bn" className="block text-sm font-normal text-muted">{bn}</span></span><span aria-hidden="true" className="text-2xl font-normal leading-none text-accent transition-transform group-open:rotate-45">+</span></summary>
      <div className="pb-6">{children}</div>
    </details>
  );
}
