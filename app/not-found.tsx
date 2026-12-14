// v0.21.3 (R4): a custom not-found page, rendered per request so its
// inline scripts carry the middleware CSP nonce. Next's built-in
// not-found page is prerendered without a nonce, and the strict
// script-src would block its bootstrap scripts.
export const dynamic = "force-dynamic";

export default function NotFound() {
  return (
    <main className="mx-auto flex min-h-screen w-full max-w-md flex-col items-center justify-center px-5 py-12 text-center">
      <a href="/" className="text-[1.7rem] font-extrabold tracking-[-0.02em] text-ink">
        Due<span className="text-accent">Mate</span>
      </a>
      <h1 className="mt-8 font-vault text-2xl font-semibold">Page not found</h1>
      <p className="mt-3 text-sm leading-relaxed text-vault-muted">
        This link does not lead anywhere in DueMate. It may have expired —
        retailer links work once and last 24 hours.
      </p>
      <a
        href="/"
        className="mt-6 inline-block rounded-full bg-accent px-5 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-accent-panel"
      >
        Go to DueMate home
      </a>
      <p className="mt-6 text-center text-sm text-muted">
        Retailers never sign in — they use a private one-time link.
      </p>
    </main>
  );
}
