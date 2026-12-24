import {headers} from "next/headers";
import {checkReceiptVerifyRateLimit,receiptVerifyClientKey} from "@/lib/receipts";
import Link from "next/link";
import { verifyReceipt } from "@/lib/db";
import { formatDateBD, dhakaDateOf } from "@/lib/dates";
// v0.16.0, P2 batch, audit J-P2-02: shared Vault atoms — the button
// and input used to be the old navy/gold versions inline here.
import { inputCls, goldBtn, ghostBtn } from "@/lib/ui";
import { formatTaka } from "@/lib/format";
import SiteHeader from "@/app/SiteHeader";
import { readReceiptCode } from "@/lib/receipt-code";
import { CodeHelper, CopyLink } from "./CodeHelper";
import PrintButton from "@/app/statement/PrintButton";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";


// v0.11.17 (final): plain-text actions are proper buttons.
// (v0.16.0: ghostBtn now comes from the shared atoms module.)

// Public receipt check — no login needed. Anyone holding a receipt
// code can check it.
//
// Honest limit, stated plainly: a receipt code is bearer-checkable by
// design. Whoever holds the code can verify it, and a photocopied receipt
// checks exactly like the original. The HMAC-SHA256 fingerprint (plain
// SHA-256 on receipts issued before v0.11.0 Phase 3, shown as "legacy")
// only proves the receipt's facts were not tampered with after issue —
// it does not prove who is holding the paper. Treat the code like the
// receipt itself: keep it, share it to prove payment, and don't expect
// it to identify the holder.
export default async function VerifyReceiptPage({
  searchParams,
}: {
  searchParams: Promise<{ code?: string }>;
}) {
  const { code: rawCode } = await searchParams;
  const code = readReceiptCode(rawCode ?? "");
  if(code){
    const limit=checkReceiptVerifyRateLimit(receiptVerifyClientKey(new Request("http://localhost/receipts/verify",{headers:await headers()})));
    if(!limit.allowed)return <><SiteHeader /><main className="mx-auto w-full max-w-[1080px] px-5 pt-10 sm:px-8"><div role="alert" className="max-w-xl rounded-xl border border-[#ecd894] bg-[#fdf6e2] p-5 leading-relaxed text-[#5c4200]"><h1 className="text-xl font-bold">অনেকবার যাচাই করা হয়েছে।</h1><p>একটু পরে আবার চেষ্টা করুন। / Too many checks. Please retry later.</p><a href={`/receipts/verify?code=${encodeURIComponent(code)}`} className={`${ghostBtn} mt-4 inline-flex min-h-11 items-center`}>Try again · আবার চেষ্টা</a></div></main></>;
  }
  const result = code ? await verifyReceipt(code) : null;

  // v0.28.0: the answer first (valid or not), then plain label → value rows;
  // how the fingerprint works is one tap away. Left-aligned like the other
  // public pages.
  const row = (label: string, value: React.ReactNode) => (
    <div className="flex items-baseline justify-between gap-4 py-2"><dt className="min-w-0 text-muted">{label}</dt><dd className="max-w-[60%] text-right font-semibold [overflow-wrap:anywhere]">{value}</dd></div>
  );
  return (
    <><SiteHeader label="Receipt check" links={[["/help", "Help"], ["/login", "Sign in"]]} />
    <main className="relative z-10 mx-auto w-full max-w-[1080px] px-5 pb-16 pt-8 text-left sm:px-8 sm:pt-12">
      <h1 className="text-[2rem] font-extrabold leading-tight tracking-[-0.03em] sm:text-[2.6rem]">Check a receipt <span lang="bn" className="mt-1 block text-lg font-semibold tracking-normal text-muted">রসিদ যাচাই করুন</span></h1>

      <div className="mt-7 grid items-start gap-x-16 gap-y-10 lg:grid-cols-[minmax(0,1fr)_minmax(0,26rem)]">
      <div className="min-w-0">
      {/* Programmatic label (v0.11.16, review item 10): the input used
          to have a placeholder but no label. The focus ring is a real
          visible ring, not just a border change — the default outline
          is removed, so focus must not rely on the border alone. */}
      <label htmlFor="receipt-code" className="print:hidden block text-sm font-semibold text-ink">
        Receipt code · রসিদের কোড
      </label>
      <form method="get" className="print:hidden mt-1.5 flex flex-col gap-2 sm:flex-row">
        <input
          id="receipt-code"
          name="code"
          defaultValue={code}
          aria-label="Receipt code · রসিদের কোড"
          placeholder="DM-K7M2QX9P4R8T3W6Z"
          autoComplete="off"
          autoCapitalize="characters"
          spellCheck={false}
          className={inputCls}
        />
        <button
          type="submit"
          className={`${goldBtn} min-h-12 shrink-0`}
        >
          Check · যাচাই করুন
        </button>
      </form>

      <CodeHelper key={code} inputId="receipt-code" />

      {code && !result && (
        <section role="status" className="mt-4 rounded-xl border border-[#f0c1ba] bg-[#fdf1ef] p-5 text-sm leading-relaxed">
          <h2 className="text-lg font-bold text-[#8e2318]">Not a valid receipt · এটি সঠিক রসিদ নয় ✕</h2>
          <p className="mt-2">
            No receipt with code <span className="font-mono font-bold [overflow-wrap:anywhere]">{code}</span> exists.
            Check the code for a typo, or ask the distributor for the correct one.
          </p>
          <p lang="bn" className="mt-1">এই কোডে কোনো রসিদ নেই। কোডটি আবার মিলিয়ে দেখুন, অথবা পরিবেশকের কাছে সঠিক কোডটি চান।</p>
        </section>
      )}

      {code && result && (
        <section role="status" className="mt-4 overflow-hidden rounded-xl border border-hairline bg-surface text-[0.95rem] shadow-card">
          <div className={`px-5 py-4 ${result.valid ? "bg-accent-soft" : "bg-[#fdf1ef]"}`}>
            <h2 className={`text-lg font-bold ${result.valid ? "text-accent" : "text-[#8e2318]"}`}>
              {result.valid ? "Valid receipt · সঠিক রসিদ ✓" : "Receipt does not check out · রসিদটি মিলছে না ✕"}
            </h2>
            <p className="mt-0.5">
              {result.valid
                ? "Nothing on it has changed since it was recorded."
                : "This receipt's facts do not match its fingerprint — it may have been altered. Ask a person to review it."}
            </p>
          </div>
          <div className="px-5 py-4">
            <p className="flex flex-wrap items-center justify-between gap-3 border-b border-dashed border-[#c9d3cd] pb-4">
              <span><span className="block text-sm text-muted">Amount · টাকার পরিমাণ</span><span className="text-[2.4rem] font-extrabold leading-tight tracking-[-0.03em] tabular-nums">{formatTaka(result.amount)}</span></span>
              <span className={`rounded-lg px-3 py-1.5 text-sm font-bold ${!result.valid || (result.kind === "payment" && result.amended) ? "bg-[#fbe5e2] text-[#8e2318]" : result.kind === "commitment" ? "bg-[#e6effb] text-[#24466b]" : "bg-[#e3f1e6] text-[#1d5b2c]"}`}>
                {!result.valid ? "Does not match · মিলছে না" : result.kind === "payment" ? (result.amended ? "Reversed · বাতিল হয়েছে" : "Money received · টাকা পাওয়া গেছে") : result.kind === "commitment" ? "A promise, not a payment · কথা দেওয়া, টাকা নয়" : "Promise kept · কথা রাখা হয়েছে"}
              </span>
            </p>
            {result.kind === "commitment" && <p className="mt-3 text-muted">A commitment is not a payment — payment requires a separate verified allocation.</p>}
            {result.kind === "kept commitment" && result.amended && <p className="mt-3 font-medium text-[#8e2318]">Changed since this receipt was issued: see Evidence below. The original facts are unchanged. <span lang="bn" className="block">রসিদ দেওয়ার পর অবস্থা বদলেছে। মূল তথ্য অপরিবর্তিত।</span></p>}
            {result.kind === "kept commitment" && !result.amended && <p className="mt-3 text-muted">This commitment was kept. The kept date is the day it was kept (for a cash payment, the day the payment was verified) — not the future date that was promised.</p>}
            {result.kind === "payment" && result.amended && <p className="mt-3 font-medium text-[#8e2318]">Payment allocation reversed. The original amount remains in history.</p>}
            {result.kind === "commitment" && <p className="mt-3 text-sm font-semibold text-muted">Original agreement · মূল চুক্তি (unchanged)</p>}
            <dl className="mt-1 divide-y divide-hairline">
              {row("Evidence", <>{result.kind === "payment" ? "verified payment" : result.kind === "commitment" ? "confirmed commitment" : result.kind} · {result.provenance}{result.environment === "demo" ? " · sample workspace" : ""}</>)}
              {result.kind === "kept commitment" && "eventDate" in result && result.eventDate
                ? row("Kept / verified date · যাচাইয়ের তারিখ", formatDateBD(String(result.eventDate)))
                : result.kind === "payment"
                  ? row("Verified payment date · যাচাইয়ের তারিখ", <>{formatDateBD(result.promised_date)}</>)
                  : null}
              {result.kind !== "payment" && row("Promised for · প্রতিশ্রুত তারিখ", formatDateBD(result.promised_date))}
              {"issuedAt" in result && result.issuedAt && row("Recorded · লেখা হয়েছে", formatDateBD(dhakaDateOf(String(result.issuedAt))))}
              {row("Receipt · রসিদ", <span className="font-mono">#{result.code}</span>)}
            </dl>
            {"currentStatus" in result && result.kind === "commitment" && result.amended && (
              <p className="mt-2 border-t border-hairline pt-3 leading-relaxed">
                <b>Later event · পরের ঘটনা:</b>{" "}
                {result.currentStatus === "REVIEW" ? "this commitment is under review after a later decision on the bill (for example a dispute decision)." :
                 result.currentStatus === "SUPERSEDED" ? "replaced by newer terms." : `status is now ${String(result.currentStatus ?? "").toLowerCase()}.`}
                {"currentDate" in result && result.currentDate ? ` Date now ${formatDateBD(String(result.currentDate))}.` : ""}
                {" "}The original terms above are unchanged.
              </p>)}
            <details className="mt-1 border-t border-hairline">
              <summary className="flex min-h-11 cursor-pointer items-center font-semibold text-accent">How this check works · যাচাই কীভাবে হয়</summary>
              <p className="pb-2 leading-relaxed text-muted">When this was recorded, DueMate made a fingerprint from the amount, date and bill. The check makes it again and compares the two. If one figure had been changed, they would differ.</p>
              <dl>{row("Hash · ফিঙ্গারপ্রিন্ট", <span className="font-mono text-sm">{result.hashKind === "hmac" ? "HMAC-SHA256" : result.hashKind === "legacy" ? "SHA-256 (legacy)" : "unknown"} {result.hashPrefix}…</span>)}</dl>
            </details>
          </div>
        </section>
      )}

      {code && result && <p className="mt-4 flex flex-wrap gap-2 print:hidden"><PrintButton label="Print · প্রিন্ট" short="Print · প্রিন্ট" /><CopyLink /><a href="/receipts/verify" className="inline-flex min-h-11 items-center rounded-lg px-3 font-semibold text-accent">Check another · আরেকটি যাচাই</a></p>}
      <p className="mt-6 max-w-xl text-sm leading-relaxed text-muted">
        Anyone holding a code can check it, like the receipt itself.
        The check proves the receipt wasn&apos;t altered — not who is holding it.
      </p>
      <p className="mt-4 text-sm">
        <Link href="/" className={`${ghostBtn} inline-flex min-h-11 items-center print:hidden`}>Back to DueMate · DueMate-এ ফিরুন</Link>
      </p>
      </div>
      {/* Where to find the code. Drawn, marked as an example, and hidden from
          screen readers as figures: its one fact is in the caption. */}
      <figure className={`min-w-0 print:hidden ${result ? "max-lg:hidden" : ""}`}>
        <div aria-hidden="true">
          <div className="rounded-xl border border-hairline bg-surface p-5 shadow-card sm:p-7">
            <p className="flex items-center justify-between text-sm"><b>DueMate</b><span className="rounded border border-[#c9d3cd] px-2 py-0.5 font-semibold text-muted">Example</span></p>
            <p className="mt-5 text-sm text-muted">Amount · টাকার পরিমাণ</p><span className="mt-1 block h-7 w-32 rounded bg-hairline" />
            <div className="mt-5 grid gap-3 border-t border-dashed border-[#c9d3cd] pt-4 text-sm text-muted"><p className="flex items-center justify-between">Bill · বিল<span className="h-3 w-16 rounded bg-hairline" /></p><p className="flex items-center justify-between">Date · তারিখ<span className="h-3 w-24 rounded bg-hairline" /></p></div>
            <p className="mt-5 text-sm font-semibold text-accent">The code is here ↓ <span lang="bn">কোড এখানে</span></p>
            <p className="mt-1.5 rounded-lg border-2 border-accent bg-accent-soft px-2 py-2.5 text-center font-mono text-[0.9rem] font-bold tracking-wide sm:text-base">DM-XXXXXXXXXXXXXXXX</p>
          </div>
        </div>
        <figcaption className="mt-3 text-sm leading-relaxed text-muted">The code starts with DM-. It is on the receipt and in the link your distributor sent. <span lang="bn" className="block">কোডটি DM- দিয়ে শুরু। রসিদে আর পরিবেশকের পাঠানো লিংকে থাকে।</span></figcaption>
      </figure>
      </div>
    </main></>
  );
}
