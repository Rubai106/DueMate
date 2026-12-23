import type { Metadata } from "next";
import LegalPage from "../LegalPage";
import { SIGNUP_CONSENT_VERSION } from "@/lib/workspace";

export const metadata: Metadata = { title: "DueMate — Privacy" };

// v0.21.3 (R4): rendered per request so the CSP nonce minted in
// middleware matches the inline scripts Next stamps. A prerendered
// copy would carry no nonce and its scripts would be blocked.
export const dynamic = "force-dynamic";

// v0.21.2 (final audit B1): signup asked people to accept a privacy policy
// that did not exist. This page describes the processing the code actually
// performs; keep it in step with lib/retention.ts, lib/groq.ts,
// lib/tts-audio.ts, app/api/import/ocr and migrations.
export default function PrivacyPage() {
  return (
    <LegalPage title="Privacy" updated="21 December 2026" version={SIGNUP_CONSENT_VERSION}>
      <p>
        DueMate is a receivables workspace used by a distributor (the &ldquo;workspace&rdquo;), its staff, and the
        retailers it supplies. The distributor decides which shops and invoices to put in DueMate and is responsible
        for having a lawful reason to do so. This page says what DueMate stores, where it goes, and for how long.
      </p>

      <h2>What we store</h2>
      <ul>
        <li><b>Workspace sign-up:</b> business name, owner name, a mobile number used as the sign-in name, a scrypt hash of the password (never the password), and the date and version of the terms you accepted. The mobile number is <b>not verified</b> by any code; the DueMate team confirms it with you (for example by calling back) before approval, and records how.</li>
        <li><b>Staff accounts:</b> name, mobile number (sign-in name), role, password hash, active sessions (8 hours).</li>
        <li><b>Ledger:</b> shop names and phone numbers, invoices, cash and bKash payment records, retailer commitments, disputes, delivery notes and delivery photos (up to 5 MB each, stored in the database), and an audit history of owner decisions that is never edited.</li>
        <li><b>Dispute evidence:</b> notes and photos (PNG/JPEG, up to 2 MB each) that staff or the retailer attach to a dispute, stored in the database with the case. Do not put private details that the dispute does not need into evidence notes or photos.</li>
        <li><b>Partner integrations (only if the workspace owner sets them up):</b> partner API keys (stored hashed) and webhook endpoint addresses, with delivery records. See &ldquo;Outside services&rdquo; for exactly what is sent.</li>
        <li><b>Retailer actions:</b> balance confirmations, disputes, proposals, refusals, requests for a person, the weekly limit the retailer sets, and recorded call permission with its source and version.</li>
        <li><b>Security records:</b> failed sign-in counts, signup attempts (network address and mobile, kept up to one day), and platform-administration decisions.</li>
      </ul>

      <h2>What we do not do</h2>
      <ul>
        <li>No credit score is computed about a retailer, and nothing is sold or shared for advertising.</li>
        <li>A retailer&apos;s weekly limit is shown as a number to the workspace owner only, on the shop profile. Other staff never see the figure — they see only whether a proposal fits within it.</li>
        <li>Khata photos are read on our own server (Tesseract) and the file is deleted straight after reading; only the rows you confirm are saved.</li>
        <li>DueMate does not phone retailers and sends no SMS. An automated AI call exists only as a demonstration: sample data, ringing the operator&apos;s own test phone. A retailer&apos;s call permission covers calls from people, not automated calls.</li>
      </ul>

      <h2>Outside services</h2>
      <ul>
        <li><b>Groq (United States):</b> only when a workspace that has been approved uses the optional voice or AI-assisted negotiation. Spoken audio is sent for transcription and conversation text for a reply. Groq&apos;s own logs may be kept for up to 30 days under its terms.</li>
        <li><b>Google text-to-speech:</b> when a spoken reply is played, the reply text is sent to Google to make the audio.</li>
        <li><b>Google speech recognition (AI call demonstration only):</b> during a demonstration call, what the person says is sent by the Chrome browser to Google to be turned into text. DueMate keeps the text for up to 90 days and no sound; if the person disputes the bill, their words stay with that dispute. We found no published statement of how long Google keeps that audio, so it is not used with real retailers.</li>
        <li><b>bKash:</b> when a retailer chooses to pay with bKash (approved workspaces only), the amount and invoice reference go to bKash, and DueMate records the payment only after bKash&apos;s own status check confirms it. On the public sample workspace bKash runs in <b>sandbox</b> mode with sample data only — no real money moves, and sandbox payments cannot run in an operational workspace (nor live payments in the sample one).</li>
        <li><b>Partner API and webhooks (only if the workspace owner enables them):</b> a partner system the owner authorises can read that workspace&apos;s invoices (invoice id and number, shop id, amount, currency, due date, status), and webhook notifications the owner registers receive the same ids-and-amounts payload when an invoice is created. No shop name, phone number or other contact detail is sent. Webhooks can never create, settle or change a ledger entry.</li>
        <li>Typed negotiation turns that DueMate understands on its own (an amount and date, yes, stop, a dispute, asking for a person) are not sent to any AI provider.</li>
      </ul>

      <h2>How long</h2>
      <ul>
        <li>Call and negotiation transcripts: 90 days, then the words are deleted (dates, outcomes and durations remain). A retailer can delete their own transcripts sooner from their bills page.</li>
        <li>Unfinished browser negotiations are deleted when they expire.</li>
        <li>Financial records and the audit history are kept for as long as the workspace exists, because a ledger that forgets payments cannot be trusted.</li>
      </ul>

      <h2>Cookies</h2>
      <p>
        A staff session cookie (8 hours), a retailer session cookie created by a one-time link (24 hours), a security
        token cookie that protects forms, and a cookie remembering the retailer&apos;s language. No tracking or
        advertising cookies.
      </p>

      <h2>Retailers&apos; choices</h2>
      <ul>
        <li>Confirm a balance, dispute it, decline further contact, or ask for a person — from the bills page at any time.</li>
        <li>Give or withdraw permission for calls; saying &ldquo;stop&rdquo; in a conversation withdraws it. Staff-started calls, visits and bill links then stop, and correcting the shop&apos;s phone number does not undo the withdrawal.</li>
        <li>Delete call transcripts from the bills page.</li>
      </ul>

      <h2>Questions and corrections</h2>
      <p>
        Retailers: ask the distributor who sent your link; they control their ledger. Distributors: contact the DueMate
        team member who approved your workspace. During the pilot there is no separate data-protection officer.
      </p>
    </LegalPage>
  );
}
