// v0.21.0 §9.2: the held-out evaluator classifies outcomes per class and
// refuses sets without provenance. The tiny inline set below tests the
// EVALUATOR only; it is not an accuracy measurement.
import {test} from "node:test";
import assert from "node:assert/strict";
import {evaluate} from "../scripts/evaluate-heldout.mjs";
const meta={origin:"evaluator unit test",inputKind:"synthetic",preparedBy:"test",preparedIndependently:true,preparedOn:"2026-12-12",businessDate:"2026-12-12"};
test("refuses a set without provenance or independence",()=>{
  assert.throws(()=>evaluate({cases:[]}),/provenance/);
  assert.throws(()=>evaluate({...meta,preparedIndependently:false,cases:[]}),/independently/);
});
test("classifies outcomes per class",()=>{
  const r=evaluate({...meta,cases:[
    {text:"I can pay Tk 500 on 2026-12-14",intent:"proposal",amount:500,date:"2026-12-14"},
    {text:"I can pay Tk 500 on 2026-12-14",intent:"proposal",amount:600,date:"2026-12-14"},
    {text:"I can pay Tk 500 on 2026-12-14",intent:"clarify"},
    {text:"stop calling me",intent:"stop"},
    {text:"wrong number",intent:"identity"},
  ]});
  assert.equal(r.classes.correct_proposal,1);assert.equal(r.classes.incorrect_amount,1);
  assert.equal(r.classes.unsafe_acceptance,1);assert.equal(r.classes.correct_refusal,1);assert.equal(r.classes.correct_escalation,1);
  assert.equal(r.failures.length,2);
});
