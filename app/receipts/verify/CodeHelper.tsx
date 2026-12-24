"use client";
import { useEffect, useState } from "react";
import { codeGroups, readReceiptCode } from "@/lib/receipt-code";

/** Reads the code box while someone types or pastes: takes the code out of a
 *  whole link, and shows it in groups of four to compare with the paper. The
 *  form works the same without this. */
export function CodeHelper({ inputId }: { inputId: string }) {
  const [code, setCode] = useState("");
  useEffect(() => {
    const el = document.getElementById(inputId) as HTMLInputElement | null;
    if (!el) return;
    const read = () => { const c = readReceiptCode(el.value); if (c !== el.value && (el.value.includes("code=") || c.length === el.value.length)) { const at = el.selectionStart; el.value = c; if (at !== null && at <= c.length) el.setSelectionRange(at, at); } setCode(c); };
    read(); el.addEventListener("input", read); return () => el.removeEventListener("input", read);
  }, [inputId]);
  const left = code.startsWith("DM-") ? 19 - code.length : null;
  return (
    <div aria-live="polite" className="mt-3 min-h-[4.25rem] text-sm text-muted print:hidden">
      {code ? <><p className="flex flex-wrap gap-1.5 font-mono text-base font-semibold text-ink">{codeGroups(code).map((g, k) => <span key={k} className="max-w-full rounded-md border border-hairline bg-surface px-2 py-1 [overflow-wrap:anywhere]">{g}</span>)}</p>
        <p className="mt-1.5">Compare with the paper · <span lang="bn">কাগজের সঙ্গে মিলিয়ে নিন</span>{left !== null && left > 0 && code.length > 7 ? ` · ${left} more` : ""}</p></>
        : <p>Paste the code or the whole link. No login needed. <span lang="bn" className="block">কোড বা পুরো লিংকটি এখানে দিন। লগইন লাগবে না।</span></p>}
    </div>
  );
}

export function CopyLink() {
  const [done, setDone] = useState(false);
  return <button type="button" onClick={() => navigator.clipboard?.writeText(location.href).then(() => { setDone(true); setTimeout(() => setDone(false), 3000); }).catch(() => {})} className="inline-flex min-h-11 items-center rounded-lg border border-[#c9d3cd] bg-surface px-4 font-semibold hover:border-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"><span role="status">{done ? "Link copied · কপি হয়েছে" : "Copy link · লিংক কপি"}</span></button>;
}
