import {randomBytes} from 'node:crypto';
import {accessFor,AgentRunner} from '../fish/runner.mjs';
import {options} from '../fish/tools.mjs';
import {privateText} from '../fish/journal.mjs';
import {requireRule} from './store.mjs';
const ended=new Set(['done','failed','cancelled','interrupted']);
const status={queued:'已排队',planning:'规划中',collecting:'收集资料',writing:'整理中',checking:'复核中',done:'已完成',failed:'未完成',interrupted:'已中断',cancelled:'已取消'};
const indexKey='tenant-work';
// Round robin, one in-flight job per tenant. The worker has no mounted home,
// private desktop, network, native socket or route to the owner's worker.
export class TenantWork{
  constructor(service,{capacity=2,runner}={}){
    this.service=service;this.capacity=capacity;this.runner=runner;
    this.queue=new Map();this.active=new Map();this.stopped=false;
  }
  list(record){return record.st.get(indexKey,[]).filter(j=>j.created>=this.service.now()-7*86400000)}
  readable(record){
    return this.list(record).map(({id,status:stage,prompt,created,output})=>({id,state:status[stage],prompt,created,output:stage==='done'?output:''}));
  }
  recover(record){
    const rows=this.list(record);
    for(const j of rows)if(!ended.has(j.status))j.status='interrupted';
    record.st.set(indexKey,rows);
  }
  patch(rec,id,patch){
    if(rec.closed)return false;
    const rows=this.list(rec),current=rows.find(j=>j.id===id);
    if(!current||ended.has(current.status))return false;
    Object.assign(current,patch);rec.st.set(indexKey,rows);return true;
  }
  async submit(record,scope,prompt){
    const service=this.service;
    requireRule(scope.grants.includes('jobs')&&scope.grants.includes('chat'),'你的助手尚未开通后台任务。');
    requireRule(typeof prompt==='string'&&prompt.length>=2&&prompt.length<=1600&&!privateText(prompt)&&
      !/服务器|主机|密码|口令|私钥|SSH|docker|宝塔|系统命令|[\\/]etc[\\/]|[\\/]root[\\/]/i.test(prompt),'请只提供本次任务需要的普通资料。');
    const space=scope.space;
    requireRule(this.list(record).filter(j=>!ended.has(j.status)).length<3&&this.queue.size<60,'队列繁忙，请稍候再试。');
    const settings=options(record.st,space);
    const caps=accessFor(prompt,settings,true).filter(c=>!['health','attachment'].includes(c)&&(c!=='compute'||scope.grants.includes('compute')));
    requireRule(await service.allowed(record,scope,'jobs'),'后台任务额度已用完或授权已失效。');
    if(caps.includes('compute'))requireRule(await service.allowed(record,scope,'compute'),'沙箱额度已用完。');
    const id=randomBytes(5).toString('hex').toUpperCase();
    const j={id,prompt,caps,created:service.now(),status:'queued',user:space,requester:space,approver:space,payer:space,recipient:space};
    record.st.set(indexKey,[j,...this.list(record)].slice(0,32));
    const q=this.queue.get(space)||[];q.push({record,scope,j});this.queue.set(space,q);
    setImmediate(()=>this.drain());
    return {id,text:'后台任务 #'+id+' 已排队。用「任务结果 '+id+'」查看，结果只在你的助手里保留 7 天。'};
  }
  cancel(record,id){
    const row=this.list(record).find(j=>j.id===id);
    requireRule(row&&!ended.has(row.status),'没有这个进行中的任务。');
    this.patch(record,id,{status:'cancelled'});
    if(this.active.get(record.space)?.id===id)this.active.get(record.space).abort.abort();
    const q=this.queue.get(record.space)?.filter(j=>j.j.id!==id);
    if(q?.length)this.queue.set(record.space,q);else this.queue.delete(record.space);
  }
  revoke(record){
    for(const j of this.list(record))if(!ended.has(j.status))this.cancel(record,j.id);
  }
  drain(){
    if(this.stopped)return;
    for(const [space,q] of [...this.queue]){
      if(this.active.size>=this.capacity)return;
      if(this.active.has(space))continue;
      this.queue.delete(space);const item=q.shift();
      if(q.length)this.queue.set(space,q);
      if(!item)continue;
      const abort=new AbortController();
      this.active.set(space,{id:item.j.id,abort});
      void this.run(item,abort).finally(()=>{this.active.delete(space);this.drain()});
    }
  }
  async run({record,scope,j},abort){
    const service=this.service;
    const live=()=>!abort.signal.aborted&&!this.stopped&&service.live(record,scope)&&
      this.list(record).some(row=>row.id===j.id&&!ended.has(row.status));
    const check=async bucket=>live()&&await service.allowed(record,scope,bucket)&&live();
    try{
      if(!await check('probe'))throw Error('revoked');
      const runner=this.runner||new AgentRunner(record.st,service.model,record.desk,{socket:'/guest-worker/worker.sock'});
      const result=await runner.run({id:j.id,prompt:j.prompt,origin:'tenant',owner:scope.space,review:true,caps:j.caps},
        {signal:abort.signal,stillAllowed:live,progress:stage=>{if(live())this.patch(record,j.id,{status:stage})},
         authorize:(bucket,cap)=>check(bucket==='tool'?(cap==='weather'?'weather':'research'):'model')});
      if(!await check('probe'))throw Error('revoked');
      this.patch(record,j.id,{status:'done',output:result.output.slice(0,9500)});
    }catch{if(!record.closed)this.patch(record,j.id,{status:live()?'failed':'cancelled'})}
  }
  shutdown(){this.stopped=true;for(const {abort} of this.active.values())abort.abort();this.queue.clear()}
}
