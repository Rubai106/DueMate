"use client";
import { useCallback, useEffect, useRef, useState, type RefObject } from "react";

/** Marks every place the searched words appear inside `box`, with the browser's
 *  own highlighter: the page's text is not touched. Old browsers show no marks,
 *  but still count and jump. Returns how many there are and a way to the next. */
export function useFindMarks(box: RefObject<HTMLElement | null>, text: string): { count: number; at: number; go: (by: 1 | -1) => void } {
  const found = useRef<Range[]>([]), [count, setCount] = useState(0), [at, setAt] = useState(-1);
  useEffect(() => {
    const H = (globalThis as unknown as { Highlight?: new (...r: Range[]) => unknown }).Highlight, all = (globalThis.CSS as unknown as { highlights?: Map<string, unknown> })?.highlights;
    const whole = text.trim().toLowerCase(), list: Range[] = [];
    // The words together when the page has them so, else each word on its own.
    const all_ = box.current?.textContent?.toLowerCase() ?? "", parts = [...new Set(whole.split(/\s+/))];
    for (const q of all_.includes(whole) ? [whole] : parts.every((x) => all_.includes(x)) ? parts : []) if (q.length > 1 && box.current) {
      const walk = document.createTreeWalker(box.current, NodeFilter.SHOW_TEXT);
      for (let n = walk.nextNode(); n; n = walk.nextNode()) {
        const raw = n.nodeValue ?? "", s = raw.toLowerCase();
        for (let k = s.indexOf(q); k >= 0 && k + q.length <= raw.length; k = s.indexOf(q, k + q.length)) { const r = document.createRange(); r.setStart(n, k); r.setEnd(n, k + q.length); list.push(r); }
      }
    }
    list.sort((a, b) => a.compareBoundaryPoints(Range.START_TO_START, b)); // in page order
    found.current = list; setCount(list.length);
    if (H && all) all.set("find", new H(...list));
    return () => { all?.delete("find"); };
  });
  useEffect(() => setAt(-1), [text]);
  const go = useCallback((by: 1 | -1) => {
    const n = found.current.length; if (!n) return;
    const next = at < 0 ? (by > 0 ? 0 : n - 1) : (at + by + n) % n; setAt(next);
    const y = found.current[next].getBoundingClientRect().top + scrollY - innerHeight / 3;
    scrollTo({ top: y });
  }, [at]);
  return { count, at, go };
}
export const FIND_CSS = "::highlight(find){background-color:#fbe3a0;color:#14201a}";
