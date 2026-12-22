// v0.28.0 — the test-only contact clock must be impossible to use on a real
// deployment: ignored by the rule AND refused at production boot. Also the
// "Any time" wording for an unrestricted window.
import test from "node:test";
import assert from "node:assert/strict";
import { testContactMinutes, windowLabel, insideWindow, resolveContactWindow } from "../lib/contact-window.ts";
import { validateEnvironment } from "../lib/env-check.ts";

const demo = { DUEMATE_TEST_CONTACT_TIME: "12:00", DUEMATE_DEMO_DATASET: "true", DATABASE_URL: "postgres://u:p@127.0.0.1:5432/x_demo" };
const boot = (e: Record<string, string | undefined>) => validateEnvironment({ NODE_ENV: "production", ...e } as NodeJS.ProcessEnv).errors.filter((m) => m.includes("DUEMATE_TEST_CONTACT_TIME"));

test("honoured only on a local disposable *_demo sample deployment", () => {
  assert.equal(testContactMinutes(demo), 720);
  assert.equal(boot(demo).length, 0);
  for (const bad of [
    { DUEMATE_DEMO_DATASET: undefined }, { DUEMATE_DEMO_DATASET: "false" },
    { DATABASE_URL: "postgres://u:p@127.0.0.1:5432/duemate" },
    { DATABASE_URL: "postgres://u:p@ep-x.aws.neon.tech/duemate_demo" },
    { DATABASE_URL: "" }, { DUEMATE_TEST_CONTACT_TIME: "25:00" },
  ]) {
    assert.equal(testContactMinutes({ ...demo, ...bad }), null, JSON.stringify(bad));
    assert.equal(boot({ ...demo, ...bad }).length, 1, `boot refuses ${JSON.stringify(bad)}`);
  }
});

test("without the variable the rule uses the real Dhaka time", () => {
  assert.equal(testContactMinutes({ ...demo, DUEMATE_TEST_CONTACT_TIME: undefined }), null);
  const w = { openMin: 540, closeMin: 1200, source: "default" as const };
  assert.equal(insideWindow(w, new Date("2026-12-22T03:00:00Z")), true, "09:00 Dhaka");
  assert.equal(insideWindow(w, new Date("2026-12-22T14:00:00Z")), false, "20:00 Dhaka");
});

test("an unrestricted window reads 'Any time', never 00:00–00:00", () => {
  assert.equal(windowLabel(resolveContactWindow(null, { CALL_HOURS_START: "00:00", CALL_HOURS_END: "00:00" })), "Any time");
  assert.equal(windowLabel(resolveContactWindow(null, {})), "09:00–20:00");
});
