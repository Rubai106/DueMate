"use client";

// One date field for the whole product. v0.28.0: a real calendar, with typing
// kept as an equal way in.
//   - The field shows a natural date (25 Dec 2026); the value handed to the
//     caller, and posted under `name`, is always canonical YYYY-MM-DD.
//   - Typing accepts 25/12/2026, 25 Dec 2026, 2026-12-25 and Bangla digits.
//     Text that is not a date is passed on as typed, so the caller's and the
//     server's validation still refuse it; the field says why in place.
//   - min / max grey out days and explain themselves. They only help the
//     person choose: the server's own date rules are unchanged.
// Not a native picker on purpose: those render mm/dd/yyyy in some locales.
import { useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent } from "react";
import { createPortal } from "react-dom";
import { dhakaTodayISO, formatDateLongBD, previewDate } from "@/lib/dates";
import { addDaysISO, addMonthsISO, dateProblem, displayDate, inRange, isISODate, monthWeeks, parseDateInput, type DateLang } from "@/lib/date-input";
import { Icon } from "./dashboard/icons";

const T = {
  en: { open: "Open calendar", dialog: "Choose a date", prev: "Previous month", next: "Next month", today: "Today", close: "Close", hint: "dd/mm/yyyy" },
  bn: { open: "ক্যালেন্ডার খুলুন", dialog: "তারিখ বাছুন", prev: "আগের মাস", next: "পরের মাস", today: "আজ", close: "বন্ধ করুন", hint: "দিন/মাস/বছর" },
};
const locale = (lang: DateLang) => (lang === "bn" ? "bn-BD" : "en-GB");
const spoken = (iso: string, lang: DateLang, o: Intl.DateTimeFormatOptions) => new Date(iso + "T00:00:00Z").toLocaleDateString(locale(lang), { ...o, timeZone: "UTC" });

export default function DateInput({
  value, onChange, name, id, ariaLabel, className, required, min, max, lang = "en", quiet = false, describedBy,
}: {
  value: string;
  onChange: (v: string) => void;
  name?: string;
  id?: string;
  ariaLabel: string;
  className: string;
  required?: boolean;
  /** Earliest / latest day that can be chosen, YYYY-MM-DD. */
  min?: string;
  max?: string;
  lang?: DateLang;
  /** Hide the "Saturday, 12 December 2026" line (dense tables). Errors still show. */
  quiet?: boolean;
  describedBy?: string;
}) {
  const t = T[lang], uid = useId();
  const [draft, setDraft] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const input = useRef<HTMLInputElement>(null), button = useRef<HTMLButtonElement>(null), emitted = useRef(value);
  const preview = isISODate(value) ? (lang === "bn" ? formatDateLongBD(value, "bn") : previewDate(value)) : null;
  const problem = dateProblem(value, { min, max, lang });
  // Half-typed text is not an error yet; it is judged when the field is left.
  const shown = draft !== null && preview === null ? null : problem;

  // The caller changed the value itself (cleared after a save): drop the draft.
  useEffect(() => { if (value !== emitted.current) { emitted.current = value; setDraft(null); } }, [value]);
  // Native form validation blocks the submit with the same words.
  useEffect(() => { input.current?.setCustomValidity(problem ?? ""); }, [problem]);

  const emit = (v: string) => { emitted.current = v; onChange(v); };
  const close = (refocus: boolean) => { setOpen(false); if (refocus) button.current?.focus(); };

  return (
    <div className="font-normal">
      <div className="relative">
        <input
          ref={input}
          id={id}
          className={className + " pr-12"}
          type="text"
          autoComplete="off"
          placeholder={t.hint}
          value={draft ?? displayDate(value, lang)}
          onChange={(e) => { setDraft(e.target.value); emit(parseDateInput(e.target.value) ?? e.target.value); }}
          onBlur={() => setDraft(null)}
          onKeyDown={(e) => { if (e.key === "ArrowDown" && e.altKey) { e.preventDefault(); setOpen(true); } }}
          aria-label={ariaLabel}
          aria-invalid={shown ? true : undefined}
          aria-describedby={[shown || (preview && !quiet) ? `${uid}-m` : "", describedBy ?? ""].join(" ").trim() || undefined}
          required={required}
        />
        <button
          ref={button}
          type="button"
          onClick={() => setOpen((o) => !o)}
          aria-label={t.open}
          aria-haspopup="dialog"
          aria-expanded={open}
          className="absolute bottom-0 right-0 grid h-11 w-11 place-items-center rounded-r-lg text-vault-muted hover:text-vault-gold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-vault-gold"
        >
          <Icon name="calendar" className="h-[18px] w-[18px]" />
        </button>
      </div>
      {name && <input type="hidden" name={name} value={value} />}
      {shown ? <p id={`${uid}-m`} role="alert" className="mt-1 text-xs text-[#b3261e]">{shown}</p>
        : preview && !quiet ? <p id={`${uid}-m`} className="mt-1 text-xs text-vault-muted">{preview}</p> : null}
      {open && (
        <Calendar anchor={input} trigger={button} value={isISODate(value) ? value : null} min={min} max={max} lang={lang} label={`${t.dialog} — ${ariaLabel}`}
          onPick={(iso) => { setDraft(null); emit(iso); close(true); }} onClose={close} />
      )}
    </div>
  );
}

