import { ownerKey,autoFacts,dayTime,quiet } from './pond.mjs';
import { GroupTriggerEngine } from '../vendor/groups/group-trigger.mjs';
import { buildGroupMemoryBlock,parseAmbientResult } from '../vendor/groups/group-context.mjs';
import { mergeMemberProfile } from '../vendor/groups/member-profiles.mjs';
import { termsOf } from '../vendor/groups/terms.mjs';

import {front} from '../dsh/agent.mjs';
import {library,publicCharacter} from './characters.mjs';
import {offered,withTools} from './tools.mjs';
import {allowAutomatic,wantsFace,matchFace,splitFace,severe} from './faces.mjs';
import {dispatchText} from './jobs.mjs';

const valid=s=>typeof s==='string'&&/^[0-9a-f]{64}$/.test(s);
const decimal=s=>typeof s==='string'&&/^\d{1,19}$/.test(s);
const oneLine=(s,n)=>typeof s==='string'?s.trim().replace(/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g,' ').slice(0,n):'';
const privateData=s=>/验证码|银行卡|身份证|密码|口令|私钥|密钥|电话号|token|secret|cookie|sk-[a-z0-9]|https?:\/\/|\d{7,}|[^\s]+@[a-z0-9.-]+\.[a-z]{2,}/i.test(s);
const activityLabels={accepted:'微信已接受回复',failed:'发送被拒绝',cancelled:'发送已取消',needs_review:'送达待确认，未重复发送',
  cooling:'已达频率限制',inactive:'已暂停',ready:'等待新群消息',seen:'已收到群消息',skip:'本次保持安静',
  model:'模型暂不可用',sign_in:'请登录 DSH',stale:'已跳过旧消息',reconnect:'正在重新连接',list:'请刷新群列表',paused:'已暂停全部群聊',
  cleared:'已清空本群的记忆和上下文',quota:'已达今日上限',offline:'群聊通道未连接'};
