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
  const code = (rawCode ?? "").trim();
  if(code){
    const limit=checkReceiptVerifyRateLimit(receiptVerifyClientKey(new Request("http://localhost/receipts/verify",{headers:await headers()})));
    if(!limit.allowed)return <main className="mx-auto w-full max-w-xl px-4 pt-16" role="alert">অনেকবার যাচাই করা হয়েছে। একটু পরে আবার চেষ্টা করুন। / Too many checks. Please retry later.</main>;
  }
  const result = code ? await verifyReceipt(code) : null;

  // v0.28.0: the answer first (valid or not), then plain label → value rows;
  // how the fingerprint works is one tap away. Left-aligned like the other
  // public pages.
  const row = (label: string, value: React.ReactNode) => (
    <div className="flex items-baseline justify-between gap-4 py-2"><dt className="text-muted">{label}</dt><dd className="text-right font-semibold [overflow-wrap:anywhere]">{value}</dd></div>
  );
  return (
    <><SiteHeader width="max-w-xl !px-4" />
    <main className="relative z-10 mx-auto w-full max-w-xl px-4 pb-16 pt-6 text-left sm:pt-12">
      <h1 className="font-display text-2xl font-bold leading-snug sm:text-[1.75rem]">Check a receipt <span lang="bn" className="block text-lg font-semibold text-muted">রসিদ যাচাই করুন</span></h1>

      {/* Programmatic label (v0.11.16, review item 10): the input used
          to have a placeholder but no label. The focus ring is a real
          visible ring, not just a border change — the default outline
          is removed, so focus must not rely on the border alone. */}
      <label htmlFor="receipt-code" className="mt-6 block text-sm font-semibold text-ink">
        Receipt code · রসিদের কোড
      </label>
      <form method="get" className="mt-1.5 flex flex-col gap-2 sm:flex-row">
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

      {!code && (
        <p className="mt-3 text-sm leading-relaxed text-muted">
          Or scan the QR on a receipt. No login needed. <span lang="bn" className="block">অথবা রসিদের QR স্ক্যান করুন। লগইন লাগবে না।</span>
        </p>
      )}

      {code && !result && (
        <section role="status" className="mt-6 rounded-xl border border-[#f0c1ba] bg-[#fdf1ef] p-5 text-sm leading-relaxed">
          <h2 className="text-lg font-bold text-[#8e2318]">Not a valid receipt · এটি সঠিক রসিদ নয় ✕</h2>
          <p className="mt-2">
            No receipt with code <span className="font-mono font-bold [overflow-wrap:anywhere]">{code}</span> exists.
            Check the code for a typo, or ask the distributor for the correct one.
          </p>
          <p lang="bn" className="mt-1">এই কোডে কোনো রসিদ নেই। কোডটি আবার মিলিয়ে দেখুন, অথবা পরিবেশকের কাছে সঠিক কোডটি চান।</p>
        </section>
      )}

      {code && result && (
        <section role="status" className="mt-6 overflow-hidden rounded-xl border border-hairline bg-surface text-sm ">
          <div className={`px-5 py-4 ${result.valid ? "bg-accent-soft" : "bg-[#fdf1ef]"}`}>
            <h2 className={`text-lg font-bold ${result.valid ? "text-accent" : "text-[#8e2318]"}`}>
              {result.valid ? "Valid receipt · সঠিক রসিদ ✓" : "Receipt does not check out · রসিদটি মিলছে না ✕"}
            </h2>
            <p className="mt-0.5">
              {result.valid
                ? "The stored event matches the displayed fingerprint."
                : "This receipt's facts do not match its fingerprint — it may have been altered. Ask a person to review it."}
            </p>
          </div>
          <div className="px-5 py-3">
            {result.kind === "commitment" && <p className="mb-1 font-medium">A commitment is not a payment — payment requires a separate verified allocation.</p>}
            {result.kind === "kept commitment" && result.amended && <p className="mb-1 font-medium text-[#8e2318]">Changed since this receipt was issued: see Evidence below. The original facts are unchanged. <span lang="bn" className="block">রসিদ দেওয়ার পর অবস্থা বদলেছে। মূল তথ্য অপরিবর্তিত।</span></p>}
            {result.kind === "kept commitment" && !result.amended && <p className="mb-1 text-muted">This commitment was kept. The kept date is the day it was kept (for a cash payment, the day the payment was verified) — not the future date that was promised.</p>}
            {result.kind === "payment" && result.amended && <p className="mb-1 font-medium text-[#8e2318]">Payment allocation reversed. The original amount remains in history.</p>}
            {result.kind === "commitment" && <p className="text-xs font-semibold text-muted">Original agreement · মূল চুক্তি (unchanged)</p>}
            <dl className="divide-y divide-hairline">
              {row("Amount · টাকার পরিমাণ", <span className="text-lg tabular-nums">{formatTaka(result.amount)}</span>)}
              {row("Evidence", <>{result.kind === "payment" ? "verified payment" : result.kind === "commitment" ? "confirmed commitment" : result.kind} · {result.provenance}{result.environment === "demo" ? " · sample workspace" : ""}</>)}
              {result.kind === "kept commitment" && "eventDate" in result && result.eventDate
                ? row("Kept / verified date · যাচাইয়ের তারিখ", formatDateBD(String(result.eventDate)))
                : result.kind === "payment"
                  ? row("Verified payment date · যাচাইয়ের তারিখ", <>{formatDateBD(result.promised_date)}</>)
                  : null}
              {result.kind !== "payment" && row("Promised for · প্রতিশ্রুত তারিখ", formatDateBD(result.promised_date))}
              {"issuedAt" in result && result.issuedAt && row("Recorded · লেখা হয়েছে", formatDateBD(dhakaDateOf(String(result.issuedAt))))}
              {row("Receipt · রসিদ", <span className="font-mono">#{result.code}</span>)}
              {row("Hash · ফিঙ্গারপ্রিন্ট", <span className="font-mono text-xs">{result.hashKind === "hmac" ? "HMAC-SHA256" : result.hashKind === "legacy" ? "SHA-256 (legacy)" : "unknown"} {result.hashPrefix}…</span>)}
            </dl>
            {"currentStatus" in result && result.kind === "commitment" && result.amended && (
              <p className="mt-2 border-t border-hairline pt-3 leading-relaxed">
                <b>Later event · পরের ঘটনা:</b>{" "}
                {result.currentStatus === "REVIEW" ? "this commitment is under review after a later decision on the bill (for example a dispute decision)." :
                 result.currentStatus === "SUPERSEDED" ? "replaced by newer terms." : `status is now ${String(result.currentStatus ?? "").toLowerCase()}.`}
                {"currentDate" in result && result.currentDate ? ` Date now ${formatDateBD(String(result.currentDate))}.` : ""}
                {" "}The original terms above are unchanged.
              </p>)}
          </div>
        </section>
      )}

      <p className="mt-6 text-sm leading-relaxed text-muted">
        Anyone holding a code can check it, like the receipt itself.
        The check proves the receipt wasn&apos;t altered — not who is holding it.
      </p>
      <p className="mt-4 text-sm">
        <Link href="/" className={`${ghostBtn} inline-flex min-h-11 items-center`}>Back to DueMate · DueMate-এ ফিরুন</Link>
      </p>
    </main></>
  );
}
