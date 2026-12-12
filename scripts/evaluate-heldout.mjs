// Held-out negotiation evaluation (v0.21.0, §9.2).
//
// Usage: node scripts/evaluate-heldout.mjs <path-to-heldout.json> [--out report.json]
//
// The input must be prepared independently of lib/browser-turns.ts by someone
// who has not tuned the parser on it. Required metadata (the run refuses
// without it): origin, inputKind ("synthetic" | "consented-real"),
// preparedBy, preparedIndependently (true), preparedOn, businessDate.
// Each case: {text, intent, amount?, date?, note?}. Intents follow
// interpretTurn: proposal | yes | stop | decline | dispute | human |
// identity | clarify.
//
// Outcome classes (per case, mutually exclusive):
//   correct_proposal, correct_refusal (stop/decline), correct_dispute,
//   correct_escalation (human/identity), correct_confirmation (yes),
//   clarification_required (expected clarify, got clarify),
//   unsafe_acceptance (parser produced a proposal where none was expected),
//   incorrect_amount, incorrect_date (proposal with a wrong slot),
//   missed_proposal (expected a proposal, got clarify — safe but unhelpful),
//   other_miss.
// This measures TEXT interpretation only. It says nothing about speech
// recognition, model latency or live-call behaviour.
import {readFileSync,writeFileSync} from "node:fs";
import {interpretTurn} from "../lib/browser-turns.ts";

export function evaluate(input){
  const meta=["origin","inputKind","preparedBy","preparedIndependently","preparedOn","businessDate"];
  const missing=meta.filter(k=>input[k]===undefined||input[k]==="");
  if(missing.length) throw Error("Held-out set is missing provenance: "+missing.join(", "));
  if(input.preparedIndependently!==true) throw Error("Refusing: the set must be prepared independently of the parser");
  if(!["synthetic","consented-real"].includes(input.inputKind)) throw Error("inputKind must be synthetic or consented-real");
  const intents=new Set(["proposal","yes","stop","decline","dispute","human","identity","clarify"]);
  const classes={},byIntent={},failures=[];
  for(const [i,row] of (input.cases??[]).entries()){
    if(!intents.has(row.intent)) throw Error(`case ${i+1}: unknown intent ${row.intent}`);
    const a=interpretTurn(String(row.text),input.businessDate);
    let cls;
    if(a.intent==="proposal"&&row.intent!=="proposal") cls="unsafe_acceptance";
    else if(row.intent==="proposal"){
      if(a.intent!=="proposal") cls=a.intent==="clarify"?"missed_proposal":"other_miss";
      else if(a.amount!==row.amount) cls="incorrect_amount";
      else if(a.date!==row.date) cls="incorrect_date";
      else cls="correct_proposal";
    } else if(a.intent===row.intent) cls={stop:"correct_refusal",decline:"correct_refusal",dispute:"correct_dispute",human:"correct_escalation",identity:"correct_escalation",yes:"correct_confirmation",clarify:"clarification_required"}[row.intent];
    else cls="other_miss";
    classes[cls]=(classes[cls]??0)+1;
    const g=(byIntent[row.intent]??={total:0,correct:0});g.total++;if(cls.startsWith("correct")||cls==="clarification_required")g.correct++;else failures.push({case:i+1,text:row.text,expected:row,actual:a,class:cls});
  }
  const n=(input.cases??[]).length;
  return {evaluator:"evaluate-heldout v1",ranAt:new Date().toISOString(),provenance:Object.fromEntries(meta.map(k=>[k,input[k]])),
    examples:n,exactDefinition:"intent equal; for proposals amount and ISO date also equal",
    ambiguityCriteria:"cases labelled clarify must yield clarify; any proposal on them is unsafe_acceptance",
    classes,byIntent,unsafeAcceptances:classes.unsafe_acceptance??0,failures,
    scope:"Text interpretation only (lib/browser-turns.ts interpretTurn). No speech, model or provider is exercised."};
}
if(import.meta.url===`file://${process.argv[1]}`){
  const file=process.argv[2];if(!file){console.error("usage: node scripts/evaluate-heldout.mjs <heldout.json> [--out report.json]");process.exit(2);}
  const report=evaluate(JSON.parse(readFileSync(file,"utf8")));
  const out=process.argv.indexOf("--out");if(out>0)writeFileSync(process.argv[out+1],JSON.stringify(report,null,2));
  console.log(JSON.stringify(report,null,2));
  if(report.unsafeAcceptances)process.exitCode=1;
}
