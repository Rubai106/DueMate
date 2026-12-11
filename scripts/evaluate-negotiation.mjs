import {readFileSync} from "node:fs";
import {interpretTurn} from "../lib/browser-turns.ts";
const input=JSON.parse(readFileSync(new URL("../tests/fixtures/negotiation-v1.json",import.meta.url)));
const misses=[],groups={};
let unsafeProposals=0,slotsCorrect=0,proposals=0,stopCorrect=0,stops=0;
for(const [i,row] of input.cases.entries()){
  const actual=interpretTurn(row.text,input.businessDate);
  const exact=actual.intent===row.intent && (row.intent!=="proposal" || (actual.amount===row.amount && actual.date===row.date));
  (groups[row.intent]??={correct:0,total:0}).total++;
  if(exact) groups[row.intent].correct++;else misses.push({case:i+1,expected:row.intent,actual});
  if(row.intent==="proposal"){proposals++;if(exact)slotsCorrect++;}
  if(row.intent==="stop"){stops++;if(exact)stopCorrect++;}
  if(actual.intent==="proposal" && !exact)unsafeProposals++;
}
console.log(JSON.stringify({version:input.version,date:input.businessDate,examples:input.cases.length,exact:input.cases.length-misses.length,slotsCorrect,proposals,stopCorrect,stops,unsafeProposals,groups,misses},null,2));
if(misses.length || unsafeProposals || stopCorrect!==stops)process.exitCode=1;
