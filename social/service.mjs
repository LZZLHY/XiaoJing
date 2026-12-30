import {SocialStore,hex,hash,requireRule} from './store.mjs';
import {Circles} from './circles.mjs';
import {Registry} from '../extensions/registry.mjs';
import {Turns} from '../extensions/turns.mjs';
import {Gallery} from '../extensions/gallery.mjs';
import {DirectHost} from './direct.mjs';
import {agents as guestCall} from '../core/rpc.mjs';
import {library} from '../fish/characters.mjs';
const personalOps=new Set(['profile','export','role','memory','record','document','submit','cancel','turn']);
export class Social{
  constructor(st,rooms,{clock=Date.now,revocations=':memory:',agents=guestCall,owner=()=>'',notify,provider}={}){
    this.s=new SocialStore(st,{clock,revocations});this.rooms=rooms;this.owner=owner;this.agents=agents;
    this.links=new Circles(this.s);this.registry=new Registry(this.s);
    this.gallery=new Gallery(this.registry,provider);this.game=new Turns(this.registry);
    this.s.log.exec('CREATE TABLE IF NOT EXISTS erase_spaces(space TEXT PRIMARY KEY,stamp INTEGER NOT NULL)');
    this.s.db.exec('CREATE TABLE IF NOT EXISTS permission_requests(space TEXT,plugin TEXT,stamp INTEGER,status TEXT,PRIMARY KEY(space,plugin))');
    this.direct=new DirectHost({store:this.s,rooms,registry:this.registry,links:this.links,gallery:this.gallery,agents,
      onRequest:async(row,plugin)=>{
        this.s.run("INSERT OR REPLACE INTO permission_requests VALUES(?,?,?,'waiting')",row.space,plugin.name,clock());
        void notify?.(owner(),'好友服务 · '+this.direct.knownLabel(row.account,row.peer)+' 申请「'+plugin.label+'」。可在私有面板的好友服务中调整方案。',()=>this.direct.row(row.account,row.peer)?.revision===row.revision).catch(()=>{});
      }});
    rooms.social=this;
    this.registry.onStop=(name,who)=>{
      if(name==='turns')this.game.cancel(who);
      if(name==='gallery')this.gallery.reset();
      for(const v of this.direct.all())if(!who||who.kind==='person'&&who.target===v.peer)this.direct.clear(v.space);
    };
  }
  get key(){return this.rooms.key||''}
  get privateTarget(){return hash(['owner',this.owner()])}
  ownerRecall(query=''){
    if(!hex(this.owner())||!hex(this.key))return null;
    return {account:this.key,...this.links.recall(this.key,'person',this.privateTarget,query)};
  }
  async eraseRestored(){
    for(const v of this.s.log.prepare('SELECT space FROM erase_spaces').all())this.direct.erasePending.add(v.space);
    await this.retryErasure();
  }
  async retryErasure(){
    for(const space of [...this.direct.erasePending].slice(0,12)){
      try{await this.agents('erase',{space});this.direct.erasePending.delete(space)}catch{break}
    }
  }
  stats(){
    const rows=this.direct.all();return {service:this.direct.global().enabled,authorized:this.direct.active.size,active:rows.filter(x=>x.state==='active').length,
      circles:this.links.list(this.key).length,pendingErasure:this.direct.erasePending.size,deliveryReview:this.s.one("SELECT COUNT(*) AS n FROM delivery_ledger WHERE stage='needs_review'").n,
      queue:this.direct.queue.length,working:this.direct.working.size};
  }
  snapshot(){
    const key=this.key,regs=this.registry.panel();
    return {online:hex(key),ownerTarget:hex(this.owner())?this.privateTarget:'',...this.stats(),access:this.direct.all().map(r=>this.direct.present(r)),
      roles:library.map(({id,title})=>({id,title})),circles:this.links.list(key),facts:this.links.records(key,'owner'),
      rooms:this.rooms.list().map(r=>({id:r.id,label:r.name,active:r.active})),plugins:regs.items,tools:regs.privateTools,
      grants:regs.grants.filter(g=>g.account===key||g.kind==='owner'&&g.target===this.privateTarget).map(({kind,target,name})=>({kind,target:kind==='owner'?'owner':target,name})),
      game:this.game.dashboard(key),requests:this.s.all("SELECT a.peer,r.plugin,r.stamp FROM permission_requests r JOIN social_access a ON a.space=r.space WHERE a.account=? AND r.status='waiting'",key),
      audit:this.s.all('SELECT * FROM social_audit ORDER BY rowid DESC LIMIT 40')};
  }
  async admin(method,op,b={}){
    if(method==='GET'&&op==='state')return {...this.snapshot(),provider:await this.agents('status',{}).catch(()=>({connected:false}))};
    requireRule(method==='POST');
    const k=this.key,access=this.direct,registry=this.registry;
    if(op==='friends')return access.directory(b);
    if(op==='provider-test'){
      const pick=await this.gallery.resolve({account:this.privateTarget,kind:'owner',target:this.privateTarget},'wink',{probe:true});
      return {ok:!!pick,source:pick?.source,license:pick?.license};
    }
    if(op==='switch')await access.toggle(b.enabled);
    else if(op==='save'){
      await access.save(b);
      const item=access.row(k,b.peer);
      this.s.run("UPDATE permission_requests SET status='reviewed' WHERE space=?",item.space);
    }else if(op==='pause'||op==='revoke'){
      requireRule(access.row(k,b.peer));
      await access.revoke(k,b.peer,op==='pause'?'paused':'revoked');await this.rooms.grant();
    }else if(op==='resume'){
      const row=access.row(k,b.peer);requireRule(row?.state==='paused'&&row.expires>this.s.now(),'请重新确认开通范围');
      const h=await this.rooms.link('head',{key:k});
      requireRule(k===this.key&&/^\d{1,19}$/.test(h.cursor));
      access.update(row,row.policy.accepted?'active':row.policy.invite?'invited':'public',{...row.policy,since:h.cursor,sinceAt:this.s.now()});
      await this.rooms.grant();
    }else if(op==='circle')this.links.create(k,b.label);
    else if(op==='binding'){
      if(b.join===true){
        if(b.kind==='room')requireRule(this.rooms.directory.has(b.target),'请先同步实际群聊列表');
        if(b.kind==='person'&&!(hex(this.owner())&&b.target===this.privateTarget))requireRule(['active','invited'].includes(access.row(k,b.target)?.state),'请先为已核验好友发放资格');
      }
      requireRule(typeof b.join==='boolean');this.links.change(k,b.id,b.kind,b.target,b.join,{ownerTarget:hex(this.owner())?this.privateTarget:undefined});
      this.game.cancel({account:k});
    }else if(op==='circle-drop'){
      requireRule(b.confirm===true);this.links.close(k,b.id);this.game.cancel({account:k});
    }else if(op==='preview')return this.links.preview(k,'owner',b);
    else if(op==='publish')this.links.publish(k,'owner',b.token);
    else if(op==='withdraw')this.links.withdraw(k,'owner',b.id);
    else if(op==='plugin'){
      requireRule(b.confirm===true,'请确认此插件会影响已授权的会话。');
      registry.configure(b.name,b.action,b.options||{});
      if(b.action==='uninstall'&&b.name==='turns'&&b.erase===true)this.game.erase(k);
    }else if(op==='grant'){
      requireRule(['room','owner'].includes(b.kind));
      if(b.kind==='room')requireRule(this.rooms.directory.has(b.target)||b.enabled===false,'请先刷新群聊列表');
      const target=b.kind==='owner'?this.privateTarget:b.target;
      registry.assign(b.name,b.kind==='owner'?target:k,b.kind,target,b.enabled);
    }else if(op==='league')this.game.bind(k,b.room,b.circle||'');
    else if(op==='appeal')this.game.resolve(k,b.id);
    else if(op==='game-export')return this.game.dashboard(k);
    else throw Error('无效的管理操作');
    return this.snapshot();
  }
  async portal(op,b){
    const d=this.direct;
    if(op==='login')return d.portalLogin(b.code);
    if(op==='logout'){d.portals.delete(hash(b.session));return {ok:true}}
    const row=d.portalRow(b.session),scope=d.scope(row),key=row.account;
    const {session:_,scope:discard,space:bad,shared:unused,...input}=b;
    if(op==='turn')requireRule(typeof b.text==='string'&&b.text.length>0&&b.text.length<=3500,'请输入 1 到 3500 个字');
    const live=()=>{const r=d.portalRow(b.session);requireRule(d.scope(r).epoch===scope.epoch);return r};
    requireRule(await d.lease({...scope,bucket:scope.readOnly?'export':'probe'}),'好友资格已变化或微信离线。');
    live();
    const canShare=scope.grants.includes('circles');
    if(op==='erase'){requireRule(b.confirm==='删除我的助手','请输入删除我的助手');return d.erase(row)}
    if(op==='overview'){
      const settings=scope.readOnly?null:await this.agents('profile',{scope});
      live();
      return {settings,paused:scope.readOnly,expires:row.expires,cap:row.policy.cap,tools:row.policy.tools,usage:this.s.usage(row.space),
        choices:this.registry.granted(key,'person',row.peer).filter(n=>row.policy.consent.includes(n)).map(n=>({name:n,label:this.registry.list.get(n).label})),
        circles:canShare?this.links.list(key,row.peer):[],visible:canShare?this.links.recall(key,'person',row.peer).entries:[],
        publications:this.links.records(key,row.peer)};
    }
    if(op==='withdraw'){this.links.withdraw(key,row.peer,b.id);return {ok:true}}
    if(scope.readOnly&&op!=='export')throw Error('已暂停服务，仅支持导出和删除资料。');
    if(op==='pause'){await d.revoke(key,row.peer,'paused');this.rooms.grantedAt=0;return {ok:true,logout:true}}
    if(op==='preferences'){
      const names=b.enabled;
      requireRule(Array.isArray(names)&&names.length<=20&&names.every(n=>row.policy.consent.includes(n)&&this.registry.token(n,key,'person',row.peer)));
      requireRule(names.every(n=>this.registry.list.get(n).dependencies.every(x=>names.includes(x)))&&(!names.includes('gallery')||names.includes('stickers')),'请一并启用所需插件');
      d.update(row,row.state,{...row.policy,selected:[...new Set(names)]});this.rooms.grantedAt=0;return {ok:true,logout:true};
    }
    if(op==='preview'){requireRule(canShare);return this.links.preview(key,row.peer,input)}
    if(op==='publish'){requireRule(canShare);return {id:this.links.publish(key,row.peer,b.token)}}
    requireRule(personalOps.has(op),'未开放此工作台操作');
    const shared=op==='turn'&&canShare?this.links.recall(key,'person',row.peer,lineForQuery(b.text)):null;
    const result=await this.agents(op,{...input,scope,shared:shared?.entries||[]});
    live();requireRule(this.links.fresh(key,shared),'所用资料已变化，本次答复已取消。');
    if(op==='export')return {...result,publications:this.links.records(key,row.peer)};
    return result;
  }
  async expire(){
    this.s.clean();this.links.sweep();this.game.expire();await this.direct.cleanup();await this.retryErasure();
  }
  close(){this.direct.stop();this.s.close()}
}
function lineForQuery(s){return String(s||'').slice(0,2400)}
