"use client";
import type { ReactNode } from "react";
import { usePathname } from "next/navigation";
import { activeFor } from "@/lib/nav";
import { Icon, type IconName } from "./icons";

// Each of the six parts has its own colour and picture, the same in the menu,
// the tabs and at the top of its pages, so people know where they are without
// reading. The colours are in globals.css under [data-part]. They only say
// "which part": what a bill's state means keeps its own four colours.
export const PART_ICON: Record<string, IconName> = {
  today: "today", retailers: "retailers", "follow-up": "followup", agreements: "agreements", money: "money", settings: "settings",
};
const usePart = () => activeFor(usePathname() ?? "")?.group.key;

/** The page frame, washed at the top in its part's colour. */
export function PartFrame({ children, className }: { children: ReactNode; className: string }) {
  return <div data-part={usePart()} className="part-page"><div className={className}>{children}</div></div>;
}
/** The part's picture beside a page title. */
export function PartIcon() {
  const part = usePart();
  return part ? <span aria-hidden="true" className="part-icon grid h-12 w-12 shrink-0 place-items-center rounded-xl max-sm:h-10 max-sm:w-10"><Icon name={PART_ICON[part] ?? "file"} className="h-6 w-6 max-sm:h-5 max-sm:w-5" /></span> : null;
}
