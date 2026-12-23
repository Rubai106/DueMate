"use client";
import { useState } from "react";
import { inputCls, ghostBtn } from "@/lib/ui";

/** A new-password link, shown once, with a button that copies it. */
export default function ResetLink({ path, who }: { path: string; who: string }) {
  const [copied, setCopied] = useState(false), link = window.location.origin + path, id = `reset-${path.slice(-8)}`;
  return (
    <div className="rounded-lg border border-[#bcdcc4] bg-[#eef7f0] p-3 text-sm">
      <label htmlFor={id} className="font-semibold">New-password link for {who}</label>
      <div className="mt-1.5 flex gap-2">
        <input id={id} readOnly value={link} onFocus={(e) => e.target.select()} className={inputCls} />
        <button type="button" className={`${ghostBtn} min-h-11 shrink-0`} onClick={() => navigator.clipboard.writeText(link).then(() => setCopied(true)).catch(() => setCopied(false))}>{copied ? "Copied" : "Copy link"}</button>
      </div>
      <p className="mt-2 leading-relaxed text-[#1d5b2c]">Send it only to them. It works once, for 24 hours. Their old password works until they choose a new one.</p>
    </div>
  );
}
