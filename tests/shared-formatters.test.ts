// Date and amount formatters are made once and reused (they are the same for
// every bill). These are the older, slower ways written out: every result must
// stay the same.
import test from "node:test";
import assert from "node:assert/strict";
import { formatDateBD, formatDateLongBD, dhakaTodayISO, dhakaDateOf } from "../lib/dates.ts";
import { dhakaMinutesOf } from "../lib/contact-window.ts";
import { formatTaka, formatCount } from "../lib/format.ts";

test("dates read exactly as before, in English and Bangla", () => {
  for (let i = 0; i < 800; i++) {
    const iso = new Date(Date.UTC(2025, 0, 1) + i * 864e5).toISOString().slice(0, 10), d = new Date(iso + "T00:00:00Z");
    for (const [lang, locale] of [["en", "en-GB"], ["bn", "bn-BD"]] as const) {
      assert.equal(formatDateBD(iso, lang), d.toLocaleDateString(locale, { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }));
      assert.equal(formatDateLongBD(iso, lang), d.toLocaleDateString(locale, { weekday: "long", day: "numeric", month: "long", year: "numeric", timeZone: "UTC" }));
    }
  }
  assert.equal(formatDateBD("not a date"), "not a date");
});

test("the Dhaka day and minute are right at every hour, midnight included", () => {
  for (let i = 0; i < 24 * 60 * 3; i += 7) {
    const now = new Date(Date.UTC(2026, 11, 30) + i * 60000), dhaka = new Date(now.getTime() + 6 * 3600e3);
    assert.equal(dhakaMinutesOf(now), dhaka.getUTCHours() * 60 + dhaka.getUTCMinutes());
    assert.equal(dhakaTodayISO(now), dhaka.toISOString().slice(0, 10)); assert.equal(dhakaDateOf(now), dhaka.toISOString().slice(0, 10));
  }
});

test("amounts keep the lakh and crore grouping", () => {
  for (const n of [0, 1, -1, 999, 1000, 99999, 100000, 1234567, 10000000, -2500000, 12.4, 12.5, NaN, Infinity]) {
    const old = Math.round(Number.isFinite(n) ? n : 0).toLocaleString("en-IN");
    assert.equal(formatTaka(n), "৳" + old); assert.equal(formatCount(n), old);
  }
  assert.equal(formatTaka(1234567), "৳12,34,567");
});
