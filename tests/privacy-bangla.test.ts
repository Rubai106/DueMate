// The shopkeeper's privacy summary is in Bangla and the shop's page opens it.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");

test("the Bangla summary states what is kept, where, for how long, and how to stop or object", () => {
  const page = read("app/privacy/page.tsx");
  const bangla = page.slice(page.indexOf('<section lang="bn" id="bn"'), page.indexOf("</section>"));
  assert.ok(bangla.length > 500);
  assert.match(bangla, /\{CALL_RETENTION_DAYS\.toLocaleString\("bn-BD"\)\} দিন/, "the days come from the retention rule itself");
  for (const words of ["ফোন নম্বর", "বাংলাদেশের বাইরে", "Groq", "অনুমতি তুলে নিন", "আপত্তি জানান", "কোনো আইনজীবী"]) assert.ok(bangla.includes(words), words);
  assert.match(page, /outside Bangladesh/, "the English page says where data is hosted too");
});

test("the Bangla shop page links straight to it, and no longer says it is in English", () => {
  const page = read("app/retailer/page.tsx");
  assert.match(page, /lang==="bn" \? "\/privacy#bn" : "\/privacy"/);
  assert.doesNotMatch(page, /ইংরেজিতে\)/);
});
