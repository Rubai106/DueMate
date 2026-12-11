import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
const read=(name:string)=>readFileSync(new URL("../CONGRESS/"+name,import.meta.url),"utf8");
test("summary describes the opted-in identity and qualifies field evidence",()=>{
 const s=read("one-page-summary.md");assert.match(s,/Equal phone numbers confer no authority/);assert.match(s,/no measured customer recovery/);assert.doesNotMatch(s,/77%|ranked #/);
});
test("leader checklist preserves the portal provenance and timing",()=>{
 const s=read("leader-checklist.md");for(const term of ["8 December","24 December","07:15","09:00","7–15 December","leader","Asia/Dhaka"])assert.ok(s.includes(term),term);
});
test("video and stage plans distinguish their purpose and stop at three minutes",()=>{
 assert.match(read("demo-video-plan.md"),/separate live presentation/);assert.match(read("pitch-rehearsal.md"),/Finish by 3:00/);
});
test("refusal script distinguishes amount, capacity and retailer hold",()=>{
 const s=read("lock-refusal-demo.md");for(const term of ["INV-225","STAGE-250","HTTP 400","HTTP 409","HTTP 201","26 December","RETAILER_HOLD"])assert.ok(s.includes(term),term);
});
