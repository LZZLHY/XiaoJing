// A fresh process and QuickJS/Wasm runtime for each job. No host APIs are
// installed in the VM. Source, results and clock budgets are bounded.
import {getQuickJS} from 'quickjs-emscripten';
export async function evaluate(code,data={},duration=1100){
  if(typeof code!=='string'||!code.trim()||code.length>6200)throw Error('invalid_program');
  const module=await getQuickJS(),runtime=module.newRuntime();
  runtime.setMemoryLimit(24*1024*1024);
  runtime.setMaxStackSize(384*1024);
  const end=Date.now()+Math.min(1500,duration);
  runtime.setInterruptHandler(()=>Date.now()>end);
  const ctx=runtime.newContext();
  try{
    const payload=JSON.stringify(data);
    if(payload.length>42000)throw Error('input_too_large');
    const src='"use strict";(()=>{const data='+payload+';const run=()=>{\n'+code+'\n};const value=run();return JSON.stringify(value).slice(0,6500);})()';
    const result=ctx.evalCode(src,'calculation.js',{type:'global'});
    if(result.error){result.error.dispose();throw Error(Date.now()>end?'calculation_timeout':'calculation_failed');}
    try{const value=ctx.getString(result.value);if(typeof value!=='string'||!value.trim())throw Error('empty');return value.slice(0,6500);}
    finally{result.value.dispose();}
  }finally{ctx.dispose();runtime.dispose();}
}
export function parsePlan(raw){
  let value;
  const s=String(raw??'').trim().replace(/^```(?:json)?\s*/i,'').replace(/\s*```$/,'');
  try{value=JSON.parse(s.slice(s.indexOf('{'),s.lastIndexOf('}')+1))}catch{return {outline:s.slice(0,1100),queries:[],code:''};}
  if(!value||typeof value!=='object')return {outline:'',queries:[],code:''};
  return {outline:String(value.outline||'').slice(0,1100),queries:(Array.isArray(value.queries)?value.queries:[]).slice(0,3)
    .filter(x=>typeof x?.tool==='string'&&typeof x?.query==='string').map(x=>({tool:x.tool.slice(0,35),query:x.query.slice(0,1100)})),
    code:typeof value.code==='string'?value.code.slice(0,6201):''};
}
export async function perform(task,ask){
  const plan=parsePlan((await ask({type:'think',stage:'plan'})).answer);
  const evidence=[];
  const collect=async(tool,query)=>{
    const v=await ask({type:'read',tool,query});
    if(v.ok)evidence.push({tool,result:v.data});
    else evidence.push({tool,unavailable:v.error||'无法取得数据'});
  };
  if(task.capabilities.includes('health'))await collect('health','');
  for(const q of plan.queries){
    if(evidence.length>=3||!task.capabilities.includes(q.tool)||q.tool==='health'||q.tool==='compute')continue;
    await collect(q.tool,q.query);
  }
  if(task.capabilities.includes('compute')){
    if(plan.code){
      try{
        const value=await evaluate(plan.code,{task:task.prompt,evidence,attachment:task.attachment||''});
        evidence.push({tool:'compute',result:value});
      }catch{evidence.push({tool:'compute',unavailable:'沙箱未能得出有效结果，不能声称已经运行成功。'});}
    }else evidence.push({tool:'compute',unavailable:'没有提供可运行的计算步骤。'});
  }
  const context={outline:plan.outline,evidence};
  const draft=await ask({type:'think',stage:'draft',context});
  if(!draft.answer?.trim())throw Error('empty_draft');
  if(task.review){
    const checked=await ask({type:'think',stage:'review',context,draft:draft.answer.slice(0,7200)});
    if(!checked.answer?.trim())throw Error('empty_review');
    return checked.answer;
  }
  return draft.answer;
}
