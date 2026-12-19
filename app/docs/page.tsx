import { readFileSync } from "node:fs";
import { join } from "node:path";
import { getPool } from "@/lib/db";
import { getDocsSettings, docsVisible } from "@/lib/docs-settings";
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
// v0.24.0 total, after v0.25.0 shipped). "Over 1,100" is supported
// by the test files in the repo; CI reports the exact total.
const TEST_COUNT = "over 1,100";

export default async function DocsPage() {
  const settings = await getDocsSettings();
  if (!docsVisible(settings)) {
    return (
      <main className="mx-auto max-w-xl px-5 pb-24 pt-24 text-center">
        <h1 className="text-3xl font-black text-[#123524]">Not available</h1>
        <p className="mt-3 text-[15px] text-[#5c5546]">
          The DueMate documentation page is currently switched off or outside its
          scheduled window. The product itself is at <a className="font-semibold text-[#17603c]" href="/">the homepage</a>.
        </p>
      </main>
    );
  }
  let database = "unreachable";
  try { await getPool().query("SELECT 1"); database = "ok"; } catch { /* reported honestly */ }
  return (
    <DocsClient live={{
      version,
      database,
      groqConfigured: Boolean(process.env.GROQ_API_KEY),
      testCount: TEST_COUNT,
    }} />
  );
}
