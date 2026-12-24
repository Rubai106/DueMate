"use client";
import { useEffect, useState } from "react";

/** The id of the section being read: the last one whose top has passed the
 *  upper part of the window. `key` changes when other sections are shown. */
export function useSectionInView(ids: string[], key = ""): string {
  const [now, setNow] = useState(ids[0] ?? "");
  useEffect(() => {
    let wait = 0;
    const read = () => { wait = 0; let on = ids[0] ?? ""; for (const id of ids) { const el = document.getElementById(id); if (el && el.getBoundingClientRect().top < innerHeight * 0.28) on = id; } if (innerHeight + scrollY >= document.documentElement.scrollHeight - 4 && scrollY > 0) on = ids[ids.length - 1] ?? on; setNow(on); };
    const later = () => { if (!wait) wait = requestAnimationFrame(read); };
    read(); addEventListener("scroll", later, { passive: true }); addEventListener("resize", later);
    return () => { cancelAnimationFrame(wait); removeEventListener("scroll", later); removeEventListener("resize", later); };
  }, [ids.join(), key]);
  return now;
}
