import {randomBytes,randomInt} from 'node:crypto';
import {hex,uid,hash,line,requireRule} from './store.mjs';
import {library} from '../fish/characters.mjs';
const day=86400000;
const code=()=>String(randomInt(100000,1000000));
const cleanName=s=>String(s||'好友').replace(/[\x00-\x1f\u202a-\u202e\u2066-\u2069]/g,' ').slice(0,54);
const maxTenants=100;
const intake=new Set(['active','invited','public']);
const windowMs=30*60000;
export class Access{
  constructor({store,rooms,registry,agents,links}){
    this.s=store;this.rooms=rooms;this.registry=registry;this.agents=agents;this.links=links;
    this.erasePending=new Set();this.sessions=new Map();this.proofs=new Map();this.known=new Map();this.active=new Set();
    this.portalCodes=new Map();this.portals=new Map();this.busy=new Set();
  }
  get account(){return this.rooms.key||''}
  global(account=this.account){return this.s.st.get('direct-switch:'+account,{enabled:false,since:'0',at:0,epoch:0})}
  row(account,peer){
    if(!hex(account)||!hex(peer))return null;
    const v=this.s.one('SELECT * FROM social_access WHERE account=? AND peer=?',account,peer);
    return !v?null:{...v,policy:JSON.parse(v.policy)};
  }
  bySpace(space){
    const r=this.s.one('SELECT account,peer FROM social_access WHERE space=?',space);
    return r?this.row(r.account,r.peer):null;
  }
  all(account=this.account){return this.s.all('SELECT peer FROM social_access WHERE account=?',account).map(x=>this.row(account,x.peer))}
  knownLabel(key,peer){return this.s.one('SELECT label FROM social_people WHERE account=? AND peer=?',key,peer)?.label||'微信好友'}
  present(row){
    const s=this.s,p=row.policy;
    return {peer:row.peer,label:this.knownLabel(row.account,row.peer),state:row.state,mode:p.mode,invite:!!p.invite,
      preset:p.preset,name:p.name,style:p.style,cap:p.cap,tools:p.tools,days:p.days,expires:row.expires,
      grants:this.registry.granted(row.account,'person',row.peer),usage:s.usage(row.space),allowed:this.active.has(row.peer),
      takeover:s.paused(row.account,row.peer),revision:row.revision};
  }
  async directory(b){
    const key=this.account;requireRule(hex(key),'请先确认微信小号已登录');
    const page=await this.rooms.link('friends',{key,search:b.search||'',offset:b.offset||0});
    requireRule(this.account===key,'微信账号已发生变化');
    for(const v of page.items)if(hex(v.id))this.known.set(v.id,{account:key,label:cleanName(v.label),until:this.s.now()+300000});
    return page;
  }
  available(row,readOnly=false){
    if(!row||!this.global(row.account).enabled||this.account!==row.account||this.rooms.state!=='online'||
      row.expires<=this.s.now()||this.s.paused(row.account,row.peer))return false;
    return (intake.has(row.state)||readOnly&&row.state==='paused')&&this.active.has(row.peer);
  }
  grants(key){
    if(!this.global(key).enabled)return [];
    return this.all(key).filter(v=>(intake.has(v.state)||v.state==='paused'&&v.policy.accepted)&&v.expires>this.s.now())
      .map(v=>({id:v.peer,revision:v.revision,stickers:this.registry.token('stickers',key,'person',v.peer)!=null}));
  }
  async sync(key,peers,stale=[]){
    if(this.account!==key)return;
    this.active=new Set(peers||[]);
    for(const peer of stale)await this.revoke(key,peer,'revoked');
  }
  reset(){
    this.active.clear();this.sessions.clear();this.proofs.clear();this.known.clear();
    this.portalCodes.clear();this.portals.clear();
  }
  clear(space){
    for(const map of [this.portalCodes,this.portals,this.sessions,this.proofs])for(const [id,v] of map)if(v.space===space)map.delete(id);
    void this.agents('invalidate',{space}).catch(()=>{});
  }
  async toggle(enabled){
    const key=this.account;requireRule(hex(key)&&typeof enabled==='boolean','需要已登录的微信小号');
    const old=this.global(key);if(old.enabled===enabled)return;
    const head=enabled?await this.rooms.link('head',{key}):null;
    requireRule(this.account===key&&(!enabled||/^\d{1,19}$/.test(head?.cursor)),'微信登录状态已变化');
    if(!enabled)for(const v of this.all(key))this.clear(v.space);
    const next={enabled,since:head?.cursor||'0',at:this.s.now(),epoch:old.epoch+1};
    this.s.st.set('direct-switch:'+key,next);this.active.clear();
    if(enabled&&!this.rooms.enabledIds.size)this.s.st.set('group-cursor:'+key,next.since);
    await this.rooms.grant();
  }
  async save(b){
    const key=this.account,peer=b.peer,old=this.row(key,peer),candidate=this.known.get(peer);
    requireRule(hex(key)&&hex(peer)&&(old||candidate?.account===key&&candidate.until>this.s.now()),'请从本次同步的微信好友中选择');
    requireRule(b.confirm===true&&['silent','wake','clone'].includes(b.mode)&&typeof b.invite==='boolean','请确认会话模式及开通范围');
    requireRule(b.invite||b.mode!=='silent','请至少选择普通私聊或个人助手资格');
    requireRule(Number.isInteger(b.cap)&&b.cap>=1&&b.cap<=300&&Number.isInteger(b.tools)&&b.tools>=1&&b.tools<=100,'请核对每日额度');
    requireRule(Number.isInteger(b.days)&&b.days>=1&&b.days<=365,'有效期请设为 1 至 365 天');
    requireRule(library.some(p=>p.id===b.preset),'请选择有效的公开人设');
    requireRule(old||this.all(key).filter(x=>x.state!=='revoked').length<maxTenants,'当前可开通的好友数量已达上限');
    const policy={mode:b.mode,invite:b.invite,days:b.days,name:line(b.name||'小鲸',24),style:line(b.style||'',650,true),preset:b.preset,
      cap:b.cap,tools:b.tools,accepted:false,declined:!b.invite};
    const head=await this.rooms.link('head',{key});
    requireRule(this.account===key&&/^\d{1,19}$/.test(head?.cursor),'请刷新小号同步状态');
    const now=this.s.now(),space=old?.space||uid(),revision=(old?.revision||0)+1;
    const grants=b.grants;
    requireRule(Array.isArray(grants)&&(!b.invite?grants.every(n=>n==='chat'):true),'公开分身不能使用私人空间插件');
    requireRule(b.mode==='silent'||grants.includes('chat'),'公开分身需要独立模型对话额度');
    const same=old?.state==='active'&&old.policy.accepted&&b.invite&&old.expires>now&&
      grants.every(n=>old.policy.consent?.includes(n))&&old.policy.cap===policy.cap&&old.policy.tools===policy.tools&&
      old.policy.mode===policy.mode&&old.policy.days===policy.days;
    const state=!b.invite?'public':same?'active':'invited';
    Object.assign(policy,{since:head.cursor,sinceAt:now,accepted:!!same,consent:same?old.policy.consent:[],selected:same?old.policy.selected.filter(x=>grants.includes(x)):[]});
    this.s.tx(()=>{
      this.registry.replacePerson(key,peer,grants);
      if(old)this.s.deny('access',key,space,old.revision);
      const label=candidate?.account===key?candidate.label:this.knownLabel(key,peer);
      this.s.person(key,peer,label);
      this.s.run('INSERT OR REPLACE INTO social_access VALUES(?,?,?,?,?,?,?)',key,peer,space,revision,state,now+b.days*day,JSON.stringify(policy));
      this.s.audit('service',space,state);
    });
    this.clear(space);this.active.delete(peer);
    if(!this.rooms.enabledIds.size&&this.grants(key).length<=1)this.s.st.set('group-cursor:'+key,head.cursor);
    await this.rooms.grant();
    return this.present(this.row(key,peer));
  }
  update(row,state,policy){
    requireRule(row&&this.row(row.account,row.peer)?.revision===row.revision,'该授权已发生变化');
    this.s.tx(()=>{
      this.s.deny('access',row.account,row.space,row.revision);
      this.s.run('UPDATE social_access SET state=?,revision=?,policy=? WHERE space=?',state,row.revision+1,JSON.stringify(policy),row.space);
    });
    this.clear(row.space);this.active.delete(row.peer);
    this.s.audit('service',row.space,state);
    return this.row(row.account,row.peer);
  }
  async revoke(account,peer,state='revoked'){
    const row=this.row(account,peer);
    if(!row||row.state==='revoked')return;
    const policy={...row.policy};
    if(state==='revoked'){policy.accepted=false;policy.selected=[];policy.consent=[]}
    this.update(row,state,policy);
    if(state==='revoked'){
      this.s.run('UPDATE social_access SET expires=MIN(expires,?) WHERE space=?',this.s.now(),row.space);
      for(const c of this.links.list(account,peer))this.links.change(account,c.id,'person',peer,false);
      for(const r of this.links.records(account,peer))this.links.withdraw(account,peer,r.id);
      this.registry.replacePerson(account,peer,[]);
    }
    await this.agents('invalidate',{space:row.space}).catch(()=>{});
  }
  async erase(row){
    requireRule(row&&this.row(row.account,row.peer)?.space===row.space);
    await this.revoke(row.account,row.peer);
    this.clear(row.space);
    // A tombstone wins over backups even if the separate storage service is down.
    this.s.log.prepare('INSERT OR REPLACE INTO erase_spaces VALUES(?,?)').run(row.space,this.s.now());
    this.s.deny('erase',row.account,row.peer,row.space);
    this.s.run('DELETE FROM permission_requests WHERE space=?',row.space);
    this.s.run('DELETE FROM usage_ledger WHERE payer=?',row.space);
    const done=await this.agents('erase',{space:row.space}).then(()=>true,()=>false);
    if(!done)this.erasePending.add(row.space);
    return {deleted:done,pending:!done};
  }
  selected(row){
    const allowed=this.registry.granted(row.account,'person',row.peer);
    if(row.state==='public'||row.state==='invited')return allowed.filter(n=>n==='chat'&&row.policy.mode!=='silent');
    if(row.state!=='active')return [];
    const selected=allowed.filter(n=>row.policy.consent?.includes(n)&&row.policy.selected?.includes(n));
    return selected.filter(n=>this.registry.list.get(n).dependencies.every(d=>selected.includes(d))&&(n!=='gallery'||selected.includes('stickers')));
  }
  scope(row){
    const grants=this.selected(row),{space,expires}=row;
    const tokens=grants.map(n=>this.registry.token(n,row.account,'person',row.peer));
    const epoch=hash([space,row.revision,row.state,this.global(row.account).epoch,expires,grants,tokens]);
    return {space,epoch,grants,expires,readOnly:row.state==='paused'};
  }
  async lease({space,epoch,bucket}){
    if(!hex(space,32)||!hex(epoch)||!['probe','export','model','tool','jobs','compute','weather','research'].includes(bucket))return false;
    const row=this.bySpace(space);
    if(!this.available(row,bucket==='export')||this.scope(row).epoch!==epoch)return false;
    const result=await this.rooms.link('eligible',{key:row.account,peer:row.peer,revision:row.revision}).catch(()=>({allowed:false}));
    const next=this.bySpace(space);
    if(!result.allowed||!this.available(next,bucket==='export')||this.scope(next).epoch!==epoch)return false;
    if(['probe','export'].includes(bucket))return true;
    const required=bucket==='model'?'chat':bucket;
    if(bucket!=='tool'&&!this.selected(next).includes(required))return false;
    if(bucket==='model')return this.s.charge(space,'model',next.policy.cap);
    if(['weather','research','jobs','compute'].includes(bucket)&&!this.s.charge(space,bucket,this.registry.list.get(bucket).daily))return false;
    return this.s.charge(space,'tools',next.policy.tools);
  }
  instruction(row){
    const names=this.registry.granted(row.account,'person',row.peer).map(k=>this.registry.list.get(k).label).join('、')||'仅管理指令';
    return '这是独立 AI 助手服务。可用功能为'+names+'。每日模型调用 '+row.policy.cap+' 次，工具 '+row.policy.tools+' 次。有效至 '+new Date(row.expires+28800000).toISOString().slice(0,10)+'。微信号持有人可能从原生客户端看到发来的消息，管理员掌管服务器。会话内容按需交给独立 DeepSeek 服务，外部工具只使用本次必要参数。私有数据保留至本人删除或授权结束后 7 天，任务保留 7 天。可在个人工作台导出、暂停或删除。';
  }
  issue(row,action){
    const value=code();
    this.proofs.set(row.space,{space:row.space,action,value,until:this.s.now()+300000,revision:row.revision,attempts:0,
      grants:this.registry.granted(row.account,'person',row.peer)});
    return value;
  }
  consume(row,action,value){
    const p=this.proofs.get(row.space);
    requireRule(p&&p.action===action&&p.until>this.s.now()&&p.revision===row.revision&&p.attempts++<5&&p.value===value,'确认码错误或已过期，请重新申请。');
    this.proofs.delete(row.space);return p.grants;
  }
  enter(row){
    requireRule(row?.state==='active'&&row.policy.accepted);
    this.sessions.set(row.peer,{space:row.space,revision:row.revision,until:this.s.now()+windowMs});
  }
  inside(row,touch=false){
    const m=this.sessions.get(row.peer);
    if(row.state!=='active'||m?.space!==row.space||m.revision!==row.revision||m.until<=this.s.now()){this.sessions.delete(row.peer);return false}
    if(touch)m.until=this.s.now()+windowMs;return true;
  }
  oneTime(row){
    requireRule(row.policy.accepted&&['active','paused'].includes(row.state));
    for(const [k,v] of this.portalCodes)if(v.space===row.space)this.portalCodes.delete(k);
    const secret=randomBytes(18).toString('base64url');
    this.portalCodes.set(hash(secret),{space:row.space,revision:row.revision,until:this.s.now()+300000});
    return secret;
  }
  async portalLogin(code){
    requireRule(typeof code==='string'&&/^[A-Za-z0-9_-]{24}$/.test(code),'登录码无效或已过期。');
    const token=hash(code),m=this.portalCodes.get(token);
    this.portalCodes.delete(token);
    requireRule(m?.until>this.s.now(),'登录码无效或已过期。');
    const row=this.bySpace(m.space);
    requireRule(this.available(row,true)&&row.revision===m.revision&&row.policy.accepted);
    const scope=this.scope(row);requireRule(await this.lease({...scope,bucket:scope.readOnly?'export':'probe'}));
    const session=randomBytes(32).toString('hex');
    this.portals.set(hash(session),{...m,until:this.s.now()+windowMs});return {session};
  }
  portalRow(session){
    requireRule(hex(session));const m=this.portals.get(hash(session));
    requireRule(m?.until>this.s.now(),'登录已失效，请重新获取一次性登录码。');
    const row=this.bySpace(m.space);
    requireRule(this.available(row,true)&&row.policy.accepted&&m.revision===row.revision);
    return row;
  }
  async cleanup(){
    for(const map of [this.known,this.sessions,this.proofs,this.portals,this.portalCodes])for(const [k,v] of map)if(v.until<=this.s.now())map.delete(k);
    for(const v of this.s.all('SELECT * FROM social_access WHERE expires<=?',this.s.now())){
      const row=this.row(v.account,v.peer);
      if(v.expires+7*day<=this.s.now())await this.erase(row);
      else if(v.state!=='revoked')await this.revoke(v.account,v.peer);
    }
  }
}
