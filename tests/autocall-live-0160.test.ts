// J-P2-08 — AutoCallLive: pause the poll when the tab is hidden;
// confirm a staff "Run now" (it spends the day's auto-call slot).
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { setupTestSchema, teardownTestSchema } from "./pg-test-setup.mjs";
const { schema, db } = await setupTestSchema("autocall_live_0160");

const readSrc = (p: string) => readFileSync(path.join(process.cwd(), p), "utf8").replace(/\r\n/g, "\n");

test("the live poll pauses while the tab is hidden and resumes when visible", () => {
  const src = readSrc("app/AutoCallLive.tsx");
  assert.match(src, /document\.addEventListener\("visibilitychange"/, "a visibilitychange listener exists");
  assert.match(src, /if \(document\.hidden\) \{\s*stop\(\);/, "hiding stops the poll");
  assert.match(src, /if \(!document\.hidden\) void refresh\(\);/, "the interval callback guards on document.hidden");
  assert.match(src, /clearInterval\(interval\)/, "stopping clears the interval");
  assert.match(src, /void refresh\(\);\s*start\(\);/, "returning to the tab refreshes and restarts the poll");
  assert.doesNotMatch(src, /setInterval\(\(\) => void refresh\(\), 5000\)/, "the old unconditional 5s poll is gone");
});

test("a staff Run now asks first — the slot is spent only on the second tap", () => {
  const src = readSrc("app/AutoCallLive.tsx");
  assert.match(src, /const \[confirmRun, setConfirmRun\] = useState\(false\)/, "a confirm state exists");
  assert.match(src, /onClick=\{\(\) => setConfirmRun\(true\)\}/, "Run now opens the confirm, it does not dial");
  assert.match(src, /spends today&apos;s auto-call slot/, "the confirm states the cost plainly");
  assert.match(src, /onClick=\{\(\) => void runNow\(\)\}/, "the tick runs only from the confirm button");
  assert.match(src, /onClick=\{\(\) => setConfirmRun\(false\)\}/, "Cancel closes the confirm without spending anything");
  assert.match(src, /setConfirmRun\(false\);\s*setTickMsg\(null\);/, "running the tick clears the confirm first");
});