function Calendar({ anchor, trigger, value, min, max, lang, label, onPick, onClose }: {
  anchor: React.RefObject<HTMLInputElement | null>; trigger: React.RefObject<HTMLButtonElement | null>; value: string | null; min?: string; max?: string; lang: DateLang; label: string;
  onPick: (iso: string) => void; onClose: (refocus: boolean) => void;
}) {
  const t = T[lang];
  const [today] = useState(() => dhakaTodayISO());
  const clamp = (iso: string) => (min && iso < min ? min : max && iso > max ? max : iso);
  const [cursor, setCursor] = useState(() => clamp(value ?? today));
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null);
  const box = useRef<HTMLDivElement>(null), moveFocus = useRef(true);

  // Fixed to the viewport and portalled, so a scrolling table or card can
  // never clip it; it flips above the field when there is no room below.
  useLayoutEffect(() => {
    const place = () => {
      const a = anchor.current?.getBoundingClientRect(), b = box.current;
      if (!a || !b) return;
      const w = b.offsetWidth, h = b.offsetHeight, vw = document.documentElement.clientWidth, vh = window.innerHeight;
      const below = a.bottom + 6 + h <= vh || a.top - 6 - h < 0;
      setPos({ left: Math.max(8, Math.min(a.left, vw - w - 8)), top: Math.max(8, below ? Math.min(a.bottom + 6, vh - h - 8) : a.top - 6 - h) });
    };
    place();
    window.addEventListener("resize", place);
    window.addEventListener("scroll", place, true);
    return () => { window.removeEventListener("resize", place); window.removeEventListener("scroll", place, true); };
  }, [anchor]);

  useEffect(() => {
    const away = (e: PointerEvent) => {
      const n = e.target as Node;
      if (!box.current?.contains(n) && !trigger.current?.contains(n)) onClose(false);
    };
    document.addEventListener("pointerdown", away);
    return () => document.removeEventListener("pointerdown", away);
  }, [onClose, trigger]);

  const placed = pos !== null;
  useEffect(() => {
    if (!placed || !moveFocus.current) return;
    moveFocus.current = false;
    box.current?.querySelector<HTMLButtonElement>(`[data-day="${cursor}"]`)?.focus({ preventScroll: true });
  }, [cursor, placed]);

  const go = (iso: string, focus = true) => { moveFocus.current = focus; setCursor(clamp(iso)); };
  const gridKey = (e: KeyboardEvent) => {
    const dow = new Date(cursor + "T00:00:00Z").getUTCDay();
    const to: Record<string, () => string> = {
      ArrowLeft: () => addDaysISO(cursor, -1), ArrowRight: () => addDaysISO(cursor, 1), ArrowUp: () => addDaysISO(cursor, -7), ArrowDown: () => addDaysISO(cursor, 7),
      Home: () => addDaysISO(cursor, -dow), End: () => addDaysISO(cursor, 6 - dow),
      PageUp: () => addMonthsISO(cursor, e.shiftKey ? -12 : -1), PageDown: () => addMonthsISO(cursor, e.shiftKey ? 12 : 1),
    };
    if (to[e.key]) { e.preventDefault(); go(to[e.key]()); }
  };
  const dialogKey = (e: KeyboardEvent) => {
    // The portal still bubbles through React: keep keys away from the form.
    e.stopPropagation();
    if (e.key === "Escape") { e.preventDefault(); onClose(true); return; }
    if (e.key !== "Tab") return;
    const f = [...(box.current?.querySelectorAll<HTMLButtonElement>("button:not(:disabled):not([tabindex='-1'])") ?? [])];
    const first = f[0], last = f[f.length - 1];
    if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last?.focus(); }
    else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first?.focus(); }
  };

  const month = cursor.slice(0, 7), weeks = monthWeeks(cursor);
  const prevEnd = addDaysISO(month + "-01", -1), nextStart = addMonthsISO(month + "-01", 1);
  const nav = "grid h-10 w-10 place-items-center rounded-lg text-lg text-vault-ink hover:bg-accent-soft disabled:cursor-not-allowed disabled:text-vault-muted/40 disabled:hover:bg-transparent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-vault-gold";
  return createPortal(
    <div ref={box} role="dialog" aria-modal="true" aria-label={label} lang={lang} onKeyDown={dialogKey} onClick={(e) => e.stopPropagation()}
      style={{ left: pos?.left ?? 0, top: pos?.top ?? 0, visibility: placed ? "visible" : "hidden" }}
      className="fixed z-50 w-[19.5rem] max-w-[calc(100vw-16px)] rounded-xl border border-hairline bg-surface p-3 font-vaultbody text-vault-ink shadow-pop">
      <div className="flex items-center justify-between">
        <button type="button" className={nav} aria-label={t.prev} disabled={Boolean(min && prevEnd < min)} onClick={() => go(addMonthsISO(cursor, -1), false)}><span aria-hidden="true">‹</span></button>
        <p aria-live="polite" className="text-sm font-semibold">{spoken(cursor, lang, { month: "long", year: "numeric" })}</p>
        <button type="button" className={nav} aria-label={t.next} disabled={Boolean(max && nextStart > max)} onClick={() => go(addMonthsISO(cursor, 1), false)}><span aria-hidden="true">›</span></button>
      </div>
      <table role="grid" aria-label={spoken(cursor, lang, { month: "long", year: "numeric" })} className="mt-1 w-full table-fixed" onKeyDown={gridKey}>
        <thead><tr>{weeks[0].map((d) => <th key={d} scope="col" abbr={spoken(d, lang, { weekday: "long" })} className="h-8 text-center align-middle text-xs font-medium text-vault-muted">{spoken(d, lang, { weekday: lang === "bn" ? "narrow" : "short" }).slice(0, lang === "bn" ? undefined : 2)}</th>)}</tr></thead>
        <tbody>
          {weeks.map((w) => (
            <tr key={w[0]}>
              {w.map((d) => {
                const selected = d === value, isToday = d === today, off = !inRange(d, min, max);
                return (
                  <td key={d} role="gridcell" aria-selected={selected} className="p-0 text-center">
                    <button type="button" data-day={d} disabled={off} tabIndex={d === cursor ? 0 : -1} onClick={() => onPick(d)}
                      aria-label={`${formatDateLongBD(d, lang)}${isToday ? ` (${t.today})` : ""}`} aria-current={isToday ? "date" : undefined}
                      className={`h-10 w-10 rounded-lg text-sm tabular-nums transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-vault-gold focus-visible:ring-offset-1 disabled:cursor-not-allowed disabled:text-vault-muted/40 disabled:line-through ${
                        selected ? "bg-vault-gold font-semibold text-white" : `${off ? "" : "hover:bg-accent-soft"} ${d.slice(0, 7) === month ? "" : "text-vault-muted"} ${isToday ? "font-bold text-vault-gold ring-1 ring-inset ring-vault-gold" : ""}`}`}>
                      {Number(d.slice(8)).toLocaleString(locale(lang), { useGrouping: false })}
                    </button>
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
      <div className="mt-2 flex items-center justify-between border-t border-hairline pt-2 text-sm font-semibold">
        <button type="button" className="min-h-10 rounded-lg px-3 text-vault-gold hover:bg-accent-soft disabled:cursor-not-allowed disabled:text-vault-muted/50 disabled:hover:bg-transparent" disabled={!inRange(today, min, max)} onClick={() => onPick(today)}>{t.today}</button>
        <button type="button" className="min-h-10 rounded-lg px-3 text-vault-muted hover:bg-paper hover:text-vault-ink" onClick={() => onClose(true)}>{t.close}</button>
      </div>
    </div>,
    document.body
  );
}
