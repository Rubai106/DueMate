// A khata page read from a photo: the plain rules. What the AI wrote down is
// taken apart, sums are done by code, and names come out without the marks
// around them.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { cleanShopName, khataBillNumber, khataDate, khataMoney, nearShops, pageSum, parseKhataText, rowSums } from "../lib/khata.ts";
import { draftFromLine, tsvLines } from "../lib/khata-lines.ts";

const PAGE = `ROWS|5
BALANCE|6000|2000|1650|5000|8200
PAID|2=500|4=1000
BAKI|6000|2500|1650|6000|8200
SHOP|Rahim Store|Jamal Store|Mayer Doa Store|Janata Traders|Bhai Bhai Store
DATE|18/12/26|19/12/26|20/12/26|21/12/26|22/12/26
TOTAL|22850
TITLE|খাতা — বাকি হিসাব|December 2026
NOTE|Total baki|Total baki = 22850 taka
NOTE|Rahim|- Rahim - Friday te dibe
NOTE|Jamal|- Jamal - 250 taka niye kotha ache`;
const names = ["Rahim Store", "Jamal Store", "Mayer Doa Store", "Janata Traders", "Bhai Bhai Store"];

test("a whole page: rows, sums, total and notes", () => {
  const p = parseKhataText(PAGE);
  assert.deepEqual(p.rows.map((r) => [r.date, r.shop, r.baki, r.paid, r.balance]), [
    ["2026-12-18", "Rahim Store", 6000, null, 6000], ["2026-12-19", "Jamal Store", 2500, 500, 2000], ["2026-12-20", "Mayer Doa Store", 1650, null, 1650],
    ["2026-12-21", "Janata Traders", 6000, 1000, 5000], ["2026-12-22", "Bhai Bhai Store", 8200, null, 8200]]);
  assert.ok(p.rows.every((r) => r.unsure.length === 0));
  assert.ok(rowSums(p.rows).every((s) => s.state === "adds_up"));
  assert.equal(pageSum(p.rows, p.total).state, "matches");
  assert.deepEqual(p.notes, [{ name: "Rahim", text: "Friday te dibe", row: 0 }, { name: "Jamal", text: "250 taka niye kotha ache", row: 1 }], "the total is not a note");
});

test("columns separated by commas or line breaks read the same", () => {
  const rows = parseKhataText(PAGE).rows;
  const commas = PAGE.split("\n").map((l) => (/^(BALANCE|PAID|BAKI|SHOP|DATE)/.test(l) ? l.replace("|", "\u0000").replaceAll("|", ", ").replace("\u0000", "|") : l)).join("\n");
  assert.deepEqual(parseKhataText(commas).rows, rows);
  const breaks = PAGE.split("\n").map((l) => (/^(BALANCE|PAID|BAKI|SHOP|DATE)/.test(l) ? l.replace("|", "\u0000").replaceAll("|", "\n").replace("\u0000", "|") : l)).join("\n");
  assert.deepEqual(parseKhataText(breaks).rows, rows);
  const one = parseKhataText("ROWS|1\nBALANCE|6,000\nBAKI|6,000\nSHOP|Rahim Store, Savar\nDATE|18/12/26");
  assert.deepEqual([one.rows.length, one.rows[0].baki, one.rows[0].shop], [1, 6000, "Rahim Store, Savar"], "a comma inside one cell stays");
});

test("a wrong sum or a misread digit shows, and is never tidied away", () => {
  const p = parseKhataText(PAGE.replace("6000|2000|1650", "6000|2200|1650"));
  assert.equal(p.rows[1].balance, 2200);
  assert.equal(rowSums(p.rows)[1].state, "differs");
  assert.equal(pageSum(parseKhataText(PAGE.replace("TOTAL|22850", "TOTAL|22950")).rows, 22950).state, "differs");
});

test("a skipped cell marks every row, because money may sit on the neighbour", () => {
  const p = parseKhataText(PAGE.replace("|Mayer Doa Store", ""));
  assert.ok(p.rows.length > 0 && p.rows.every((r) => r.unsure.includes("lines")));
});

test("a page about one shop: goods become notes, the shop is asked for", () => {
  const p = parseKhataText("ROWS|3\nBALANCE|4200|3000|6500\nPAID|2=1200\nBAKI|4200|-|3500\nONE|Karim Traders\nSHOP|Soap, oil|Cash|Rice memo 114\nDATE|2/12/26|7/12/26|11/12/26");
  assert.equal(p.oneShop, "Karim Traders");
  assert.deepEqual(p.rows.map((r) => r.shop), ["", "", ""]);
  assert.deepEqual(p.notes.map((n) => [n.text, n.row]), [["Soap, oil", 0], ["Rice memo 114", 2]]);
});

