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
//   Disclosure  secondary explanation, collapsed (v0.27.0)
//   SectionLabel a small heading inside a card (v0.27.0)
//   Page / WithRail  the page frame and its optional side rail (v0.28.0)
//   SettingRow   one setting: its name, its value now, and "Edit"
//   Section      a heading and a list at full width, without a box
// Server-safe: no hooks, no client state.
//
// v0.27.0 — UI/UX refresh: white cards with one soft shadow, tiles with an
// optional icon badge, chips with a leading mark (so status never depends
// on colour alone), and table/row classes shared by every list.
import type { ReactNode } from "react";
import { Icon } from "./icons";
import { PartFrame, PartIcon } from "./Part";

export type Tone = "ok" | "warn" | "stop" | "info" | "muted";

const CHIP: Record<Tone, string> = {
  ok: "bg-[#e3f1e6] text-[#1d5b2c] ring-[#bcdcc4]",
  warn: "bg-[#fbf1d3] text-[#6b4a00] ring-[#ecd894]",
  stop: "bg-[#fbe5e2] text-[#8e2318] ring-[#f0c1ba]",
  info: "bg-[#e8eef6] text-[#24466b] ring-[#c9d6e6]",
  muted: "bg-[#eef1ef] text-[#585d55] ring-[#ddd8cb]",
};

// The leading mark differs by tone (dot, ring, bar…) as well as by colour.
const MARK: Record<Tone, string> = {
  ok: "h-1.5 w-1.5 rounded-full bg-current",
  warn: "h-1.5 w-1.5 rotate-45 bg-current",
  stop: "h-[3px] w-2 rounded-sm bg-current",
  info: "h-1.5 w-1.5 rounded-full ring-[1.5px] ring-current",
  muted: "h-1.5 w-1.5 rounded-full bg-current opacity-60",
};

export function Chip({ tone = "muted", children, title }: { tone?: Tone; children: ReactNode; title?: string }) {
  return (
    <span title={title} className={`inline-flex max-w-full items-center gap-1.5 whitespace-nowrap rounded-md px-2 py-0.5 text-xs font-semibold leading-5 ring-1 ring-inset ${CHIP[tone]}`}>
      <span aria-hidden="true" className={`shrink-0 ${MARK[tone]}`} />
      <span className="truncate">{children}</span>
    </span>
  );
}

/** The page frame: one width rule for the whole dashboard (v0.28.0). Pages
 *  used to pick 760, 920, 1000, 1100 or 1200px and float in the middle of a
 *  wide screen. Now the frame starts on the header's left edge and stays a comfortable 1240px wide, so rows
 *  can be read across on a large monitor. The header bar uses the same frame. */
export const frameCls = "mx-auto w-full max-w-[1240px]";
export function Page({ children, className = "" }: { children: ReactNode; className?: string }) {
  return <PartFrame className={`${frameCls} px-4 pb-16 pt-6 sm:px-5 min-[901px]:px-8 min-[901px]:pt-9 ${className}`}>{children}</PartFrame>;
}

/** Main column plus a side rail that drops below it on narrower screens. */
export function WithRail({ children, rail, className = "" }: { children: ReactNode; rail: ReactNode; className?: string }) {
  return (
    <div className={`grid grid-cols-[minmax(0,1fr)] items-start gap-5 xl:grid-cols-[minmax(0,1fr)_360px] xl:[&:has(>aside:empty)]:grid-cols-[minmax(0,1fr)] ${className}`}>
      <div className="grid min-w-0 gap-5">{children}</div>
      <aside className="grid min-w-0 gap-5 empty:hidden md:grid-cols-2 xl:grid-cols-1">{rail}</aside>
    </div>
  );
}

/** One setting: its name, what it is now, and one word to change it. The
 *  form (or the explanation) opens under the row, so the page is a short list
 *  of answers. The id sits inside, so a link to #id opens the row by itself. */
