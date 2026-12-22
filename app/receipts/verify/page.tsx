import {headers} from "next/headers";
import {checkReceiptVerifyRateLimit,receiptVerifyClientKey} from "@/lib/receipts";
import Link from "next/link";
import { verifyReceipt } from "@/lib/db";
import { formatDateBD } from "@/lib/dates";
// v0.16.0, P2 batch, audit J-P2-02: shared Vault atoms — the button
// and input used to be the old navy/gold versions inline here.
import { inputCls, goldBtn, ghostBtn } from "@/lib/ui";
import { formatTaka } from "@/lib/format";
import Wordmark from "@/app/Wordmark";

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
    if(!limit.allowed)return <main className="mx-auto flex min-h-screen max-w-xl flex-col items-center justify-center p-6 text-center" role="alert">অনেকবার যাচাই করা হয়েছে। একটু পরে আবার চেষ্টা করুন। / Too many checks. Please retry later.</main>;
  }
  const result = code ? await verifyReceipt(code) : null;

  return (
    <main className="relative z-10 mx-auto flex min-h-screen w-full max-w-xl flex-col items-center justify-center px-5 py-12 text-center">
      <Wordmark />
      <p className="mt-6 font-mono text-[11px] text-accent">PromiseProof</p>
      <h1 className="mt-4 font-display text-4xl font-black sm:text-5xl">Check a receipt <span className="block text-2xl">রসিদ যাচাই করুন</span></h1>

      {/* Programmatic label (v0.11.16, review item 10): the input used
          to have a placeholder but no label. The focus ring is a real
          visible ring, not just a border change — the default outline
          is removed, so focus must not rely on the border alone. */}
      <label htmlFor="receipt-code" className="mx-auto mt-8 block w-full max-w-md text-left text-sm font-semibold text-ink">
        Receipt code · রসিদের কোড
      </label>
      <form method="get" className="mx-auto mt-2 flex w-full max-w-md gap-2">
        <input
          id="receipt-code"
          name="code"
          defaultValue={code}
          aria-label="Receipt code · রসিদের কোড"
          placeholder="Receipt code / রসিদের কোড, e.g. DM-K7M2QX9P4R8T3W6Z"
          className={inputCls}
        />
        <button
          type="submit"
          className={`${goldBtn} shrink-0`}
        >
          Check · যাচাই করুন
        </button>
      </form>

      {!code && (
        <p className="mt-8 text-sm leading-relaxed text-muted">
          Enter a PromiseProof receipt code above, or scan the QR on a receipt. No login needed. উপরে রসিদের কোড লিখুন, অথবা রসিদের QR স্ক্যান করুন। লগইন লাগবে না।
        </p>
      )}

      {code && !result && (
        <div className="mx-auto mt-8 max-w-md rounded-2xl border border-[#b3261e]/40 bg-[#b3261e]/5 p-6 text-left">
          <b className="font-display text-xl font-black text-[#b3261e]">Not a valid receipt · এটি সঠিক রসিদ নয় ✕</b>
          <p className="mt-2 text-sm leading-relaxed text-[#454b42]">
            No receipt with code <span className="font-mono font-bold">{code}</span> exists.
            Check the code for a typo, or ask the distributor for the correct one.
            এই কোডে কোনো রসিদ নেই। কোডটি আবার মিলিয়ে দেখুন, অথবা পরিবেশকের কাছে সঠিক কোডটি চান।
          </p>
        </div>
      )}

      {code && result && (
        <div
          className={`mx-auto mt-8 max-w-md rounded-2xl border p-6 text-left ${
            result.valid
              ? "border-accent/40 bg-accent-soft"
              : "border-[#b3261e]/40 bg-[#b3261e]/5"
          }`}
        >
          <b className={`font-display text-xl font-black ${result.valid ? "text-accent" : "text-[#b3261e]"}`}>
            {result.valid ? "Valid receipt · সঠিক রসিদ ✓" : "Receipt does not check out · রসিদটি মিলছে না ✕"}
          </b>
          <p className="mt-2 text-sm leading-relaxed text-[#454b42]">
            {result.valid
              ? "The stored event matches the displayed fingerprint."
              : "This receipt's facts do not match its fingerprint — it may have been altered. Ask a person to review it."}
          </p>
          <div className="mt-4 space-y-1.5 border-t border-dashed border-hairline pt-4 font-mono text-[13px]">
            <p className="flex justify-between"><span className="text-muted">Receipt · রসিদ</span><b>#{result.code}</b></p>
            <p>Evidence: {result.kind === "payment" ? "verified payment" : result.kind === "commitment" ? "confirmed commitment" : result.kind} · {result.provenance}{result.environment === "demo" ? " · sample workspace" : ""}</p>
            {result.kind === "commitment" && <p>A commitment is not a payment — payment requires a separate verified allocation.</p>}
            {result.kind === "kept commitment" && <p>This commitment was kept. The date below is the day it was kept (for a cash payment, the day the payment was verified) — not the future date that was promised.</p>}
            {result.kind === "commitment" && <p className="font-sans text-xs font-semibold text-muted">Original agreement · মূল চুক্তি (unchanged)</p>}
            {result.kind === "payment" && result.amended && <p>Payment allocation reversed. The original amount remains in history.</p>}
            <p className="flex justify-between"><span className="text-muted">Amount · টাকার পরিমাণ</span><b>{formatTaka(result.amount)}</b></p>
            {result.kind === "kept commitment" && "eventDate" in result && result.eventDate
              ? <p className="flex justify-between"><span className="text-muted">Kept / verified date · যাচাইয়ের তারিখ</span><b>{formatDateBD(String(result.eventDate))}</b></p>
              : result.kind === "payment"
                ? <p className="flex justify-between"><span className="text-muted">Verified payment date · যাচাইয়ের তারিখ</span><b>{formatDateBD(result.promised_date)}</b></p>
                : null}
            {result.kind !== "payment" && <p className="flex justify-between"><span className="text-muted">Promised for · প্রতিশ্রুত তারিখ</span><b>{formatDateBD(result.promised_date)}</b></p>}
            {"issuedAt" in result && result.issuedAt && <p className="flex justify-between"><span className="text-muted">Recorded · লেখা হয়েছে</span><b>{formatDateBD(String(result.issuedAt).slice(0, 10))}</b></p>}
            {"currentStatus" in result && result.kind === "commitment" && result.amended && (
              <p className="mt-2 border-t border-dashed border-hairline pt-2 font-sans text-xs leading-relaxed">
                <b>Later event · পরের ঘটনা:</b>{" "}
                {result.currentStatus === "REVIEW" ? "this commitment is under review after a later decision on the bill (for example a dispute decision)." :
                 result.currentStatus === "SUPERSEDED" ? "replaced by newer terms." : `status is now ${String(result.currentStatus ?? "").toLowerCase()}.`}
                {"currentDate" in result && result.currentDate ? ` Date now ${formatDateBD(String(result.currentDate))}.` : ""}
                {" "}The original terms above are unchanged.
              </p>)}
            <p className="flex justify-between"><span className="text-muted">Hash · ফিঙ্গারপ্রিন্ট</span><b>{result.hashKind === "hmac" ? "HMAC-SHA256" : result.hashKind === "legacy" ? "SHA-256 (legacy)" : "unknown"} {result.hashPrefix}…</b></p>
          </div>
        </div>
      )}

      <p className="mt-8 text-sm">
        <Link href="/" className={`${ghostBtn} inline-flex`}>Back to DueMate · DueMate-এ ফিরুন</Link>
      </p>
      <p className="mt-3 text-xs leading-relaxed text-muted">
        A receipt code works like the receipt itself: anyone holding it can check it.
        The check proves the receipt wasn't altered — not who is holding it.
      </p>
    </main>
  );
}
