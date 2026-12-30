// Smoke test for a deployed kernel, with no native transports or personal data.
// No prompt is sent unless --model is explicitly specified.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {call,agents} from '../core/rpc.mjs';
import {model} from '../fish/gateway.mjs';
import {AgentRunner,workerHealth} from '../fish/runner.mjs';
import {openStore,Companion} from '../fish/pond.mjs';
import {front} from '../dsh/agent.mjs';
import {template} from '../fish/characters.mjs';
const status=await call('/panel/engine.sock','maintenance/status',{}),guest=await agents('status',{});
assert.equal(status.core.started,true);
assert.equal(status.dsh.runtime,'cordis');assert.equal(status.dsh.identity,'owner');assert.equal(guest.identity,'service');
assert.ok(await workerHealth());
assert.ok(!['/home/fish/.dsh','/profile','/identity','/var/run/docker.sock','/spaces'].some(p=>fs.existsSync(p)));
const st=openStore(':memory:'),synthetic='synthetic-no-private-state';
const online=process.argv.includes('--model');
const ask=online?model:async request=>{
  const step=request.agent?.step?.stage;
  if(step==='plan')return {reply:JSON.stringify({outline:'合计',queries:[],code:'return 17+23+50;'})};
  if(step==='draft'){assert.match(request.text,/90/);return {reply:'合计为 90。'}}
  if(step==='review')return {reply:'合计为 90。'};
  return {reply:'海风'};
};
const ai=new Companion(st,ask);
st.remember(synthetic,'测试偏好是海风');
assert.match(await ai.answer(synthetic,'查看记忆'),/海风/);
const answer=await ai.answer(synthetic,'只回复两个字「海风」。');assert.match(answer,/海风/);
if(online){
  const publicReply=await model(front(template('harbor','小鲸'),{channel:'group',scene:'direct'},{当前发言:'只回答「白云」。'}));
  assert.match(publicReply.reply,/白云/);
  await assert.rejects(model(front(template('harbor','小鲸'),{channel:'tenant'},{},'仅做隔离检查')));
}
const runner=new AgentRunner(st,ask,ai.desk);
let computed=false;
const result=await runner.run({origin:'panel',prompt:'请在沙箱里计算 17、23、50 的总和。使用 JavaScript return 17+23+50。只报告合计。',owner:synthetic,review:true,caps:['compute']},
  {signal:AbortSignal.timeout(250000),stillAllowed:()=>true,progress:(_stage,data)=>{if(data?.computed)computed=true}});
assert.equal(computed,true);assert.match(result.output,/90/);assert.equal(result.modelCalls,3);
st.close();
console.log(JSON.stringify({agentRuntime:status.dsh.runtime,ownerSignedIn:status.dsh.connected,independent:guest.identity==='service',
 serviceSignedIn:guest.connected,mode:online?'live-model':'fixture-model',privateFlow:true,groupFlow:online,taskPasses:result.modelCalls,
 sandboxComputed:computed,outputVerified:true,productionMessages:0}));
