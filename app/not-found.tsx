// v0.21.3 (R4): a custom not-found page, rendered per request so its
// inline scripts carry the middleware CSP nonce. Next's built-in
// not-found page is prerendered without a nonce, and the strict
// script-src would block its bootstrap scripts.
export const dynamic = "force-dynamic";

export default function NotFound() {
  return (
    <main aria-label="Page not found" className="mx-auto flex min-h-screen w-full max-w-md flex-col items-center justify-center px-5 py-12 text-center">
      <a href="/" aria-label="DueMate home" className="text-[1.7rem] font-extrabold tracking-[-0.02em] text-ink">
        Due<span className="text-accent">Mate</span>
      </a>
      <h1 className="mt-8 font-vault text-2xl font-semibold">Page not found</h1>
      <p className="mt-3 text-sm leading-relaxed text-vault-muted">
        This link does not lead anywhere in DueMate. The page may have
        moved, or the link may have expired. Check the address, or go
        back to the home page and sign in again if you were working in
        a workspace.
      </p>
      <a
        href="/"
        className="mt-6 inline-block rounded-full bg-accent px-5 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-accent-panel"
      >
        Go to DueMate home
      </a>
      <p className="mt-6 text-center text-sm text-muted">
        If you arrived here from a bill link, that link works once and
        lasts 24 hours — open the newest link the distributor sent you,
        or ask them to send a fresh one from the shop profile.
      </p>
    </main>
  );
}
