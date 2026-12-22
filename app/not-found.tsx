import Wordmark from "@/app/Wordmark";
// v0.21.3 (R4): a custom not-found page, rendered per request so its
// inline scripts carry the middleware CSP nonce. Next's built-in
// not-found page is prerendered without a nonce, and the strict
// script-src would block its bootstrap scripts.
export const dynamic = "force-dynamic";

export default function NotFound() {
  return (
    <div className="flex min-h-screen flex-col bg-surface font-body text-ink">
      <header className="px-5 py-6 sm:px-10"><Wordmark size="md" /></header>
      <main aria-label="Page not found" className="mx-auto flex w-full max-w-[34rem] flex-1 flex-col justify-center px-5 pb-28">
        <p className="text-sm font-semibold text-accent">404</p>
        <h1 className="mt-2 text-[2rem] font-extrabold tracking-[-0.02em]">Page not found</h1>
        <p className="mt-3 leading-relaxed text-muted">The page may have moved, or the link may have expired.</p>
        <div className="mt-6 flex flex-wrap gap-3">
          <a href="/" className="inline-flex min-h-11 items-center rounded-lg bg-accent px-5 text-sm font-semibold text-white transition-colors hover:bg-accent-panel">Go to DueMate home</a>
          <a href="/login" className="inline-flex min-h-11 items-center rounded-lg border border-hairline px-5 text-sm font-semibold transition-colors hover:border-accent">Sign in</a>
        </div>
        <p className="mt-8 border-t border-hairline pt-5 text-sm leading-relaxed text-muted">
          Came from a bill link? It works once and lasts 24 hours. Open the newest link your distributor sent, or ask them for a fresh one.
        </p>
      </main>
    </div>
  );
}
