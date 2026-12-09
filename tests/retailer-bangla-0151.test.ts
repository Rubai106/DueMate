// v0.15.1, Batch 4 — retailer page in Bangla (audit J-P1-13).
// The dictionary is the contract: both languages carry the same
// keys, the Bangla side is actually Bangla, amounts and dates are
// never translated (they are rendered by the page and only slotted
// in), and the page defaults to Bangla.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { setupTestSchema, teardownTestSchema } from "./pg-test-setup.mjs";
const { schema, db } = await setupTestSchema("retailer_bangla_0151");

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const readSrc = (p: string) => readFileSync(path.join(repoRoot, p), "utf8").replace(/\r\n/g, "\n");

const i18n = await import("../lib/retailer-i18n.ts");

const BANGLA = /[\u0980-\u09F2\u09F4-\u09FF]/;
// Note the gap: U+09F3 is ৳, the taka sign — it belongs to both
// languages (amounts render as ৳ + en-IN digits in Bangla too), so
// it is not evidence of Bangla prose and must not trip the check.
// Keys whose English value is a number, a code, or a URL — the same
// in both languages by design, so they carry no Bangla script.
const LANGUAGE_NEUTRAL = new Set(["invoicePlaceholder", "pastePlaceholder"]);

test("J-P1-13: en and bn carry exactly the same keys, all non-empty", () => {
  const en = i18n.RETAILER_STRINGS.en;
  const bn = i18n.RETAILER_STRINGS.bn;
  assert.deepEqual(
    Object.keys(bn).sort(),
    Object.keys(en).sort(),
    "a key in one language must exist in the other, or the toggle renders a blank",
  );
  for (const key of Object.keys(en)) {
    if (key === "disputeLabels") continue; // an object — checked below
    assert.equal(typeof en[key], "string", `${key} (en) must be a string`);
    assert.equal(typeof bn[key], "string", `${key} (bn) must be a string`);
    assert.ok(en[key].length > 0, `${key} (en) must not be empty`);
    assert.ok(bn[key].length > 0, `${key} (bn) must not be empty`);
  }
  assert.deepEqual(
    Object.keys(bn.disputeLabels).sort(),
    Object.keys(en.disputeLabels).sort(),
    "dispute categories must match across languages",
  );
  for (const key of Object.keys(en.disputeLabels)) {
    assert.ok(en.disputeLabels[key].length > 0, `dispute ${key} (en) must not be empty`);
    assert.ok(bn.disputeLabels[key].length > 0, `dispute ${key} (bn) must not be empty`);
  }
});

test("J-P1-13: the Bangla side is Bangla script, the English side is not", () => {
  const en = i18n.RETAILER_STRINGS.en;
  const bn = i18n.RETAILER_STRINGS.bn;
  for (const key of Object.keys(en)) {
    if (key === "disputeLabels" || LANGUAGE_NEUTRAL.has(key)) continue;
    assert.match(bn[key], BANGLA, `${key} (bn) must contain Bangla script`);
    assert.doesNotMatch(en[key], BANGLA, `${key} (en) must not contain Bangla script`);
  }
  for (const key of Object.keys(en.disputeLabels)) {
    assert.match(bn.disputeLabels[key], BANGLA, `dispute ${key} (bn) must contain Bangla script`);
  }
});

test("J-P1-13: amounts and dates are slots, never translated text", () => {
  // The dictionary must not format money or dates itself: the page
  // renders ৳ + en-IN digits and formatDateBD, and only slots the
  // result into the template. A template with a hardcoded amount or
  // date would show the wrong figure in the other language.
  const bn = i18n.RETAILER_STRINGS.bn;
  for (const key of ["payBody", "capBody", "capSuccess", "payAmountHint", "confirmButton", "payButton"]) {
    assert.match(bn[key], /\{\w+\}/, `${key} (bn) must carry its figure as a {slot}`);
  }
  assert.equal(bn.invoicePlaceholder, "INV-221", "invoice numbers are not translated");
});

test("J-P1-13: the language resolves from the cookie, defaulting to Bangla", () => {
  assert.equal(i18n.retailerLangFromCookie(null), "bn", "no cookie → Bangla");
  assert.equal(i18n.retailerLangFromCookie(""), "bn", "empty cookie header → Bangla");
  assert.equal(i18n.retailerLangFromCookie("duemate-retailer-lang=en"), "en", "en cookie → English");
  assert.equal(i18n.retailerLangFromCookie("duemate-retailer-lang=bn"), "bn", "bn cookie → Bangla");
  assert.equal(i18n.retailerLangFromCookie("duemate-retailer-lang=fr"), "bn", "an unknown value → Bangla, never stranded");
  assert.equal(
    i18n.retailerLangFromCookie("session=abc; duemate-retailer-lang=en; other=1"),
    "en",
    "the cookie is found among others",
  );
});

