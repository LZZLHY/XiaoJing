import assert from 'node:assert/strict';
import {evaluate,perform,parsePlan} from './engine.mjs';
assert.equal(await evaluate('return data.a.reduce((a,b)=>a+b,0)',{a:[10,20,30]}),'60');
assert.equal(await evaluate('return [typeof process,typeof require,typeof fetch,typeof XMLHttpRequest,typeof Deno,typeof WebSocket,typeof console]'),'["undefined","undefined","undefined","undefined","undefined","undefined","undefined"]');
await assert.rejects(evaluate('while(true){}',{},65),/timeout|failed/);
await assert.rejects(evaluate('return "z".repeat(70000000)'),/failed/);
assert.equal(await evaluate('globalThis.mySecret="token";return 6'),'6');
assert.equal(await evaluate('return typeof mySecret'),'"undefined"');
const events=[];
const output=await perform({prompt:'fixture',review:true,capabilities:['compute']},async q=>{
  events.push(q.type+':'+q.stage);assert.equal(q.type,'think');
  if(q.stage==='plan')return {answer:JSON.stringify({outline:'check',queries:[{tool:'private_data',query:'x'}],code:'return 41+1'})};
  if(q.stage==='draft'){assert.equal(q.context.evidence[0].result,'42');return {answer:'draft'}}
  assert.equal(q.draft,'draft');return {answer:'final'};
});
assert.equal(output,'final');assert.equal(events.length,3);assert.equal(parsePlan('not JSON').code,'');
console.log('PASS: computation, no host APIs, time, memory, fresh VM, scope, draft and review');
