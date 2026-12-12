// v0.21.3 (R4): a custom not-found page, rendered per request so its
// inline scripts carry the middleware CSP nonce. Next's built-in
// not-found page is prerendered without a nonce, and the strict
// script-src would block its bootstrap scripts.
export const dynamic = "force-dynamic";

export default function NotFound() {
  return (
    <main className="mx-auto max-w-md px-5 py-20 text-center">
      <h1 className="font-vault text-2xl font-semibold">Page not found</h1>
      <p className="mt-3 text-sm leading-relaxed text-vault-muted">
        This link does not lead anywhere in DueMate. It may have expired —
        retailer links work once and last 24 hours.
      </p>
      <a
        href="/"
        className="mt-6 inline-block rounded-full bg-vault-gold px-5 py-2.5 text-sm font-semibold text-[#241a02]"
      >
        Go to DueMate home
      </a>
    </main>
  );
}
