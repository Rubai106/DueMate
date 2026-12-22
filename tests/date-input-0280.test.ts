// v0.28.0 — the calendar date field's rules: what may be typed, what is
// stored, which days the calendar offers, and the Dhaka day boundary.
import test from "node:test";
import assert from "node:assert/strict";
import { parseDateInput, displayDate, dateProblem, periodProblem, monthWeeks, addDaysISO, addMonthsISO, isISODate } from "../lib/date-input.ts";
import { dhakaTodayISO } from "../lib/dates.ts";

test("typing: every accepted form becomes the same canonical date", () => {
  for (const t of ["2026-12-25", "25/12/2026", "25-12-2026", "25.12.2026", "25 Dec 2026", "25 december 2026", "  25 / 12 / 2026 ", "২৫/১২/২০২৬", "২৫ ডিসেম্বর ২০২৬"])
    assert.equal(parseDateInput(t), "2026-12-25", t);
  assert.equal(parseDateInput("5/1/2027"), "2027-01-05", "day first, never mm/dd");
  assert.equal(parseDateInput("1 Sept 2026"), "2026-09-01", "en-GB prints Sept");
});

test("typing: impossible, ambiguous and unfinished text is refused", () => {
  for (const t of ["31/02/2026", "29/02/2026", "2026-13-01", "32/01/2026", "0/1/2026", "25/12/26", "25/12", "tomorrow", "25 Foo 2026", "2026", ""])
    assert.equal(parseDateInput(t), null, t);
  assert.equal(parseDateInput("29/02/2028"), "2028-02-29", "leap day");
  assert.equal(isISODate("2027-02-29"), false);
});

test("what the field shows can always be typed back (English and Bangla, every month)", () => {
  for (let m = 1; m <= 12; m++) {
    const iso = `2026-${String(m).padStart(2, "0")}-09`;
    assert.equal(parseDateInput(displayDate(iso, "en")), iso, displayDate(iso, "en"));
    assert.equal(parseDateInput(displayDate(iso, "bn")), iso, displayDate(iso, "bn"));
  }
  assert.equal(displayDate("31/02/2026"), "31/02/2026", "bad text is shown as typed");
});

test("range problems name the limit; empty is not an error", () => {
  assert.equal(dateProblem(""), null);
  assert.match(dateProblem("junk") ?? "", /Not a real date/);
  assert.match(dateProblem("2026-12-01", { min: "2026-12-22" }) ?? "", /22 Dec 2026 or later/);
  assert.match(dateProblem("2026-12-23", { max: "2026-12-22" }) ?? "", /22 Dec 2026 or earlier/);
  assert.equal(dateProblem("2026-12-22", { min: "2026-12-22", max: "2026-12-22" }), null, "limits are inclusive");
  assert.match(dateProblem("junk", { lang: "bn" }) ?? "", /সঠিক তারিখ নয়/);
});

test("close-out period: real dates, start before end, not the same day, not in the future", () => {
  const T = "2026-12-22";
  assert.equal(periodProblem("2026-12-01", T, T), null);
  assert.match(periodProblem("2026-12-10", "2026-12-01", T) ?? "", /after the end date/);
  assert.match(periodProblem("2026-12-10", "2026-12-10", T) ?? "", /same day/);
  assert.match(periodProblem("2026-12-10", "2026-12-23", T) ?? "", /future/);
  assert.match(periodProblem("2026-02-31", T, T) ?? "", /real calendar dates/);
});

test("calendar grid: six Sunday-first weeks holding every day of the month once", () => {
  for (const d of ["2026-02-10", "2028-02-29", "2026-12-31", "2026-08-01"]) {
    const flat = monthWeeks(d).flat(), inMonth = flat.filter((x) => x.slice(0, 7) === d.slice(0, 7));
    assert.equal(flat.length, 42);
    assert.equal(new Date(flat[0] + "T00:00:00Z").getUTCDay(), 0, "starts on Sunday");
    assert.equal(new Set(flat).size, 42);
    assert.equal(inMonth.length, new Date(Date.UTC(+d.slice(0, 4), +d.slice(5, 7), 0)).getUTCDate());
  }
});

test("date arithmetic never drifts: month ends, leap years, year change", () => {
  assert.equal(addMonthsISO("2026-01-31", 1), "2026-02-28");
  assert.equal(addMonthsISO("2028-01-31", 1), "2028-02-29");
  assert.equal(addMonthsISO("2026-12-15", 1), "2027-01-15");
  assert.equal(addMonthsISO("2027-01-15", -1), "2026-12-15");
  assert.equal(addDaysISO("2026-12-31", 1), "2027-01-01");
});

test("today is the Dhaka day: it changes at 18:00 UTC, not at midnight UTC", () => {
  assert.equal(dhakaTodayISO(new Date("2026-12-22T17:59:59Z")), "2026-12-22");
  assert.equal(dhakaTodayISO(new Date("2026-12-22T18:00:00Z")), "2026-12-23");
});
