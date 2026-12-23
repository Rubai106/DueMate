"use client";
import Wordmark from "./Wordmark";

/** What anyone sees when a page fails: no technical words, a way to try
 *  again, and what happened to their work — in English and Bangla, because
 *  shopkeepers see it too. */
export default function ErrorScreen({ reset, code }: { reset: () => void; code?: string }) {
  return (
    <main className="flex min-h-screen flex-col bg-surface px-5 py-6 font-body text-ink sm:px-10">
      <Wordmark size="md" />
      <div className="mx-auto flex w-full max-w-[34rem] flex-1 flex-col justify-center pb-28">
        <h1 className="text-[1.9rem] font-extrabold leading-tight tracking-[-0.02em]">This page could not open</h1>
        <p className="mt-3 leading-relaxed text-muted">The problem is on our side. Everything already saved is safe. If you were saving something, check that it is there before you enter it again.</p>
        <p lang="bn" className="mt-2 leading-relaxed text-muted">পাতাটি এখন খোলা যাচ্ছে না। আগে যা সেভ হয়েছে তা ঠিক আছে। একটু পরে আবার চেষ্টা করুন।</p>
        <div className="mt-6 flex flex-wrap gap-3">
          <button type="button" onClick={reset} className="inline-flex min-h-12 items-center rounded-lg bg-accent px-6 font-semibold text-white transition-colors hover:bg-accent-panel">Try again · আবার চেষ্টা করুন</button>
        </div>
        {code && <p className="mt-8 border-t border-hairline pt-4 text-sm text-muted">If it keeps happening, tell support this code: <b className="font-semibold text-ink">{code}</b></p>}
      </div>
    </main>
  );
}
