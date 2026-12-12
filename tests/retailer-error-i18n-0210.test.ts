// v0.21.0 §8.4: no raw English API error reaches the Bangla retailer page.
import {test} from "node:test";
import assert from "node:assert/strict";
import {retailerStrings,retailerError} from "../lib/retailer-i18n.ts";

const bn=retailerStrings("bn"),en=retailerStrings("en");
const known=["Historical payment under review","Review the current balance or open a dispute","Invoice is settled",
  "Invoice is closed or under review","Invoice not found","A reason is required","weeklyCap must be a non-negative whole taka amount",
  "Proposal expired or balance changed","something nobody anticipated",undefined,""];
test("every retailer error renders as Bangla on the Bangla page",()=>{
  for(const e of known){const line=retailerError(bn,e);assert.match(line,/[ঀ-৿]/,String(e));assert.doesNotMatch(line,/[A-Za-z]{4,}/,String(e));}
});
test("English page keeps the server message, with a fallback",()=>{
  assert.equal(retailerError(en,"Invoice is settled"),"Invoice is settled");
  assert.equal(retailerError(en,undefined,"Fallback"),"Fallback");
});