export function SettingRow({ id, title, value, chip, action = "Edit", children }: { id: string; title: ReactNode; value?: ReactNode; chip?: ReactNode; action?: string; children: ReactNode }) {
  return (
    <details className="group border-b border-hairline last:border-b-0">
      <summary className="grid min-h-[4.25rem] cursor-pointer list-none grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-1 py-3.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-vault-gold md:grid-cols-[14rem_minmax(0,1fr)_auto] [&::-webkit-details-marker]:hidden">
        <span className="text-[0.98rem] font-semibold">{title}</span>
        <span className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 text-[0.98rem] max-md:row-start-2">{chip}{value && <span className="min-w-0 [overflow-wrap:anywhere]">{value}</span>}</span>
        <span className="inline-flex min-h-11 items-center gap-1 text-[0.92rem] font-semibold text-vault-gold max-md:row-span-2"><span className="group-open:hidden">{action}</span><span className="hidden group-open:inline">Close</span><span aria-hidden="true" className="transition-transform group-open:rotate-90">›</span></span>
      </summary>
      <div id={id} className="max-w-2xl scroll-mt-24 pb-6 md:ml-[15rem]">{children}</div>
    </details>
  );
}

/** A part of a page: a heading with a coloured dot, then the list at full
 *  width. No box: the lines of the list are enough. */
const DOT: Record<Tone, string> = { ok: "bg-vault-gold", warn: "bg-[#f0b429]", stop: "bg-[#e07a6b]", info: "bg-[#6b93d6]", muted: "bg-[var(--hue)]" };
export function Section({ id, title, count, tone = "muted", actions, children, className = "" }: { id: string; title: ReactNode; count?: number; tone?: Tone; actions?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section id={id} aria-labelledby={`${id}-h`} className={`min-w-0 scroll-mt-4 ${className}`}>
      <header className="flex min-h-11 flex-wrap items-center justify-between gap-x-4 gap-y-1 border-b border-hairline pb-1.5">
        <h2 id={`${id}-h`} className="flex items-center gap-2.5 text-[1.1rem] font-bold"><span aria-hidden="true" className={`h-2.5 w-2.5 shrink-0 rounded-full ${DOT[tone]}`} />{title}{count !== undefined && <span className="text-[0.95rem] font-normal tabular-nums text-vault-muted">{count}</span>}</h2>
        {actions}
      </header>
      {children}
    </section>
  );
}

/** Figures in one row that always fills the width, however many there are. */
export const tilesCls = "grid grid-cols-2 gap-3 [&>:last-child:nth-child(odd)]:col-span-2 lg:[&>:last-child:nth-child(odd)]:col-auto lg:grid-flow-col lg:auto-cols-fr lg:grid-cols-none";

export function PageHeader({ title, sub, actions }: { title: ReactNode; sub?: ReactNode; actions?: ReactNode }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-3">
      <div className="flex min-w-0 items-center gap-3.5"><PartIcon /><div className="min-w-0">
        <h1 className="text-[1.65rem] font-bold leading-tight tracking-[-0.03em] sm:text-[2rem]">{title}</h1>
        {sub && <p className="mt-1 text-[0.95rem] text-vault-muted">{sub}</p>}
      </div></div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  );
}

const FIGURE: Record<Tone, [box: string, value: string]> = {
  ok: ["border-[#cfe8da] bg-[#eef8f2]", "text-[#0a6646]"], warn: ["border-[#f0dfae] bg-[#fff8e4]", "text-[#8a5200]"],
  stop: ["border-[#f3cfc9] bg-[#fdf3f1]", "text-[#a1261b]"], info: ["border-[#cfdcef] bg-[#f1f6fd]", "text-[#24466b]"], muted: ["border-hairline bg-surface", "text-vault-ink"],
};

/** One figure: the number first, then what it is. Each colour means one thing
 *  everywhere: green received, yellow late or waiting for you, blue an agreed
 *  date, red a problem. The words say the same. */
export function StatTile({ label, value, hint, href, tone, strong }: { label: string; value: ReactNode; hint?: ReactNode; href?: string; tone?: Tone; /** The page's one leading figure, on deep green. */ strong?: boolean }) {
  const [box, ink] = FIGURE[tone ?? "muted"];
  const body = (
    <>
      <span className={`order-2 mt-1 block text-[0.95rem] font-semibold ${strong ? "text-white" : "text-vault-ink"}`}>{label}</span>
      <span className={`order-1 block font-mono text-[clamp(1.35rem,6vw,1.9rem)] font-bold leading-tight tracking-[-0.03em] tabular-nums ${strong ? "text-accent-sun" : ink}`}>{value}</span>
      {hint && <span className={`order-3 mt-0.5 block text-[0.82rem] ${strong ? "text-white/80" : "text-vault-muted"}`}>{hint}</span>}
    </>
  );
  const cls = `flex h-full flex-col rounded-2xl border px-4 py-4 sm:px-5 ${strong ? "border-accent-deep bg-accent-deep text-white" : box}`;
  return href
    ? <a href={href} className={`${cls} transition-colors hover:border-vault-gold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-vault-gold focus-visible:ring-offset-2`}>{body}</a>
    : <div className={cls}>{body}</div>;
}

