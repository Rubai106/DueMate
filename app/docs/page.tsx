import { readFileSync } from "node:fs";
import { join } from "node:path";
import { getPool } from "@/lib/db";
import { getDocsSettings, docsVisible } from "@/lib/docs-settings";
import { aiAssistanceStatus } from "@/lib/integrations";
import Wordmark from "../Wordmark";
import DocsClient from "./DocsClient";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const metadata = {
  title: "DueMate — Live documentation",
  description: "Pitch deck, technical documentation and live status for DueMate trade-credit resolution.",
};

const version = (() => {
  try { return JSON.parse(readFileSync(join(process.cwd(), "package.json"), "utf8")).version as string; }
  catch { return "unknown"; }
})();

// Deliberately not an exact count: the suite grows with every fix
// batch, and an exact figure here goes stale (it read 1,180, the
// v0.24.0 total, after v0.25.0 shipped). At v0.26.0 the suite is
// 1,322 tests (1,321 pass in the local sandbox, where the SheetJS
// pin cannot be fetched; CI, which installs the pin, is green) and
// the nine browser journeys run 119 checks. "Over 1,300" is the
// honest floor; CI reports the exact total.
const TEST_COUNT = "over 1,300";

export default async function DocsPage() {
  const settings = await getDocsSettings();
  if (!docsVisible(settings)) {
    return (
      <div className="flex min-h-screen flex-col bg-surface font-body text-ink">
        <header className="px-5 py-6 sm:px-10"><Wordmark size="md" /></header>
        <main className="mx-auto flex w-full max-w-[34rem] flex-1 flex-col justify-center px-5 pb-28">
          <h1 className="text-[2rem] font-extrabold tracking-[-0.02em]">Not available</h1>
          <p className="mt-3 leading-relaxed text-muted">
            The DueMate documentation page is currently switched off or outside its scheduled window.
          </p>
          <a className="mt-6 inline-flex min-h-11 items-center self-start rounded-lg bg-accent px-5 text-sm font-semibold text-white hover:bg-accent-panel" href="/">Go to DueMate home</a>
        </main>
      </div>
    );
  }
  let database = "unreachable";
  const pool = getPool();
  try { await pool.query("SELECT 1"); database = "ok"; } catch { /* reported honestly */ }
  // The same derived AI status Settings and Practice show (v0.26.0):
  // "configured" alone would claim a rejected key works. Only the
  // state label is shown publicly, never the key or the fix text.
  const ai = await aiAssistanceStatus(
    database === "ok" ? (sql, params) => pool.query(sql, params as never[]) : null
  );
  const groqStatus = {
    active: "working",
    configured_untested: "configured, untested",
    auth_failed: "authentication failed — key needs replacing",
    error: "needs attention — last request failed",
    not_configured: "not configured",
  }[ai.state as string] ?? ai.state;
  return (
    <DocsClient live={{
      version,
      database,
      groqStatus,
      groqUsable: ai.usable,
      testCount: TEST_COUNT,
    }} />
  );
}