test("names lose the marks around them and nothing else", () => {
  for (const [raw, want] of [["| Rahim Store |", "Rahim Store"], ["3) Jamal Store —", "Jamal Store"], ["• রহিম স্টোর।", "রহিম স্টোর"], ["[Mayer Doa Store]", "Mayer Doa Store"], ["M/S Karim & Sons", "M/S Karim & Sons"], ["7 Star Store", "7 Star Store"], ["Alam Store (Savar)", "Alam Store (Savar)"], ["|—", ""]])
    assert.equal(cleanShopName(raw), want);
});

test("money and dates: plain values only, the rest is 'not sure'", () => {
  assert.deepEqual([khataMoney("৬,৭৮৯").value, khataMoney("71,250/-").value, khataMoney("-").value, khataMoney("60O0"), khataMoney("6000?")],
    [6789, 71250, null, { value: null, unsure: true }, { value: 6000, unsure: true }]);
  assert.deepEqual([khataDate("১৮/১২/২৬"), khataDate("31/2/26"), khataDate("18", "December 2026"), khataDate("18/12"), khataDate("18/12", "Khata 2026")], ["2026-12-18", "", "2026-12-18", "", "2026-12-18"]);
});

test("a shop already in the list is asked about, in either script", () => {
  const list = [...names, "Karim Traders", "Alam Store"];
  for (const [bn, en] of [["রহিম স্টোর", "Rahim Store"], ["মায়ের দোয়া স্টোর", "Mayer Doa Store"], ["ভাই ভাই স্টোর", "Bhai Bhai Store"], ["জনতা ট্রেডার্স", "Janata Traders"]]) {
    assert.deepEqual(nearShops(bn, list), [en]);
    assert.deepEqual(nearShops(en, [bn, "করিম স্টোর"]), [bn]);
  }
  assert.deepEqual(nearShops("হাসান স্টোর", list), []);
  assert.deepEqual(nearShops("Rahim Store", list), [], "an exact name asks nothing");
  assert.ok(!nearShops("Karim Store", ["Rahim Store"]).length, "Karim is not Rahim");
});

test("the same line gives the same bill number, so a second photo adds nothing", () => {
  assert.equal(khataBillNumber("2026-12-18", "Rahim Store", 6000), khataBillNumber("2026-12-18", " rahim  store ", 6000));
  assert.notEqual(khataBillNumber("2026-12-18", "Rahim Store", 6000), khataBillNumber("2026-12-18", "Rahim Store", 6100));
});

test("our own reader: clean names from a real page's words, and never a wrong shop", () => {
  const lines = tsvLines(readFileSync(new URL("./fixtures/khata-page.tsv", import.meta.url), "utf8"));
  const drafts = lines.map((l) => draftFromLine(l, ["Karim Traders", "Rahim Store"])).filter((d) => d !== null);
  assert.deepEqual(drafts.map((d) => d.shopName), ["Rahim Store", "Jamal", "Mayer Doa Store", "Janata Traders", "Bhai Bhai Store"]);
  assert.ok(drafts.every((d) => d.uncertain), "handwriting is always checked by a person");
});

test("what the review found: ditto marks, motor shops, doubtful bill numbers, New Year, notes on payment lines", () => {
  assert.deepEqual(["ঐ", "do", "Ditto"].map(cleanShopName), ["", "", ""]);
  const p = parseKhataText("ROWS|2\nBALANCE|500|700\nBAKI|500|700\nSHOP|মোটর হাউস|Doa Store\nBILLNO|1=1?7\nDATE|2/1|30/12\nTITLE|Khata|December 2026");
  assert.deepEqual(p.rows.map((r) => r.shop), ["মোটর হাউস", "Doa Store"], "a motor shop is not a total line");
  assert.deepEqual(p.rows.map((r) => r.unsure), [["date", "billNo"], []], "January under a December heading is asked about");
  const over = parseKhataText("ROWS|1\nBAKI|500\nSHOP|Alam Store\nDATE|2/1\nTITLE|December 2026 - January 2027");
  assert.ok(over.rows[0].unsure.includes("date"));
  const n = parseKhataText("ROWS|2\nPAID|2=500\nBAKI|2000|-\nSHOP|Rahim Store|Rahim Store\nDATE|1/12/26|5/12/26\nNOTE|Rahim|baki Sunday dibe");
  assert.equal(n.notes[0].row, 0, "the note goes to the bill, not to the payment line");
});