export function Card({ title, chip, actions, children, id, className = "", footer }: {
  title?: ReactNode; chip?: ReactNode; actions?: ReactNode; children: ReactNode; id?: string; className?: string; footer?: ReactNode;
}) {
  return (
    <section id={id} aria-labelledby={id && title ? `${id}-h` : undefined} aria-label={!id && typeof title === "string" ? title : undefined} className={`scroll-mt-4 rounded-2xl border border-hairline bg-surface ${className}`}>
      {(title || chip || actions) && (
        <header className="flex flex-wrap items-center justify-between gap-2 border-b border-hairline px-4 py-3.5">
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            {title && <h2 id={id ? `${id}-h` : undefined} className="text-[1.05rem] font-bold tracking-[-0.01em] text-vault-ink">{title}</h2>}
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

const BTN = "inline-flex min-h-11 items-center justify-center rounded-lg px-4 text-[0.92rem] font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-vault-gold";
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

/** A shop's first letter, so a long list can be scanned by eye. The tint
 *  comes from the name, so a shop keeps it on every page. It is never green,
 *  yellow or red: those mean something, and a letter must not look like a
 *  rating. Drawn with CSS, so screen readers and copied text skip it. */
const TINT = ["bg-[#e2e4fb] text-[#3d4596]", "bg-[#d9eff2] text-[#0d5966]", "bg-[#ebe5fa] text-[#553b93]", "bg-[#f6e4ef] text-[#86305f]", "bg-[#dcebfa] text-[#1f5680]"];
export function Avatar({ name, size = "md" }: { name: string; size?: "sm" | "md" | "lg" }) {
  const first = name.trim().match(/^[^\p{L}\p{N}]*([\p{L}\p{N}]\p{M}*)/u)?.[1]?.toUpperCase() ?? "•";
  const tint = TINT[[...name].reduce((n, c) => (n * 31 + c.codePointAt(0)!) >>> 0, 7) % TINT.length];
  return <span aria-hidden="true" data-initial={first} className={`inline-grid shrink-0 place-items-center rounded-full font-bold before:content-[attr(data-initial)] ${tint} ${size === "lg" ? "h-12 w-12 text-xl" : size === "sm" ? "h-8 w-8 text-xs" : "h-10 w-10 text-sm"}`} />;
}

export function Empty({ children }: { children: ReactNode }) {
  return <p className="py-2 text-sm text-vault-muted">{children}</p>;
}

/** Secondary explanation, collapsed by default (or open with `open`). The
 *  text stays on the page — one tap away, never removed. */
export function Disclosure({ summary, children, open, className = "" }: { summary: ReactNode; children: ReactNode; open?: boolean; className?: string }) {
  return (
    <details open={open} className={`group text-sm ${className}`}>
      <summary className="inline-flex min-h-9 cursor-pointer list-none items-center gap-1.5 font-semibold text-vault-gold hover:text-vault-goldsoft [&::-webkit-details-marker]:hidden">
        <Icon name="info" className="h-4 w-4" />{summary}
        <span aria-hidden="true" className="text-xs transition-transform group-open:rotate-90">›</span>
      </summary>
      <div className="mt-1.5 space-y-1.5 leading-relaxed text-vault-muted">{children}</div>
    </details>
  );
}

/** A small heading inside a card or section — sentence case, no wide tracking
 *  (Bangla-safe: no letter-spacing). */
export function SectionLabel({ children, count, as: Tag = "h3" }: { children: ReactNode; count?: number; as?: "h2" | "h3" | "p" }) {
  return (
    <Tag className="flex items-center gap-2 text-[0.8rem] font-semibold text-vault-ink">
      {children}
      {count !== undefined && <span className="rounded-full bg-[#eef1ef] px-1.5 text-[11px] font-semibold tabular-nums text-vault-muted">{count}</span>}
    </Tag>
  );
}

/** Shared table classes: header row, cells, money cells (right-aligned,
 *  tabular figures so amounts line up). */
export const tableCls = "w-full border-collapse text-sm";
export const thCls = "border-b border-hairline px-3 py-2.5 text-left text-xs font-semibold text-vault-muted";
export const tdCls = "border-b border-hairline px-3 py-3 align-top";
export const moneyCls = "text-right font-mono tabular-nums";

export { Icon };
