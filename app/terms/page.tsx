import type { Metadata } from "next";
import LegalPage from "../LegalPage";
import { SIGNUP_CONSENT_VERSION, TRIAL_DAYS, TRIAL_MAX_AI_REQUESTS_PER_MONTH, TRIAL_MAX_INVOICES, TRIAL_MAX_SHOPS } from "@/lib/workspace";

export const metadata: Metadata = { title: "DueMate — Terms" };

// v0.21.3 (R4): rendered per request so the CSP nonce minted in
// middleware matches the inline scripts Next stamps. A prerendered
// copy would carry no nonce and its scripts would be blocked.
export const dynamic = "force-dynamic";

// v0.21.2 (final audit B1): the terms a workspace owner accepts at signup.
// Figures come from lib/workspace.ts so the page cannot drift from the
// limits the server enforces.
export default function TermsPage() {
  return (
    <LegalPage title="Terms of use" updated="21 December 2026" version={SIGNUP_CONSENT_VERSION}>
      <h2>The service</h2>
      <p>
        DueMate helps a distributor and its retailers agree what is owed, record what a retailer commits to pay, and
        keep that separate from money actually received. It is pilot software provided as is. It does not guarantee
        that any debt will be collected.
      </p>

      <h2>Trial and approval</h2>
      <ul>
        <li>A new workspace is a free {TRIAL_DAYS}-day trial with up to {TRIAL_MAX_SHOPS} shops and {TRIAL_MAX_INVOICES} invoices. The limits are enforced by the server.</li>
        <li>AI-assisted negotiation and bKash payment links stay locked until the DueMate team approves the workspace after confirming who runs it.</li>
        <li>AI use is capped by plan: the trial plan allows {TRIAL_MAX_AI_REQUESTS_PER_MONTH} AI provider requests per Dhaka calendar month (each chat, speech-to-text or text-to-speech request counts as one), and an approved workspace is capped by its plan. The AI is a staff practice aid; it never decides amounts, commitments, disputes or payments.</li>
        <li>bKash on the public sample workspace is sandbox-only with sample data — no real money moves there. Real bKash payments need a merchant arrangement and an approved workspace.</li>
        <li>Pricing has not been set. Nobody is charged during the pilot; any price will be agreed in writing before it applies.</li>
        <li>The DueMate team may suspend a workspace that breaks these terms. Suspension signs its users out; the records are kept.</li>
      </ul>

      <h2>Your responsibilities as a distributor</h2>
      <ul>
        <li>Enter only real invoices you are entitled to collect, and correct mistakes promptly.</li>
        <li>Have a lawful reason to store each retailer&apos;s details, and tell retailers you use DueMate.</li>
        <li>Respect a retailer&apos;s refusal, dispute or request for a person. DueMate pauses collection when they do; do not work around it. An opt-out survives a phone-number correction, and staff-started contact stays inside the workspace contact window (default 09:00–20:00 Bangladesh time).</li>
        <li>If you enable the partner API or webhooks, you are responsible for the partner system you authorise. It receives invoice ids, numbers, amounts, due dates and status for your workspace only — never shop names or phone numbers — and it cannot change your ledger.</li>
        <li>Dispute evidence you or a retailer upload (notes and photos) becomes part of the dispute record; only attach what the dispute needs.</li>
        <li>Never use DueMate to threaten, shame or pressure a retailer, or to contact someone who is not the debtor.</li>
        <li>Keep passwords private. You are responsible for your staff accounts; disable accounts that should no longer have access.</li>
      </ul>

      <h2>What a commitment means</h2>
      <p>
        A retailer&apos;s commitment is a promise to pay an amount by a date, confirmed by the retailer on their own link or recorded by staff in person with the retailer present.
        It is not a payment and does not reduce the balance. Cash reported by staff counts only after the owner confirms
        it; bKash payments count only after bKash confirms them. Amounts and dates are checked by fixed rules, not
        decided by the AI.
      </p>

      <h2>Records</h2>
      <p>
        Financial records and owner decisions are kept as an audit history and are not deleted when corrected; a
        correction is a new, recorded decision. See the <a className="font-semibold text-vault-gold hover:text-vault-goldsoft" href="/privacy">privacy page</a> for
        what is stored and where it goes.
      </p>
    </LegalPage>
  );
}
