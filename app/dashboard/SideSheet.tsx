"use client";
import { useEffect, useRef, type ReactNode } from "react";

/** A form that opens over the page when it is needed: from the right on a
 *  wide screen, from the bottom on a phone. The list behind keeps the whole
 *  width. A native dialog, so Escape, focus and the backdrop are the
 *  browser's own. It opens when `openOn` is dispatched, or from its #id. */
export default function SideSheet({ id, title, openOn, children }: { id: string; title: string; openOn: string; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const open = () => { if (ref.current && !ref.current.open) ref.current.showModal(); };
    if (window.location.hash === `#${id}`) open();
    window.addEventListener(openOn, open);
    return () => window.removeEventListener(openOn, open);
  }, [id, openOn]);
  return (
    <dialog ref={ref} id={id} aria-labelledby={`${id}-h`} onClick={(e) => { if (e.target === ref.current) ref.current?.close(); }}
      className="sheet-side m-0 ml-auto h-dvh max-h-none w-full max-w-[440px] overflow-y-auto border-0 bg-surface p-0 text-vault-ink shadow-2xl backdrop:bg-[#0a2e22]/45 max-sm:mt-auto max-sm:h-auto max-sm:max-h-[88dvh] max-sm:max-w-none max-sm:rounded-t-2xl">
      <div className="sticky top-0 z-10 flex items-center justify-between gap-3 border-b border-hairline bg-surface px-5 py-3">
        <h2 id={`${id}-h`} className="text-[1.1rem] font-bold">{title}</h2>
        <button type="button" onClick={() => ref.current?.close()} className="-mr-2 inline-flex min-h-11 items-center rounded-lg px-3 text-sm font-semibold text-vault-muted hover:bg-[#f3f5f4] hover:text-vault-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-vault-gold">Close</button>
      </div>
      <div className="px-5 py-5">{children}</div>
    </dialog>
  );
}

/** A row's button that chooses a promise and opens the sheet for it. */
export function PickButton({ id, label, children }: { id: number; label: string; children: ReactNode }) {
  return (
    <button type="button" aria-label={label} onClick={() => window.dispatchEvent(new CustomEvent("duemate:pick-commitment", { detail: id }))}
      className="inline-flex min-h-11 items-center gap-1.5 whitespace-nowrap rounded-lg border border-hairline bg-surface px-3.5 text-sm font-semibold hover:border-vault-gold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-vault-gold">
      {children}
    </button>
  );
}

/** Opens a sheet by its event, with nothing chosen beforehand. */
export function OpenSheet({ event, className, children }: { event: string; className: string; children: ReactNode }) {
  return <button type="button" className={className} onClick={() => window.dispatchEvent(new Event(event))}>{children}</button>;
}
