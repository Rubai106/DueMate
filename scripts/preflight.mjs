// Demo-day preflight (v0.15.0, Batch 4, audit J-P1-05): one command,
// one checklist. Run before every demo and before the video shoot —
// demo-day failures are currently discovered on stage, and this is
// what catches them first.
//
// Usage:
//   DATABASE_FILE=/path/to/demo.db node scripts/preflight.mjs [--url https://your-live-site]
//   DATABASE_FILE defaults to data/duemate.db, the same default the
//   app uses. The script only READS the database (the app's startup
//   migrations run on open, exactly as booting the app does).
//   --url overrides NEXT_PUBLIC_APP_URL for the live-site check.
//
// Exit code: 0 when nothing FAILs (WARN and SKIP do not fail the run),
// 1 when any check FAILs. Each FAIL prints the exact fix.
import { runPreflight } from "../lib/preflight.ts";

const args = process.argv.slice(2);
let publicUrl;
for (let i = 0; i < args.length; i++) {
  if (args[i] === "--url" && args[i + 1]) publicUrl = args[++i];
  else if (args[i] === "--help" || args[i] === "-h") {
    console.log(
      "Usage: DATABASE_FILE=/path/to/demo.db node scripts/preflight.mjs [--url https://your-live-site]",
    );
    process.exit(0);
  }
}

const result = await runPreflight({ publicUrl });
const mark = { pass: "PASS", fail: "FAIL", warn: "WARN", skip: "SKIP" };
for (const check of result.checks) {
  console.log(`[${mark[check.status]}] ${check.label}`);
  console.log(`       ${check.detail}`);
  if (check.fix) console.log(`       Fix: ${check.fix}`);
}
console.log(
  result.ok
    ? `\nPreflight: ${result.checks.filter((c) => c.status === "pass").length}/${result.checks.length} checks pass — ready to demo.`
    : `\nPreflight: ${result.checks.filter((c) => c.status === "fail").length} check(s) FAIL — fix them before the demo.`,
);
process.exit(result.ok ? 0 : 1);
