// Trusted control plane. DSH owns the agent runtime; only this host can
// authorize a capability and bind its output to the original audience.
import {openStore,Companion} from '../fish/pond.mjs';
import {privateLink} from '../native/ilink-link.mjs';
import {WeChat} from '../fish/wechat.mjs';
import {RoomHost} from '../fish/rooms.mjs';
import {groupLink} from '../fish/group-link.mjs';
import {Jobs} from '../fish/jobs.mjs';
import {AgentRunner,workerHealth} from '../fish/runner.mjs';
import {listTools} from '../fish/tools.mjs';
import {Social} from '../social/service.mjs';
import {NativeActions} from '../native/decisions.mjs';

export class ExtensionRegistry {
  constructor(){this.bindings=new Map();this.ending=[]}
  mount(name,requires,create){
    if(!/^[a-z][a-z-]*$/.test(name)||this.bindings.has(name))throw Error('duplicate capability');
    const inputs=Object.create(null);
    for(const from of requires){
      if(!this.bindings.has(from))throw Error('missing capability '+from);
      inputs[from]=this.bindings.get(from);
    }
    const extension=create(Object.freeze(inputs));
    if(!extension)throw Error('missing extension '+name);
    this.bindings.set(name,extension);return extension;
  }
  use(name){if(!this.bindings.has(name))throw Error('unmounted capability');return this.bindings.get(name)}
  names(){return [...this.bindings.keys()]}
  dispose(fn){this.ending.unshift(fn)}
  async close(){for(const fn of this.ending.splice(0))await fn();this.bindings.clear()}
}
export function createKernel({generate,file='/data/fish.sqlite',transport=groupLink,privateApi=privateLink,worker,agents,revocations,offline=false}){
  const reg=new ExtensionRegistry();
  const model=reg.mount('model',[],()=>generate);
  const db=reg.mount('memory',[],()=>openStore(file));
  if(!offline&&privateApi.isolated&&db.get('account')&&!db.get('account').isolated)throw Error('migrate the private binding before starting');
  const ai=reg.mount('private-agent',['memory','model'],r=>new Companion(r.memory,r.model));
  const wx=reg.mount('ilink',['memory','private-agent'],r=>new WeChat(r.memory,r['private-agent'],privateApi));
  const bridge=reg.mount('rust-wechat',[],()=>transport);
  const groups=reg.mount('public-agent',['memory','rust-wechat','model'],r=>new RoomHost(r.memory,r['rust-wechat'],r.model));
  const tasks=reg.mount('sandbox',['memory','model','private-agent'],r=>worker||new AgentRunner(r.memory,r.model,r['private-agent'].desk));
  const jobs=reg.mount('delegation',['memory','sandbox','private-agent','public-agent','ilink'],r=>new Jobs(r.memory,r.sandbox,{
    owner:()=>r.ilink.owner,desk:r['private-agent'].desk,notify:(owner,text,valid)=>r.ilink.ownerNotice(owner,text,valid),
    canGroup:route=>r['public-agent'].allowsTask(route),verifyGroup:route=>r['public-agent'].verifyTask(route),sendGroup:(route,text,id)=>r['public-agent'].publish(route,text,id)
  }));
  const actions=reg.mount('wechat-changes',['memory','model','rust-wechat','public-agent','ilink'],r=>new NativeActions(r.memory,r['rust-wechat'],{
    generate:r.model,owner:()=>r.ilink.owner,canGroup:route=>r['public-agent'].allowsChange(route),
    notify:(owner,text,valid)=>r.ilink.ownerNotice(owner,text,valid),
    previewImage:(owner,bytes,id,valid,inline)=>r.ilink.ownerPreview(owner,bytes,id,valid,inline)
  }));
  reg.mount('private-tools',['memory','ilink'],r=>()=>listTools(r.memory,r.ilink.owner));
  const social=reg.mount('social-circles',['memory','public-agent','ilink'],r=>new Social(r.memory,r['public-agent'],{
    owner:()=>r.ilink.owner,notify:(owner,text,valid)=>r.ilink.ownerNotice(owner,text,valid),agents,
    revocations:revocations||(offline?':memory:':'/denials/revocations.sqlite')
  }));
  reg.mount('plugin-authority',['social-circles'],r=>r['social-circles'].registry);
  reg.mount('personal-agents',['social-circles'],r=>r['social-circles'].direct);
  wx.social=social;
  wx.jobs=jobs;groups.jobs=jobs;wx.actions=actions;groups.actions=actions;
  const account=()=>model({action:'status'}).catch(()=>({connected:false,error:'unavailable'}));
  let timer,started=false,closed=false;
  const runtime={reg,db,wx,groups,jobs,ai,actions,model,account,social,
    async status(){return {dsh:await account(),weixin:wx.status,privateBusy:wx.busy>0,
      memoryCount:db.list(wx.owner).length,groups:groups.summary(),sandbox:await workerHealth(),running:jobs.active.size,
      social:social.stats(),core:{host:'DeepSeek Harness',version:'20261230.4',extensions:reg.names(),started,offline,approvals:actions.count()}};},
    start(){
      if(started||closed)return;
      started=true;
      if(!offline){wx.run();groups.start();}
      timer=setInterval(()=>{ai.expire();jobs.expire();actions.expire();void social.expire().catch(()=>{});if(!offline)void wx.tick().catch(()=>{});},30000);
      timer.unref?.();
    },
    async close(){
      if(closed)return;
      closed=true;clearInterval(timer);actions.close();jobs.close();groups.stop();social.direct.stop();wx.pair?.abort.abort();wx.stop?.abort();
      await Promise.race([Promise.allSettled([wx.loop,wx.chain,groups.commands]),new Promise(r=>setTimeout(r,1500))]);
      await reg.close();if(!jobs.active.size&&!groups.busy&&!wx.busy&&!social.direct.working.size){social.close();db.close()}
    }};
  return Object.freeze(runtime);
}
