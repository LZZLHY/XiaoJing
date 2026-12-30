// DSH owns provider credentials and provider replay data. Only typed requests,
// public reply text and validated tool calls cross the private Unix socket.
import {resolveTask} from './agent.mjs';
import http from 'node:http';
import fs from 'node:fs';
import { randomUUID } from 'node:crypto';
export const name = 'fish-chat';
export const inject = ['llm'];
const provider = 'deepseek-account';
const pending=new Map();
const validTool=s=>s&&/^fish_[a-z_]{2,38}$/.test(s.name)&&typeof s.description==='string'
  &&s.description.length<=450&&s.parameters?.type==='object'&&s.parameters.additionalProperties===false;
export async function callModel(llm, input, signal, sdk) {
  const now=Date.now();
  for(const [key,v] of pending)if(v.until<=now)pending.delete(key);
  if(input.action==='resume'){
    const state=pending.get(input.ticket);
    pending.delete(input.ticket);
    if(!state||!sdk||!Array.isArray(input.results)||input.results.length!==state.calls.length)throw Error('input');
    const messages=state.calls.map((call,index)=>{
      const result=input.results[index];
      if(result.id!==call.id||typeof result.text!=='string'||result.text.length>4800)throw Error('input');
      return sdk.createToolResultMessage({callId:call.id,isError:!!result.error,content:[{type:'text',text:result.text}]});
    });
    return complete(llm,{...state.request,messages:[...state.request.messages,state.assistant,...messages]},signal,sdk,false);
  }
  if (!llm.listProviders().some(p => p.id === provider)) throw Error('provider');
  const models = (await llm.listModels(provider)).map(x => x.id);
  const model = models.find(id => id === 'deepseek-flash') ?? models.find(id => /flash/i.test(id)) ?? models[0];
  if (input.action === 'status') return {connected:!!model,model:model||'',runtime:'cordis',identity:process.env.FISH_SERVICE_DSH==='1'?'service':'owner',flows:['front','task','resume']};
  if (!model) throw Error('sign-in');
  if (input.action !== 'chat' || typeof input.system !== 'string' || typeof input.text !== 'string' ||
      !input.text || input.text.length > 18000 || input.system.length > 6500) throw Error('input');
  const tools=input.tools??[];
  if(!Array.isArray(tools)||tools.length>8||!tools.every(validTool)||new Set(tools.map(t=>t.name)).size!==tools.length)throw Error('input');
  const request={provider,model,system:input.system,messages:[{role:'user',content:[{type:'text',text:input.text}]}],tools,maxTokens:2048};
  return complete(llm,request,signal,sdk,true);
}
async function complete(llm,request,signal,sdk,first){
  const {model,tools}=request;
  const assembler=sdk?new sdk.BlockAssembler():null;
  let reply = '';
  const stream = llm.stream({...request,signal});
  for await (const chunk of stream) {
    if(chunk.type==='finish'&&['aborted','error'].includes(chunk.reason?.kind)){
      const code=chunk.reason?.failure?.code;
      throw Error(['ACCOUNT_SIGN_IN_REQUIRED','ACCOUNT_TOKEN_INVALID'].includes(code)?'sign-in':'inference');
    }
    if (chunk.type === 'text-delta') reply += chunk.text;
    if (chunk.type === 'error') throw Error('inference');
    assembler?.push(chunk);
  }
  if(assembler){
    const blocks=assembler.blocks();
    reply=blocks.filter(b=>b.type==='text').map(b=>b.text).join('');
    const calls=blocks.filter(b=>b.type==='tool-call');
    if(calls.length){
      if(!first||assembler.finish.kind!=='tool-calls'||calls.length>4||pending.size>=24||
        calls.some(c=>!tools.some(t=>t.name===c.name)||typeof c.arguments!=='string'||c.arguments.length>6500)||
        new Set(calls.map(c=>c.id)).size!==calls.length)throw Error('tool-limit');
      const ticket=randomUUID();
      const assistant=assembler.message({provider,model,replayState:assembler.replayState});
      pending.set(ticket,{assistant,calls,request,until:Date.now()+120000});
      const timer=setTimeout(()=>pending.delete(ticket),120000);timer.unref?.();
      return {ticket,calls:calls.map(({id,name,arguments:args})=>({id,name,args})),model};
    }
  }
  if (!reply.trim()) throw Error('empty');
  return {reply:reply.trim(),model};
}
export async function apply(ctx) {
  const sdk=await import('@deepseek-ai/dsh-llm');
  const sock='/link/model.sock';
  const server=http.createServer(async(req,res)=>{
    res.setHeader('Content-Type','application/json');
    try{
      if(req.method!=='POST'||req.url!=='/') throw Error('input');
      let body='';req.setEncoding('utf8');
      for await(const chunk of req){ body+=chunk; if(body.length>128000)throw Error('input'); }
      const signal=AbortSignal.timeout(89000);
      const task=resolveTask(JSON.parse(body),process.env.FISH_SERVICE_DSH==='1');
      const result=await callModel(ctx.llm,task,signal,sdk);
      res.end(JSON.stringify(result));
    } catch(e) {
      const error = e.message==='sign-in'||['ACCOUNT_TOKEN_INVALID','ACCOUNT_SIGN_IN_REQUIRED'].includes(e.code)
        ? 'sign-in' : e.message==='provider' ? 'provider' : e.message==='tool-limit'?'tool-limit':'inference';
      res.writeHead(503);res.end(JSON.stringify({error}));
    }
  });
  fs.rmSync(sock,{force:true});
  await new Promise((resolve,reject)=>server.once('error',reject).listen(sock,resolve));
  fs.chmodSync(sock,0o600);
  ctx.effect(()=>()=>{pending.clear();server.close();},'fish: close private model socket');
  console.info('[fish] model service mounted');
}