test("J-P1-13: fill() slots values and leaves unknown slots visible", () => {
  assert.equal(
    i18n.fill("Showing invoices for {shop}.", { shop: "Karim Traders" }),
    "Showing invoices for Karim Traders.",
  );
  assert.equal(
    i18n.fill("Cap: {cap} per week.", { cap: "৳50,000" }),
    "Cap: ৳50,000 per week.",
  );
  assert.match(i18n.fill("Cap: {cap}.", {}), /\{cap\}/, "a missing value stays visible, never silently blank");
});

test("J-P1-13: the retailer page reads the cookie and renders the dictionary", () => {
  const page = readSrc("app/retailer/page.tsx");
  assert.match(page, /retailerLangFromCookie\(cookieHeader\)/, "the page resolves the language from the cookie");
  assert.match(page, /retailerStrings\(lang\)/, "the page renders the dictionary for that language");
  assert.match(page, /<RetailerLanguageToggle lang=\{lang\} label=\{t\.toggleLabel\} \/>/, "the toggle sits on the page");
  // Amounts and dates still come from the page's own formatters.
  // (v0.16.0, P2 batch, audit J-P2-07: the local fmt() is now the shared
  // formatTaka() from lib/format.ts — same rendering, one formatter.)
  assert.match(page, /formatTaka\(inv\.amount\)/, "invoice amounts still render through formatTaka()");
  assert.match(page, /formatDateBD\(inv\.due_date\)/, "due dates still render through formatDateBD()");
  // Every action form gets the strings — no form left in hardcoded English.
  for (const form of ["WeeklyCapForm", "DeleteCallHistoryForm", "PayWithBkash", "ConfirmForm", "DisputeForm"]) {
    assert.match(page, new RegExp(`<${form}[\\s\\S]*?t=\\{t\\}`), `${form} receives the strings`);
  }
  assert.match(page, /<PasteLinkForm t=\{t\} \/>/, "the paste-a-link form receives the strings");
});

test("J-P1-13: the toggle writes the cookie and refreshes the server render", () => {
  const toggle = readSrc("app/retailer/RetailerLanguageToggle.tsx");
  // The cookie name lives in the shared constant, not as a literal
  // in this file — the toggle must import and use that constant.
  assert.match(toggle, /RETAILER_LANG_COOKIE/, "the toggle writes the language cookie");
  assert.match(toggle, /from "@\/lib\/retailer-i18n"/, "the cookie name comes from the shared module");
  assert.match(toggle, /path=\/retailer/, "the cookie is scoped to the retailer pages only");
  assert.match(toggle, /router\.refresh\(\)/, "switching re-renders the page from the server");
  assert.match(toggle, /aria-pressed/, "the active language is announced");
});

test("J-P1-13: the Bangla copy says plainly it is unverified", () => {
  const src = readSrc("lib/retailer-i18n.ts");
  assert.match(src, /UNVERIFIED BY A NATIVE SPEAKER/, "the dictionary must not present the Bangla copy as checked");
  assert.match(src, /treat every Bangla line as a draft/, "the draft status is stated, not implied");
});

test("J-P1-13: the action forms render from the dictionary, not hardcoded English", () => {
  const actions = readSrc("app/retailer/RetailerActions.tsx");
  for (const hard of [
    "Confirm this balance",
    "Something is wrong with this bill?",
    "Pay with bKash — from your own phone",
    "Your weekly promise cap — you set it",
    "Your call recordings — you can delete them",
  ]) {
    assert.ok(!actions.includes(hard), `RetailerActions must not hardcode "${hard}" — it comes from the dictionary`);
  }
  assert.match(actions, /t\.disputeLabels\[category\]/, "dispute categories come from the dictionary");
  assert.match(actions, /fill\(t\.confirmButton/, "the confirm button fills its amount from the dictionary template");
  const paste = readSrc("app/retailer/PasteLinkForm.tsx");
  assert.ok(!paste.includes("Already have a link?"), "the paste form must not hardcode its heading");
  assert.match(paste, /t\.pasteButton/, "the paste button label comes from the dictionary");
});
