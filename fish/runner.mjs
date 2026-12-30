import net from 'node:net';
import {createInterface} from 'node:readline';
import {lookupWeb,encyclopedia,github,weather,readPage,ownQuery} from './net.mjs';
import {metrics} from './desk.mjs';
import {options} from './tools.mjs';

export const labels=Object.freeze({search:'网页搜索',github:'GitHub 公开仓库',wiki:'公开百科',weather:'天气',read_url:'指定网页',health:'主机只读概况',compute:'隔离计算',attachment:'指定工作文件'});
const enabledBy={search:'research',github:'research',wiki:'research',weather:'weather',read_url:'research',health:'server',attachment:'files'};
export const isPermitted=(cap,settings)=>cap==='compute'||(Object.hasOwn(enabledBy,cap)&&!!settings[enabledBy[cap]]&&!settings.disabled?.includes('fish_'+(cap==='attachment'?'file_read':cap)));
export function accessFor(prompt,settings,group=false){
  const tests={
    search:/搜索|检索|调研|联网|上网|新闻|查资料|查一下|找资料|找出|查找|公开数据|研究|对比.{0,30}项目|最新|搜一下|搜集|资料来源|官方资料/i,
    github:/开源|github|仓库/i,wiki:/维基|百科/i,weather:/天气|气温|降雨|带伞|预报|下雨/,
    read_url:/https:\/\/[^\s]+/i,health:/服务器状态|本机负载|主机状态|磁盘空间|内存占用|服务器负载|机器状态|服务器.*(?:负载|磁盘|内存|健康|运行情况)/,
    compute:/计算|算一下|算出|统计|汇总数据|总计|求和|平均|方差|表格|算式|排序|数据处理|数字|模拟|脚本|代码|数值|编程|[0-9]\s*[×÷+*/-]\s*\d|求解|验证算法|[Cc][Ss][Vv]/,
  };
  const allowNet=!/不要联网|不联网|不用联网|禁止联网|别上网|别联网|不要上网|离线|本地完成|禁止搜索/.test(prompt);
  const capabilities=Object.keys(tests).filter(k=>tests[k].test(prompt)&&isPermitted(k,settings)&&
    (!group||k!=='health')&&(allowNet||['compute','health'].includes(k)));
  if(/(?:我的|私聊|帮我找|本机|这台).{0,12}(?:口令|账号|联系人|关系|记忆|行程|住址|笔记|待办|主机|服务器|目录|文件|备忘)/.test(prompt))
    return capabilities.filter(k=>k==='health'||k==='compute');
  if(capabilities.includes('health'))return capabilities.filter(k=>k==='health'||k==='compute');
  return capabilities;
}
const summary=(s,n)=>String(s??'').trim().slice(0,n);
const safeMsg=(code)=>Object.assign(Error(code),{code});
export const signalError=()=>safeMsg('cancelled');
export function workerHealth(){
  return new Promise(resolve=>{
    const s=net.createConnection('/agent/worker.sock');
    const done=ok=>{s.destroy();resolve(ok)};
    s.setTimeout(2500,()=>done(false));s.on('connect',()=>s.write('PING\n'));s.on('error',()=>done(false));
    s.on('data',d=>done(d.toString().trim()==='PONG'));s.on('end',()=>done(false));
  });
}
import {modelStep} from '../dsh/agent.mjs';
export {modelStep};
export class AgentRunner{
  constructor(store,model,desk,{socket='/agent/worker.sock',readers={}}={}){
    this.st=store;this.model=model;this.desk=desk;this.socket=socket;
    this.readers={search:lookupWeb,github,wiki:encyclopedia,weather,...readers};
  }
  async run(task,{signal,progress,stillAllowed,authorize=async()=>true}){
    const socket=net.createConnection({path:this.socket});
    const deadline=AbortSignal.any([signal,AbortSignal.timeout(300000)]);
    const abort=()=>socket.destroy(signalError());
    const mustRun=()=>{if(deadline.aborted||!stillAllowed())throw signalError()};
    const live=cap=>task.caps.includes(cap)&&isPermitted(cap,options(this.st,task.owner))&&
      !(['group','tenant'].includes(task.origin)&&['health','attachment'].includes(cap));
    const send=packet=>{mustRun();socket.write(JSON.stringify(packet)+'\n')};
    socket.on('error',()=>{});deadline.addEventListener('abort',abort,{once:true});
    let modelCalls=0,reads=0,drafted=false,phase=0,reviewed=false;
    const evidence=[],sources=new Set();
    try{
      mustRun();
      const allowed=task.caps.filter(live);
      if(allowed.length!==task.caps.length)throw safeMsg('revoked');
      let attachment='';
      if(task.file){
        if(!live('attachment')||!['private','panel'].includes(task.origin))throw safeMsg('revoked');
        const data=this.desk.read(task.owner,task.file);
        attachment=data.bytes.toString('utf8').slice(0,4200);
      }
      const frames=createInterface({input:socket,crlfDelay:Infinity});
      send({prompt:task.prompt,capabilities:allowed,review:task.review,attachment});
      for await(const raw of frames){
        mustRun();if(raw.length>100000)throw safeMsg('worker_protocol');
        if(!allowed.every(live))throw safeMsg('revoked');
        const item=JSON.parse(raw);
        if(item.type==='busy')throw safeMsg('worker_busy');
        if(item.type==='think'){
          const expected=['plan','draft','review'][phase];
          if(item.stage!==expected||phase>=3||phase===2&&!task.review)throw safeMsg('worker_protocol');
          phase++;modelCalls++;progress(({plan:'planning',draft:'writing',review:'checking'})[item.stage],{modelCalls,reads});
          // Do not trust the worker to decide which task it is executing.
          const request=modelStep(task,item,allowed,attachment);
          if(!await authorize('model'))throw safeMsg('revoked');mustRun();
          const result=await this.model(request);
          mustRun();if(!result.reply)throw safeMsg('model');
          if(item.stage==='draft')drafted=true;
          if(item.stage==='review')reviewed=true;
          if(item.stage==='draft'){
            const calc=item.context?.evidence?.find(e=>e.tool==='compute');
            if(calc)progress('writing',{computed:typeof calc.result==='string'&&!!calc.result});
          }
          send({answer:result.reply.slice(0,12000)});continue;
        }
        if(item.type==='read'){
          if(phase!==1||++reads>3)throw safeMsg('worker_protocol');
          const cap=item.tool;
          if(!allowed.includes(cap)||!live(cap)||['attachment','compute'].includes(cap))throw safeMsg('revoked');
          if(!await authorize('tool',cap))throw safeMsg('revoked');mustRun();
          progress('collecting',{modelCalls,reads});
          try{
            const bounded=AbortSignal.any([deadline,AbortSignal.timeout(15000)]);
            let data;
            if(cap==='health')data=metrics(this.desk.root);
            else if(cap==='read_url')data=await readPage(item.query,task.prompt,bounded);
            else data=await this.readers[cap](ownQuery(item.query,task.prompt,cap==='weather'),bounded);
            mustRun();if(!live(cap))throw safeMsg('revoked');
            for(const r of data.rows||[])if(r.url?.startsWith('https://'))sources.add(r.url);
            if(cap==='weather')sources.add('https://open-meteo.com/');
            evidence.push(cap);send({ok:true,data});
          }catch(e){
            mustRun();if(e.code==='revoked')throw e;
            send({ok:false,error:'未能取得公开结果或关键词超出本次授权，不能推测数据。'});
          }
          continue;
        }
        if(item.type==='done'&&drafted&&(!task.review||reviewed)&&typeof item.answer==='string'&&item.answer.trim()){
          const output=summary(item.answer,10500);
          return {output,reads,modelCalls,used:[...new Set(evidence)],sources:[...sources].slice(0,6)};
        }
        throw safeMsg('worker_protocol');
      }
      throw safeMsg('worker_offline');
    }finally{deadline.removeEventListener('abort',abort);socket.destroy()}
  }
}
