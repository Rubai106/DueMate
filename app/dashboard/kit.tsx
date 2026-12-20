// v0.26.0 — the dashboard's small set of layout pieces.
//
// The pages used to be built from paragraphs: every figure came with a
// sentence, every section with an explanation. These pieces put the
// value first and keep the explanation one tap away (a `title`, a
// `hint` line, or a <details>). One look for every page:
//   PageHeader  title, one-line context, at most one primary action
//   StatTile    one number, a short label, an optional link
//   Card        a titled group with an optional status chip and actions
//   Chip        a status in a word or two (ok / warn / stop / info / muted)
//   Notice      one-line callout for something that blocks an action
//   ActionLink  a button-styled link that can be disabled with a reason
//   Facts       label → value pairs (compact definition list)
// Server-safe: no hooks, no client state.
import type { ReactNode } from "react";

export type Tone = "ok" | "warn" | "stop" | "info" | "muted";

const CHIP: Record<Tone, string> = {
  ok: "bg-[#e3f1e6] text-[#1d5b2c] ring-[#bcdcc4]",
  warn: "bg-[#fbf1d3] text-[#6b4a00] ring-[#ecd894]",
  stop: "bg-[#fbe5e2] text-[#8e2318] ring-[#f0c1ba]",
  info: "bg-[#e8eef6] text-[#24466b] ring-[#c9d6e6]",
  muted: "bg-[#efece4] text-[#585d55] ring-[#ddd8cb]",
};

export function Chip({ tone = "muted", children, title }: { tone?: Tone; children: ReactNode; title?: string }) {
  return (
    <span title={title} className={`inline-flex max-w-full items-center whitespace-nowrap rounded-full px-2 py-0.5 text-[11px] font-semibold leading-5 ring-1 ring-inset ${CHIP[tone]}`}>
      <span className="truncate">{children}</span>
    </span>
  );
}

export function PageHeader({ title, sub, actions }: { title: ReactNode; sub?: ReactNode; actions?: ReactNode }) {
  return (
    <div className="flex flex-wrap items-end justify-between gap-3">
      <div className="min-w-0">
        <h1 className="text-[1.6rem] font-semibold leading-tight tracking-tight">{title}</h1>
        {sub && <p className="mt-1 text-sm text-vault-muted">{sub}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  );
}

export function StatTile({ label, value, hint, href, tone }: { label: string; value: ReactNode; hint?: ReactNode; href?: string; tone?: Tone }) {
  const bar = tone === "stop" ? "before:bg-[#c2412f]" : tone === "warn" ? "before:bg-[#d4a017]" : tone === "ok" ? "before:bg-accent" : "before:bg-transparent";
  const body = (
    <>
      <span className="block text-xs font-medium text-vault-muted">{label}</span>
      <span className="mt-1 block font-mono text-[1.45rem] font-semibold leading-tight tabular-nums text-vault-ink">{value}</span>
      {hint && <span className="mt-1 block text-xs text-vault-muted">{hint}</span>}
    </>
  );
  const cls = `relative flex h-full min-h-[104px] flex-col rounded-xl border border-hairline bg-surface px-4 py-3 before:absolute before:inset-y-3 before:left-0 before:w-[3px] before:rounded-r ${bar}`;
  return href
    ? <a href={href} className={`${cls} transition-colors hover:border-vault-gold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-vault-gold`}>{body}</a>
    : <div className={cls}>{body}</div>;
}

export function Card({ title, chip, actions, children, id, className = "", footer }: {
  title?: ReactNode; chip?: ReactNode; actions?: ReactNode; children: ReactNode; id?: string; className?: string; footer?: ReactNode;
}) {
  return (
    <section id={id} aria-labelledby={id && title ? `${id}-h` : undefined} aria-label={!id && typeof title === "string" ? title : undefined} className={`scroll-mt-4 rounded-xl border border-hairline bg-surface ${className}`}>
      {(title || chip || actions) && (
        <header className="flex flex-wrap items-center justify-between gap-2 border-b border-hairline px-4 py-3">
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            {title && <h2 id={id ? `${id}-h` : undefined} className="text-[0.95rem] font-semibold">{title}</h2>}
            {chip}
          </div>
          {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
        </header>
      )}
      <div className="px-4 py-3">{children}</div>
      {footer && <footer className="border-t border-hairline px-4 py-2.5 text-xs text-vault-muted">{footer}</footer>}
    </section>
  );
}

export function Notice({ tone = "warn", children, action }: { tone?: Tone; children: ReactNode; action?: ReactNode }) {
  const box = tone === "stop" ? "border-[#f0c1ba] bg-[#fdf1ef] text-[#7c1f15]" : tone === "ok" ? "border-[#bcdcc4] bg-[#eef7f0] text-[#1d5b2c]"
    : tone === "info" ? "border-[#c9d6e6] bg-[#f1f5fa] text-[#24466b]" : "border-[#ecd894] bg-[#fdf6e2] text-[#5c4200]";
  return (
    <div role="note" className={`flex flex-wrap items-center justify-between gap-2 rounded-lg border px-3 py-2 text-sm ${box}`}>
      <span className="min-w-0">{children}</span>
      {action}
    </div>
  );
}

const BTN = "inline-flex min-h-11 items-center justify-center rounded-lg px-4 text-sm font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-vault-gold";
export const primaryBtn = `${BTN} bg-vault-gold text-white hover:bg-vault-goldsoft`;
export const secondaryBtn = `${BTN} border border-hairline bg-surface text-vault-ink hover:border-vault-gold`;

/** A link styled as a button. When `blocked` is set it renders a
 *  non-interactive span with the reason as its accessible description,
 *  so a disabled action always says why. */
export function ActionLink({ href, children, primary, blocked }: { href: string; children: ReactNode; primary?: boolean; blocked?: string | null }) {
  if (blocked) {
    return (
      <span role="link" aria-disabled="true" title={blocked} aria-label={`${typeof children === "string" ? children : "Action"} — not available: ${blocked}`}
        className={`${BTN} cursor-not-allowed border border-dashed border-hairline bg-transparent text-vault-muted`}>{children}</span>
    );
  }
  return <a href={href} className={primary ? primaryBtn : secondaryBtn}>{children}</a>;
}

export function Facts({ rows }: { rows: [ReactNode, ReactNode][] }) {
  return (
    <dl className="grid grid-cols-[minmax(0,auto)_minmax(0,1fr)] gap-x-4 gap-y-1.5 text-sm">
      {rows.map(([k, v], i) => (
        <div key={i} className="contents">
          <dt className="text-vault-muted">{k}</dt>
          <dd className="min-w-0 text-right [overflow-wrap:anywhere]">{v}</dd>
        </div>
      ))}
    </dl>
  );
}

export function Empty({ children }: { children: ReactNode }) {
  return <p className="py-2 text-sm text-vault-muted">{children}</p>;
}
