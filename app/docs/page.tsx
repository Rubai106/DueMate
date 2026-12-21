import { readFileSync } from "node:fs";
import { join } from "node:path";
import { getPool } from "@/lib/db";
import { getDocsSettings, docsVisible } from "@/lib/docs-settings";
import { aiAssistanceStatus } from "@/lib/integrations";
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
      <main className="mx-auto max-w-xl px-5 pb-24 pt-24 text-center">
        <h1 className="text-3xl font-black text-[#0d3b2d]">Not available</h1>
        <p className="mt-3 text-[15px] text-[#5c5546]">
          The DueMate documentation page is currently switched off or outside its
          scheduled window. The product itself is at <a className="font-semibold text-[#136a4f]" href="/">the homepage</a>.
        </p>
      </main>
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
