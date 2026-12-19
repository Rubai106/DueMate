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

// Test count is a release fact, updated with each release alongside
// README/CHANGELOG (suite total after this release's new tests).
const TEST_COUNT = "1,171";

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
