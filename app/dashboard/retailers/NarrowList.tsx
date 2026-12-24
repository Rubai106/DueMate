"use client";
import { useEffect, useState } from "react";

/** Narrows the shops already on the page while someone types in the search
 *  box. Enter still sends the form, which searches every shop and bill.
 *  Rows carry data-find (words) and data-shop (id): a shop is drawn twice,
 *  once for phones, and counted once. */
export default function NarrowList({ list, input }: { list: string; input: string }) {
  const [left, setLeft] = useState<number | null>(null);
  useEffect(() => {
    const box = document.getElementById(input) as HTMLInputElement | null;
    if (!box) return;
    const narrow = () => {
      const q = box.value.normalize("NFC").trim().toLowerCase(), all = !q || box.value === box.defaultValue, seen = new Set<string>();
      for (const r of document.querySelectorAll<HTMLElement>(`#${list} [data-find]`)) {
        const yes = all || (r.dataset.find ?? "").includes(q);
        r.hidden = !yes;
        if (yes) seen.add(r.dataset.shop ?? "");
      }
      setLeft(all ? null : seen.size);
    };
    box.addEventListener("input", narrow);
    return () => box.removeEventListener("input", narrow);
  }, [list, input]);
  return <span role="status" className="text-sm text-vault-muted">{left === null ? "" : `${left === 0 ? "None" : left} on this page · press Enter to search every shop and bill`}</span>;
}
