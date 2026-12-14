// Shared shell for /privacy and /terms (v0.21.2, final audit B1). Plain,
// readable text pages in the site's colours — no decoration.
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
  return (
    <div className="min-h-screen bg-paper font-body text-ink">
      <header className="border-b border-hairline">
        <div className="mx-auto flex h-[60px] max-w-[760px] items-center justify-between px-6">
          <a href="/" className="text-[1.05rem] font-extrabold text-ink">
            Due<span className="text-vault-gold">Mate</span>
          </a>
          <nav aria-label="Legal" className="flex gap-5 text-sm">
            <a href="/privacy" className="text-muted hover:text-vault-ink">Privacy</a>
            <a href="/terms" className="text-muted hover:text-vault-ink">Terms</a>
          </nav>
        </div>
      </header>
      <main className="mx-auto max-w-[760px] px-6 pb-20 pt-10 leading-[1.7] [&_h2]:mt-9 [&_h2]:text-[1.15rem] [&_h2]:font-bold [&_h2]:text-ink [&_li]:mt-1.5 [&_p]:mt-3 [&_ul]:mt-3 [&_ul]:list-disc [&_ul]:pl-5">
        <h1 className="text-[2rem] font-extrabold tracking-[-0.02em] text-ink">{title}</h1>
        <p className="!mt-2 text-sm text-muted">
          Version {version} · last updated {updated}. Pilot-stage document, written to match what the software
          does today; it has not yet been reviewed by a lawyer.
        </p>
        {children}
      </main>
    </div>
  );
}