export const defaultRoom=Object.freeze({
  enabled:false,name:'小鲸',persona:'你是这群朋友的 AI 伙伴小鲸。温和、机灵，回复简短、有用，不故作熟悉。有人提问就认真回答，闲聊时给其他人留出空间。不要替群成员发号施令。',
  mode:'mention',automatic:false,notes:'',allowMemory:true,followMinutes:5,cap:30,
  quietStart:'22:00',quietEnd:'09:00',voicePreset:'harbor',publicStyle:'',publicTools:false,stickers:'off',delegation:false,changes:false
});
function policy(b){
  const next={...defaultRoom};
  if(b.voicePreset!==undefined&&!library.some(x=>x.id===b.voicePreset))throw Error('请选择群聊口吻');
  if(b.publicStyle!==undefined&&(typeof b.publicStyle!=='string'||b.publicStyle.length>750||privateData(b.publicStyle)))throw Error('请使用简短、可公开的群聊样例');
  next.voicePreset=b.voicePreset||'harbor';next.publicStyle=b.publicStyle?.trim()||'';
  next.publicTools=b.publicTools===true;
  next.delegation=b.delegation===true;next.changes=b.changes===true;
  if(b.stickers!==undefined&&!['off','manual','auto'].includes(b.stickers))throw Error('请选择表情模式');
  next.stickers=b.stickers||'off';
  for(const k of ['enabled','automatic','allowMemory']){
    if(typeof b[k]!=='boolean')throw Error('请检查群聊开关');next[k]=b[k];
  }
  for(const [k,n] of [['name',24],['persona',1500],['notes',1200]]){
    if(typeof b[k]!=='string'||b[k].trim().length>n||!b[k].trim()&&k!=='notes')throw Error('请检查群聊名字、人设和备注长度');
    next[k]=b[k].trim();
  }
  if(!['mention','follow','ambient'].includes(b.mode))throw Error('请选择群回复方式');
  next.mode=b.mode;
  for(const [k,n] of [['followMinutes',30],['cap',200]]){
    if(!Number.isInteger(b[k])||b[k]<1||b[k]>n)throw Error('请检查续聊时间和每日上限');
    next[k]=b[k];
  }
  for(const k of ['quietStart','quietEnd']){
    if(typeof b[k]!=='string'||!/^([01]\d|2[0-3]):[0-5]\d$/.test(b[k]))throw Error('请检查免打扰时段');
    next[k]=b[k];
  }
  if(!next.allowMemory)next.automatic=false;
  return next;
}
export function groupContent(e){
  let s=e.text.trim();
  if(e.mentions){
    if(e.selfName&&s.startsWith('@'+e.selfName))s=s.slice(e.selfName.length+1);
    else s=s.replace(/^@[^@\n\u2005\u2006\u2009\u200a\u3000]{1,48}[\u2005\u2006\u2009\u200a\u3000]/u,'').replace(/^@\S{1,40}\s+/u,'');
  }
  return s.trim().replace(/^[，,：:]\s*/,'')||'在吗？';
}
const dayLimit=(usage,now)=>usage?.day===dayTime(now).day?usage:{day:dayTime(now).day,calls:0,unsolicited:0,delivered:0,times:[],ambientAt:0};
const allSettings=(st,key)=>st.get('rooms:'+key,{});
const profileKey=(key,rid)=>'room-memory:'+key+':'+rid;
const statsKey=(key,rid)=>'room-usage:'+key+':'+rid;
function keywords(text,facts){
  const q=termsOf(text);
  return facts.map((f,i)=>({txt:f.text,score:q.reduce((n,w)=>n+Number(f.text.normalize('NFKC').toLowerCase().includes(w)),0)+1/(i+1)}))
    .sort((a,b)=>b.score-a.score).slice(0,6).map(f=>f.txt);
}
function timerOptions(c){
  return {silenceMs:120000,minMessages:4,cooldownMs:1800000,maxPerHour:1,maxPerDay:3,followUpMs:c.mode==='mention'?0:c.followMinutes*60000,followUpMaxReplies:4,followUpMinIntervalMs:4500};
}
export class RoomHost{
  constructor(store,link,generate,{clock=Date.now,timer={}}={}){
    this.st=store;this.link=link;this.generate=generate;this.clock=clock;this.timer=timer;
    this.state='offline';this.version='';this.key='';this.enabledIds=new Set();
    this.live=new Map();this.directory=new Map();this.grantedAt=0;this.rev=0;this.busy=0;
    this.queue=[];this.workers=new Set();this.commands=Promise.resolve();this.running=false;
  }
  serialized(fn){const pending=this.commands.then(fn,fn);this.commands=pending.catch(()=>{});return pending;}
  release(id){
    if(!id){for(const l of this.live.values())l.trigger.dispose();this.live.clear();this.queue=[];this.epoch=(this.epoch||0)+1;return;}
    this.live.get(id)?.trigger.dispose();this.live.delete(id);this.queue=this.queue.filter(j=>j.e.room!==id);
  }
  config(id){
    return {...defaultRoom,...(this.key&&valid(id)?allSettings(this.st,this.key)[id]:{})};
  }
  allowsChange(route){
    if(!route||!valid(route.room)||!valid(route.source)||!valid(route.member)||route.key!==this.key||
      !this.enabledIds.has(route.room)||this.state!=='online'||!this.running||this.social?.s.paused(this.key,route.room))return false;
    const c=this.config(route.room);
    return c.enabled&&c.changes&&route.revision===c.permissionRevision;
  }
  allowsTask(route){
    if(!route||!valid(route.room)||!valid(route.source)||!valid(route.member)||route.key!==this.key||
      !this.enabledIds.has(route.room)||this.state!=='online'||!this.running)return false;
    const c=this.config(route.room);
    return !this.social?.s.paused(this.key,route.room)&&c.enabled&&c.delegation&&route.revision===c.permissionRevision;
  }
  async verifyTask(route){
    if(!this.allowsTask(route))return false;
    if(!this.social)return true;
    const value=await this.link('check-job',{key:route.key,room:route.room,source:route.source,member:route.member}).catch(()=>({ok:false}));
    return !!value.ok&&this.allowsTask(route);
  }
  async publish(route,text,id){
    if(!this.allowsTask(route))return {state:'blocked'};
    const c=this.config(route.room),s=this.stats(route.room);
    if(s.calls>=c.cap||quiet(c,dayTime(this.clock()).time))return {state:'blocked'};
    const sendId=ownerKey('release:'+id+':'+route.source);
    const send=()=>this.link('publish',{key:this.key,room:route.room,source:route.source,id:sendId,text});
    const receipt=this.social?await this.social.s.deliver({id:sendId,account:this.key,scope:route.room,source:route.source,
      valid:()=>this.allowsTask(route)},send):await send();
    if(this.allowsTask(route)){
      const r=this.stats(route.room);
      this.updateStats(route.room,{state:receipt.state,calls:r.calls+1,delivered:r.delivered+Number(receipt.state==='accepted')});
    }
    return receipt;
  }
  memory(id){return this.st.get(profileKey(this.key,id),[])}
  stats(id){return dayLimit(this.st.get(statsKey(this.key,id)),this.clock())}
  updateStats(id,update){
    if(!this.key)return;
    const u=this.stats(id);Object.assign(u,update);
    this.st.set(statsKey(this.key,id),u);
  }
  async check(){
    const s=await this.link('status');
    const key=s.state==='online'&&valid(s.key)?s.key:'';
    if(this.key!==key){
      if(this.key){this.jobs?.revokeRoom(this.key);this.actions?.revoke(this.key)}
      this.social?.direct.reset();this.release();this.directory.clear();this.enabledIds.clear();this.grantedAt=0;
      this.key=key;this.rev++;this.problem='';
      if(key)this.st.set('group-last-account',key);
    }
    this.state=s.state;this.ready=s.ready;this.version=s.version;
    this.pairing=s.pairing;
    return s;
  }
  summary(){
    const saved=this.key?Object.values(allSettings(this.st,this.key)):[];
    const count=saved.filter(r=>r.enabled).length;
    return {state:this.state,version:this.version,ready:!!this.ready,pairing:!!this.pairing,
      enabled:count,active:this.enabledIds.size,problem:this.problem||'',busy:this.busy};
  }
  publicRoom(row){
    const id=row.id,c=this.config(id),s=this.stats(id);
    return {id,name:row.name,inList:this.directory.has(id),config:c,active:this.enabledIds.has(id),
      count:this.memory(id).length,delivered:s.delivered,calls:s.calls,last:s.at||0,
      activity:activityLabels[s.state]||'',members:new Set(this.memory(id).map(x=>x.member)).size};
  }
  list(){
    const rows=new Map(this.directory);
    for(const [id,c] of Object.entries(allSettings(this.st,this.key))){
      if(valid(id)&&!rows.has(id))rows.set(id,{id,name:c.label||'上次配置的群'});
    }
    return [...rows.values()].map(r=>this.publicRoom(r)).sort((a,b)=>Number(b.config.enabled)-Number(a.config.enabled)||a.name.localeCompare(b.name,'zh'));
  }
  async catalogue(){
    await this.check();
    if(!this.key)return {summary:this.summary(),rooms:[],defaults:defaultRoom};
    const key=this.key;const result=await this.link('rooms',{key});
    if(key!==this.key)throw Error('登录状态已经变化，请刷新');
    this.directory=new Map(result.rooms.filter(x=>valid(x.id)).map(x=>[x.id,x]));
    this.ready=result.ready;
    await this.grant();
    return {summary:this.summary(),rooms:this.list(),defaults:defaultRoom};
  }
  async grant(){
    const key=this.key;if(!key)return;
    const ids=Object.entries(allSettings(this.st,key)).filter(([id,c])=>valid(id)&&c.enabled).map(([id])=>id);
    const {ids:allowed=[],peers=[],stale=[]}=await this.link('grant',{key,ids,reactions:ids.filter(id=>this.config(id).stickers!=='off'),
      jobs:ids.filter(id=>this.config(id).delegation),changes:ids.filter(id=>this.config(id).changes),handoff:!!this.social,
      peers:this.social?.direct.grants(key)||[]});
    if(this.key!==key)return;
    await this.social?.direct.sync(key,peers,stale);
    const before=this.enabledIds;
    this.enabledIds=new Set(allowed.filter(id=>ids.includes(id)));
    for(const id of before)if(!this.enabledIds.has(id))this.release(id);
    this.grantedAt=this.clock();
    this.problem=this.enabledIds.size<ids.length?'有群尚未同步，请刷新群列表。':'';
  }
  async configure(id,body){
    if(!valid(id))throw Error('请选择真实群聊');
    const c=policy(body),key=this.key;
    if(!key)throw Error('请先登录微信小号');
    const rows=allSettings(this.st,key),prev=rows[id];
    if(c.enabled&&!this.directory.has(id))throw Error('请刷新群列表后再启用');
    if(!prev&&!this.directory.has(id))throw Error('未找到这个群');
    if(c.enabled&&!prev?.enabled&&Object.values(rows).filter(v=>v.enabled).length>=100)throw Error('最多启用 100 个群');
    if(!prev?.enabled&&c.enabled&&body.confirmed!==true)throw Error('请确认允许在这个群接收和回复消息');
    const head=c.enabled&&!prev?.enabled?await this.link('head',{key}):null;
    if(head&&!decimal(head.cursor))throw Error('微信同步暂不可用');
    if(key!==this.key)throw Error('账号已经切换，请刷新');
    this.jobs?.revokeRoom(key,id);this.actions?.revoke(key,id);this.release(id);this.rev++;
    this.enabledIds.delete(id);
    rows[id]={...c,permissionRevision:(prev?.permissionRevision||0)+1,label:this.directory.get(id)?.name||prev?.label||'群聊',since:head?.cursor??prev?.since??'0',
      sinceAt:head?this.clock():prev?.sinceAt??0};
    this.st.set('rooms:'+key,rows);
    if(head&&(!this.st.get('group-cursor:'+key)||!this.social?.direct.active.size&&!Object.entries(rows).some(([other,item])=>other!==id&&item.enabled)))this.st.set('group-cursor:'+key,head.cursor);
    this.updateStats(id,{state:c.enabled?'ready':'inactive'});
    await this.grant();
    return this.publicRoom({id,name:rows[id].label});
  }
  async stopAll(){
    const key=this.key||this.st.get('group-last-account');
    if(key){this.jobs?.revokeRoom(key);this.actions?.revoke(key)}
    this.rev++;this.release();this.enabledIds.clear();
    if(key){
      const rows=allSettings(this.st,key);
      for(const item of Object.values(rows))item.enabled=false;
      this.st.set('rooms:'+key,rows);
    }
    if(this.key)await this.grant().catch(()=>{this.grantedAt=0});
    else await this.link('grant',{key,ids:[]}).catch(()=>{});
  }
  async route(action,b={}){
    if(action==='status')return this.summary();
    if(action==='pair')return this.link('pair');
    return this.serialized(async()=>{
      if(action==='login'){
        if(b.riskAccepted!==true)throw Error('请先确认使用非官方客户端的账号风险');
        return this.link('login');
      }
      if(action==='cancel')return this.link('cancel');
      if(action==='list')return this.catalogue();
      if(action==='pause'||action==='logout'){
        await this.check().catch(()=>{});await this.stopAll();
        if(action==='logout'){if(this.social&&this.key)await this.social.direct.toggle(false);await this.link('logout');await this.check();}
        return this.summary();
      }
      if(action==='save')return this.configure(b.id,b);
      if(action==='memories'||action==='forget'||action==='member-edit'){
        if(!this.key||!valid(b.id)||!allSettings(this.st,this.key)[b.id])throw Error('请先选择已配置的群聊');
        let items=this.memory(b.id);
        if(action==='forget'){
          if(b.all===true)items=[];
          else if(valid(b.factId))items=items.filter(f=>f.id!==b.factId);
          else throw Error('请选择记忆');
          this.release(b.id);this.st.set(profileKey(this.key,b.id),items);this.updateStats(b.id,{state:'cleared'});
        }
        if(action==='member-edit'){
          const idx=items.findIndex(f=>f.id===b.factId);
          if(idx<0||!valid(b.factId))throw Error('没有找到成员记录');
          const note=oneLine(b.text,181);
          if(!note||note.length>180||privateData(note))throw Error('请填写不含隐私信息的公开备注');
          items[idx]={...items[idx],text:note,at:this.clock(),paused:b.paused===true,relation:oneLine(b.relation,55)};
          if(privateData(items[idx].relation))throw Error('请检查关系备注是否涉及隐私');
          this.release(b.id);this.st.set(profileKey(this.key,b.id),items);
        }
        return {items:items.map(({id,name,text,at,member,relation,paused})=>({id,name,text,at,tag:member.slice(0,6),relation:relation||'',paused:!!paused}))};
      }
      throw Error('无效的群管理操作');
    });
  }
  liveRoom(id){
    if(this.live.has(id))return this.live.get(id);
    const c=this.config(id);
    const l={history:[],recent:null,focused:null,seq:0,activeSince:0};
    l.trigger=new GroupTriggerEngine({settings:timerOptions(c),now:this.clock,...this.timer,
      onAmbient:()=>{if(c.mode==='ambient'&&l.recent&&this.live.get(id)===l&&
        new Set(l.history.filter(m=>!m.bot&&m.at>this.clock()-900000).map(m=>m.member)).size>=2)
        this.enqueue(l,l.recent,'ambient');}});
    this.live.set(id,l);return l;
  }
  remember(e,text){
    const t=oneLine(text,181);
    if(!t||t.length>180||privateData(t))return false;
    const key=profileKey(this.key,e.room),items=this.memory(e.room);
    const id=ownerKey(e.member+'\n'+t);
    if(items.some(f=>f.id===id))return true;
    const fact={id,member:e.member,name:e.senderName,text:t,at:this.clock()};
    let n=0;
    this.st.set(key,[fact,...items.filter(f=>f.id!==id&&(f.member!==e.member||++n<12))].slice(0,160));
    return true;
  }
  command(c,e){
    const text=groupContent(e);
    if(/^(?:养鱼帮助|小鲸帮助|\/fish)$/i.test(text))return '我是本群的 AI 分身'+c.name+'。可以 @ 我或引用我的消息提问。'+(c.allowMemory?'发「记住 …」「我的记忆」「清空我的记忆」管理你在本群的记录。':'本群关闭了成员记忆。')+(c.delegation?'用「后台任务」加要求提交公开任务，执行和发群都由本人审批。':'');
    if(text==='清空我的记忆'){
      this.st.set(profileKey(this.key,e.room),this.memory(e.room).filter(f=>f.member!==e.member));
      const l=this.live.get(e.room);if(l)l.history=[];
      return '已清空你在本群的成员记忆。';
    }
    if(text==='我的记忆')return c.allowMemory?'你在本群有 '+this.memory(e.room).filter(f=>f.member===e.member).length+' 条记忆。为避免公开个人资料，我只在这里显示数量。':'本群关闭了成员记忆。';
    const explicit=text.match(/^(?:请)?(?:帮我)?记住[，,：:\s]*([\s\S]+)$/);
    if(explicit){
      if(!c.allowMemory)return '本群关闭了成员记忆。';
      return this.remember(e,explicit[1])?'已记在你和这个群的记录中。':'这条记录太长或可能涉及隐私，我没有保存。';
    }
    if(c.allowMemory&&c.automatic)for(const fact of autoFacts(text))this.remember(e,fact);
    return null;
  }
  validJob(job){
    const {l,e,key}=job;
    return (!this.social||!this.social.s.paused(key,e.room)&&this.social.links.fresh(key,job.shared))&&
      this.running&&this.key===key&&this.state==='online'&&this.live.get(e.room)===l&&
      this.enabledIds.has(e.room)&&this.config(e.room).enabled&&this.clock()-e.at<300000&&
      (job.mode!=='ambient'||job.seq===l.seq);
  }
  enqueue(l,e,mode){
    if(this.queue.length>=75||this.queue.filter(j=>j.e.room===e.room).length>=12){this.updateStats(e.room,{state:'cooling'});return;}
    this.queue.push({l,e,mode,key:this.key,seq:l.seq});this.drain();
  }
  drain(){
    while(this.busy<3&&this.queue.length){
      const idx=this.queue.findIndex(j=>!this.workers.has(j.e.room));
      if(idx<0)return;
      const job=this.queue.splice(idx,1)[0];
      if(!this.validJob(job))continue;
      this.workers.add(job.e.room);this.busy++;
      this.process(job).catch(()=>{if(this.validJob(job))this.updateStats(job.e.room,{state:'model'});})
        .finally(()=>{this.busy--;this.workers.delete(job.e.room);this.drain();});
    }
  }
  observe(e){
    if(!this.key||![e.room,e.member,e.id].every(valid)||!this.enabledIds.has(e.room)||!decimal(e.seq))return;
    const c=this.config(e.room);
    if(this.social?.s.paused(this.key,e.room))return;
    if(!c.enabled||BigInt(e.seq)<=BigInt(c.since||'0')||!Number.isFinite(e.at)||e.at+3000<c.sinceAt||this.clock()-e.at>180000||e.at>this.clock()+60000)return;
    if(!this.st.claim(ownerKey('group:'+e.room+':'+e.id),this.clock()))return;
    if(this.social){
      if(!this.social.s.receive(this.key,e,'group',c.permissionRevision))return;
      this.social.s.alias(this.key,e);
      this.social.s.mark(this.key,e.id,'observed');
    }
    const l=this.liveRoom(e.room), direct=!!(e.mentions||e.quoted);
    const personalFollow=c.mode!=='mention'&&l.focused===e.member;
    if(!direct&&c.mode!=='ambient'&&!personalFollow)return;
    if(!direct&&quiet(c,dayTime(this.clock()).time))return;
    if(privateData(e.text)&&!direct)return;
    const action=l.trigger.observe({chatId:e.room,mentionedBot:direct,senderId:e.member,senderName:e.senderName,at:e.at});
    const follow=action==='followUp'&&personalFollow;
    if(direct)l.focused=e.member;
    if(!direct&&!follow&&c.mode!=='ambient')return;
    l.recent=e;l.seq++;
    l.history=l.history.filter(m=>m.at>=this.clock()-3600000).slice(-11);
    if(!privateData(e.text))l.history.push({member:e.member,senderName:e.senderName,text:groupContent(e).slice(0,380),at:e.at,seq:l.seq});
    this.updateStats(e.room,{state:'seen',at:this.clock()});
    if(direct||follow)this.enqueue(l,e,direct?'direct':'follow');
  }
  async process(job){
    const {e,l,mode}=job,id=e.room,c=this.config(id),now=this.clock(),s=this.stats(id);
    if(!this.validJob(job))return;
    const indirect=mode!=='direct';
    if(indirect&&quiet(c,dayTime(now).time))return;
    if(mode==='ambient'&&(s.unsolicited>=3||now-s.ambientAt<3600000||now-(s.repliedAt||0)<1800000))return;
    const times=s.times.filter(t=>now-t<60000);
    if(s.calls>=c.cap||times.length>=8){this.updateStats(id,{state:s.calls>=c.cap?'quota':'cooling'});return;}
    times.push(now);
    this.updateStats(id,{calls:s.calls+1,times,...(mode==='ambient'?{ambientAt:now,unsolicited:s.unsolicited+1}:{})});
    const raw=groupContent(e),requested=mode==='direct'&&wantsFace(raw);
    const canReact=mode==='direct'&&allowAutomatic(c.stickers,raw,s.lastFace,now);
    let face=requested&&c.stickers!=='off'?matchFace(raw):null;
    const dispatch=mode==='direct'&&dispatchText(raw,{group:true});
    const taskControl=/^(批准任务|发布结果|拒绝任务|取消任务|重试任务|任务列表|任务状态|任务结果|查看结果|待审批|任务进度)/.test(raw);
    let answer=null;
    const route={key:job.key,room:id,source:e.id,member:e.member,revision:c.permissionRevision};
    if(mode==='direct'&&this.social)answer=this.social.game.event(job.key,e,raw);
    if(!answer&&mode==='direct'&&this.actions)answer=await this.actions.groupMessage(route,raw,e);
    if(answer)face=null;
    else if(taskControl)answer='任务和审批只接受本人私聊指令。';
    else if(dispatch){
      face=null;
      if(!c.delegation||!this.jobs)answer='本群没有开启后台派工，任务不会执行。';
      else{
        answer=this.jobs.groupMessage(route,raw);
        if(answer?.startsWith('已提交申请'))await this.link('reserve',{key:job.key,room:id,source:e.id}).catch(()=>{});
      }
    }else answer=requested?(face?'来了。':'本群暂未开启表情图。'):mode==='direct'?this.command(c,e):null;
    if(!answer){
      if(privateData(e.text)){if(indirect)return;answer='这条消息可能含有隐私信息，我没有交给模型处理。';}
      else{
        const memberFacts=mode==='ambient'||!c.allowMemory?[]:this.memory(id).filter(f=>f.member===e.member&&!f.paused);
        const profile=memberFacts.length?mergeMemberProfile(null,{memberId:e.member,displayName:e.senderName,
          summary:keywords(e.text,memberFacts).join('、'),relationshipNotes:memberFacts.find(f=>f.relation)?.relation||''},{now}):null;
        const memory=buildGroupMemoryBlock({memory:c.notes,profiles:profile?[{...profile,isCurrentSender:true}]:[],maxChars:2200});
        const recent=l.history.filter(m=>m.seq<=job.seq&&now-m.at<3600000&&
          (c.mode==='ambient'||m.member===e.member)).slice(-10)
          .map(m=>({发言人:m.bot?'我':m.senderName,内容:m.text}));
        const context={channel:'group',scene:mode,input:raw,allowPublic:c.publicTools===true,now};
        const tools=offered(context);
        const view={channel:'group',scene:mode,publicStyle:c.publicStyle,tools,reaction:canReact&&!tools.length};
        const data={北京时间:dayTime(now),本群资料:memory,近期对话:recent};
        if(this.social){
          job.shared=this.social.links.recall(job.key,'room',id,raw);
          if(job.shared.entries.length)data.圈内已发布资料=job.shared.entries;
        }
        if(mode!=='ambient')Object.assign(data,{提问人:e.senderName,当前发言:groupContent(e),引用:e.ref||''});
        try{
          const result=await withTools(this.generate,front(publicCharacter(c),view,data),context,tools);
          const parsed=splitFace(result.reply);
          answer=parsed.text;
          if(canReact&&!tools.length&&!severe.test(answer)&&answer.length<190)face=parsed.face;
        }catch(err){
          if(this.validJob(job))this.updateStats(id,{state:err.message==='sign-in'?'sign_in':'model'});
          return;
        }
      }
    }
    if(!this.validJob(job))return;
    if(indirect&&quiet(this.config(id),dayTime(this.clock()).time))return;
    if(indirect)answer=parseAmbientResult(answer).text;
    if(!answer||answer.includes('[SKIP]')){this.updateStats(id,{state:'skip'});return;}
    answer=answer.slice(0,1300);
    const sendId=ownerKey(JSON.stringify([job.key,id,e.id,mode]));
    let receipt;
    const submit=()=>this.link('send',{key:job.key,room:id,source:e.id,id:sendId,text:answer,mention:mode==='direct'});
    try{receipt=await (this.social?this.social.s.deliver({id:sendId,account:job.key,scope:id,source:e.id,valid:()=>this.validJob(job)},submit):submit());}
    catch(err){receipt={state:['policy','send_refused','source_expired'].includes(err.code)?'failed':'needs_review'};}
    this.social?.s.mark(job.key,e.id,receipt.state);
    if(!this.validJob(job))return;
    const fresh=this.stats(id);
    if(receipt.state==='accepted'){
      if(!privateData(answer)&&!job.shared?.entries?.length)l.history.push({member:e.member,senderName:c.name,text:answer.slice(0,450),at:this.clock(),bot:true,seq:job.seq});
      this.updateStats(id,{state:'accepted',delivered:fresh.delivered+1,repliedAt:this.clock()});
      if(face&&this.validJob(job)&&this.config(id).stickers!=='off'){
        const pick=await this.social?.gallery.resolve({account:job.key,kind:'room',target:id},face);
        if(!this.validJob(job)||pick&&!pick.valid())return;
        const imageId=ownerKey(sendId+'-face');
        const sendImage=()=>this.link('reaction',{key:job.key,room:id,source:e.id,id:imageId,face,asset:pick?.asset});
        const image=await (this.social?this.social.s.deliver({id:imageId,account:job.key,scope:id,source:e.id,
          valid:()=>this.validJob(job)&&(!pick||pick.valid())},sendImage):sendImage().catch(()=>({state:'failed'})));
        if(this.validJob(job))this.updateStats(id,{lastFace:this.clock(),faceReceipt:image.state});
      }
    }else this.updateStats(id,{state:receipt.state||'needs_review'});
  }
  async step(){
    await this.check();
    const key=this.key;
    if(!key)return;
    if(!this.grantedAt||this.clock()-this.grantedAt>30000)await this.grant();
    if(!this.enabledIds.size&&!this.social?.direct.active.size)return;
    const ck='group-cursor:'+key;
    let after=this.st.get(ck);
    if(!decimal(after)){
      const head=await this.link('head',{key});this.st.set(ck,head.cursor);return;
    }
    const res=await this.link('pull',{key,after});
    if(!decimal(res.cursor))throw Error('invalid cursor');
    // Process hand-off and revocation before any model work from this page.
    for(const item of res.items){
      if(!this.social)continue;
      if(item.kind==='removed'){await this.social.direct.revoke(key,item.peer);this.grantedAt=0}
      if(item.kind==='handoff'){
        if(item.room){
          this.social.s.pause(key,item.room);this.release(item.room);
          this.jobs?.revokeRoom(key,item.room);this.actions?.revoke(key,item.room);
        }else this.social.direct.takeover(key,item);
      }
    }
    for(const item of res.items){
      if(item.kind==='direct')this.social?.direct.observe(key,item);
      else if(!item.kind||item.kind==='group')this.observe(item);
    }
    if(after!==res.cursor)this.st.set(ck,res.cursor);
    if(res.reset)this.problem='已从最新消息恢复，跳过了过期事件。';
    return !!res.more;
  }
  start(){
    if(this.running)return;
    this.running=true;
    const loop=async()=>{
      let more=false;
      try{more=await this.serialized(()=>this.step());}
      catch(e){
        this.grantedAt=0;
        if(e.code!=='grant_required'){
          this.problem='群聊通道正在重连。';this.state='offline';this.release();this.enabledIds.clear();
        }
      }
      if(this.running)this.next=setTimeout(loop,more?100:this.key&&(this.enabledIds.size||this.social?.direct.active.size)?1800:6000);
    };
    void loop();
  }
  stop(){this.running=false;clearTimeout(this.next);this.release();}
}
