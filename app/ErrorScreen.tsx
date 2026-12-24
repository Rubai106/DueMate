"use client";
import { useEffect, useState } from "react";
import SiteHeader from "./SiteHeader";

/** What anyone sees when a page fails: no technical words, a way to try
 *  again, and what happened to their work — in English and Bangla, because
 *  shopkeepers see it too. */
export default function ErrorScreen({ reset, code }: { reset: () => void; code?: string }) {
  // Often the only thing wrong is the phone's connection; then say that.
  const [offline, setOffline] = useState(false), [copied, setCopied] = useState(false);
  useEffect(() => {
    const look = () => setOffline(!navigator.onLine);
    look();
    window.addEventListener("online", look); window.addEventListener("offline", look);
    return () => { window.removeEventListener("online", look); window.removeEventListener("offline", look); };
  }, []);
  const copy = () => { void navigator.clipboard?.writeText(code ?? "").then(() => setCopied(true), () => {}); };
  const quiet = "inline-flex min-h-12 items-center rounded-lg border border-[#c9d3cd] px-5 font-semibold transition-colors hover:border-accent";
  return (
    <main className="flex min-h-screen flex-col bg-surface font-body text-ink">
      <SiteHeader />
      <div className="mx-auto w-full max-w-[40rem] flex-1 px-5 pb-20 pt-10 sm:pt-16">
        <h1 className="text-[2rem] font-extrabold leading-tight tracking-[-0.03em]">This page could not open <span lang="bn" className="block text-[1.35rem] font-bold text-muted">পাতাটি এখন খোলা যাচ্ছে না</span></h1>
        <div role="status">
          {offline && <p className="mt-5 rounded-lg border border-[#ecd894] bg-[#fbf1d3] px-4 py-3 text-[0.95rem] text-[#6b4a00]">Your device is offline. Connect it, then try again. <span lang="bn">ইন্টারনেট সংযোগ নেই।</span></p>}
        </div>
        <p className="mt-4 leading-relaxed text-muted">{offline ? "" : "The problem is on our side. "}Everything already saved is safe. If you were saving something, check that it is there before you enter it again.</p>
        <p lang="bn" className="mt-2 leading-relaxed text-muted">আগে যা সেভ হয়েছে তা ঠিক আছে। একটু পরে আবার চেষ্টা করুন।</p>
        <div className="mt-6 flex flex-wrap gap-3">
          <button type="button" onClick={reset} className="inline-flex min-h-12 items-center rounded-lg bg-accent px-6 font-semibold text-white transition-colors hover:bg-accent-panel">Try again · আবার চেষ্টা করুন</button>
          <a href="/" className={quiet}>Home</a>
        </div>
        {code && (
          <div className="mt-8 flex flex-wrap items-center gap-x-4 gap-y-2 border-t border-hairline pt-4 text-sm text-muted">
            <p>If it keeps happening, tell support this code: <b className="font-semibold text-ink">{code}</b></p>
            <button type="button" onClick={copy} className="min-h-11 font-semibold text-accent hover:text-accent-panel">{copied ? "Copied" : "Copy code"}</button>
          </div>
        )}
      </div>
    </main>
  );
}
