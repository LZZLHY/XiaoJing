// Only this process can reach the Rust daemon. No generic passthrough is exposed.
import {WechatGate} from '../native/gate.mjs';
import {safeMedia} from '../native/media.mjs';
import {DirectThreads,peerId} from '../native/direct.mjs';
import {createHash,randomUUID} from 'node:crypto';
import {setTimeout as wait} from 'node:timers/promises';
import {AgentWechatClient} from '../vendor/groups/agent-wechat-client.mjs';
import {validFace,stickerFile} from '../fish/faces.mjs';

export const HUB='http://127.0.0.1:6174';
export const ACCOUNT='fish';
const base='/v1/accounts/'+ACCOUNT;
const pending=new Set(['queued','running','starting','submitting','resuming','awaiting_scan','awaiting_approval','authenticating']);
const roomId=s=>typeof s==='string' && /^[A-Za-z0-9_.-]{1,128}@chatroom$/.test(s);
const decimal=s=>typeof s==='string' && /^\d{1,19}$/.test(s);
const digest=s=>createHash('sha256').update(s).digest('hex');
const identity=(user,id)=>digest(JSON.stringify([user,id]));
const validId=id=>typeof id==='string' && id.length>0 && id.length<=1536 && !/[\/\\\x00-\x1f]/.test(id) && id!=='.' && id!=='..';
const clean=(s,n=75)=>typeof s==='string'?s.replace(/[\x00-\x1f\u202a-\u202e\u2066-\u2069]/g,' ').trim().slice(0,n):'';
const safeCode=s=>/^([a-z_0-9-]{1,48})$/.test(s)?s:'upstream';
const safeError=code=>Object.assign(Error('group channel'),{code});
export class NativeChannel {
  constructor(token,fetchImpl=fetch,clock=Date.now){
    this.token=token;this.fetch=fetchImpl;this.clock=clock;
    this.client=new AgentWechatClient({baseUrl:HUB,accountId:ACCOUNT,token,fetchImpl,timeoutMs:12000});
    this.actions=new WechatGate(this);this.safeMedia=safeMedia;this.direct=new DirectThreads(this);this.changeRooms=new Set();this.current=null;this.directory=new Map();this.people=new Map();this.active=null;
    this.permitted=new Set();this.imageRooms=new Set();this.jobRooms=new Set();this.reserved=new Map();this.sources=new Map();this.verifiedAt=0;this.syncPending=null;this.generation=0;
  }
  async request(path,{method='GET',body,key,png=false,raw,mime,discard=false,photo=false}={}){
    const res=await this.fetch(HUB+path,{method,redirect:'error',signal:AbortSignal.timeout(12000),
      headers:{Authorization:'Bearer '+this.token,Accept:photo||discard?'image/*':png?'image/png':'application/json',
      ...(key?{'Idempotency-Key':key}:{}),...(raw?{'Content-Type':mime}:body?{'Content-Type':'application/json'}:{})},
      ...(raw?{body:raw}:body?{body:JSON.stringify(body)}:{})});
    if(!res.ok){const data=await res.json().catch(()=>({}));throw Object.assign(safeError(safeCode(data?.error?.code||'upstream')),{status:res.status});}
    if(discard){await res.body?.cancel();return {ok:true}}
    if(photo){
      if(!res.headers.get('content-type')?.startsWith('image/'))throw safeError('image_unavailable');
      const parts=[];let size=0;
      for await(const chunk of res.body){size+=chunk.length;if(size>10*1024*1024)throw safeError('image_unavailable');parts.push(chunk)}
      return Buffer.concat(parts);
    }
    if(png){
      const image=Buffer.from(await res.arrayBuffer());
      if(image.length>450000||image.subarray(0,8).toString('hex')!=='89504e470d0a1a0a')throw safeError('invalid_qr');
      return 'data:image/png;base64,'+image.toString('base64');
    }
    return res.status===204?{}:res.json();
  }
  async init(){
    const list=await this.client.listAccounts();
    if(!list.some(a=>a.id===ACCOUNT)){
      if(list.length)throw safeError('unexpected_profile');
      await this.request('/v1/accounts',{method:'POST',body:{id:ACCOUNT,alias:'fish-groups'}});
    }
    return this.check();
  }
  reset(){
    this.direct.reset();this.actions.reset();this.changeRooms.clear();this.generation++;this.directory.clear();this.people.clear();this.permitted.clear();this.imageRooms.clear();this.jobRooms.clear();this.reserved.clear();this.sources.clear();this.verifiedAt=0;this.syncPending=null;
  }
  async check(){
    const a=await this.client.getAccount();
    const online=a?.authenticated===true && a.connection==='online' && validId(a.ownUsername);
    const key=online?digest(a.ownUsername):'';
    if(this.current?.key!==key)this.reset();
    this.current={key,me:online?a.ownUsername:'',online,
      state:online?'online':a?.connection==='reconnecting'?'reconnecting':'signed_out',
      ready:a?.contactSyncReady===true,transport:clean(a?.incomingTransport,30)};
    return this.current;
  }
  async authorized(key){
    const acc=await this.check();
    if(!acc.online||acc.key!==key)throw safeError('not_connected');
    return acc;
  }
  async status(){
    const a=await this.check();
    return {state:a.state,key:a.key,ready:a.ready,version:'4.18.0',pairing:!!this.active&&!a.online};
  }
  async start(){
    if((await this.check()).online)throw safeError('already_online');
    if(this.active)await this.cancel();
    const op=await this.request(base+'/auth/login',{method:'POST',key:randomUUID(),body:{
      strategy:'qr',allowQr:true,timeoutSeconds:210,qrRefresh:{mode:'auto',maxRefreshes:2}}});
    if(!validId(op.id))throw safeError('login_unavailable');
    this.active=op.id;
    return {state:'starting'};
  }
  async pairing(){
    const id=this.active;
    if(!id)return {state:(await this.check()).online?'online':'cancelled'};
    const endpoint=base+'/account-operations/'+encodeURIComponent(id);
    const op=await this.request(endpoint);
    if(this.active!==id)return {state:'cancelled'};
    if(op.state==='succeeded'||(await this.check()).online){
      this.active=null;return {state:'online'};
    }
    if(!pending.has(op.state)){
      this.active=null;return {state:'failed',reason:safeCode(op.result?.error?.code||op.result?.code||op.state)};
    }
    if(op.state==='awaiting_approval')return {state:'scanned'};
    const gen=op.result?.qrGeneration;
    if(op.result?.qrAvailable&&Number.isSafeInteger(gen)){
      try{
        const image=await this.request(endpoint+'/qr?generation='+gen,{png:true});
        return this.active===id?{state:'pending',image,generation:gen}:{state:'cancelled'};
      }catch(e){if(!['login_challenge_superseded','login_challenge_unavailable'].includes(e.code))throw e;}
    }
    return {state:'starting'};
  }
  async cancel(){
    const id=this.active;this.active=null;
    if(id)await this.request(base+'/account-operations/'+encodeURIComponent(id),{method:'DELETE'}).catch(()=>{});
    return {ok:true};
  }
  async logout(){
    await this.cancel();this.reset();
    const wasOnline=(await this.check()).online;
    if(wasOnline){
      let op=await this.request(base+'/logout',{method:'POST',body:{},key:randomUUID()});
      for(let i=0;i<16&&validId(op?.id)&&pending.has(op.state);i++){
        await wait(500);
        op=await this.request(base+'/account-operations/'+encodeURIComponent(op.id));
      }
      if(op.state!=='succeeded')throw safeError('logout_unconfirmed');
    }else{
      await this.request(base+'/auth/disconnect',{method:'POST',body:{}});
    }
    return this.status();
  }
  async pages(which){
    const out=[];let cursor=null;
    for(let i=0;i<80;i++){
      const q=new URLSearchParams({limit:'100'});
      if(which==='threads')q.set('kind','group');
      if(cursor)q.set('cursor',cursor);
      const page=await this.request(base+'/'+which+'?'+q);
      const list=page?.items??[];
      for(const x of list){
        if(!roomId(x?.id))continue;
        const label=clean(x.displayName||x.remark||x.name);
        out.push({id:x.id,left:x.isInGroup===false,name:label===x.id?'':label,myName:clean(x.myDisplayName)});
      }
      if(!page.nextCursor||page.nextCursor===cursor)break;
      cursor=page.nextCursor;
    }
    return out;
  }
  async refresh(account,force=false){
    if(!force&&this.verifiedAt&&this.clock()-this.verifiedAt<120000)return;
    if(this.syncPending)return this.syncPending;
    const rev=this.generation;
    const job=(async()=>{
      const [threads,groups]=await Promise.allSettled([this.pages('threads'),this.pages('groups')]);
      if(rev!==this.generation||account.key!==this.current?.key)throw safeError('account_changed');
      if(threads.status!=='fulfilled'&&groups.status!=='fulfilled')throw safeError('directory_unavailable');
      const map=new Map();
      for(const list of [threads.value||[],groups.value||[]])for(const row of list){
        const key=identity(account.me,row.id),old=map.get(key);
        if(row.left){map.delete(key);continue;}
        map.set(key,{...row,key,name:row.name||old?.name||'未命名群聊',myName:row.myName||old?.myName||''});
      }
      this.directory=map;this.verifiedAt=this.clock();
    })();
    this.syncPending=job;
    try{await job;}finally{if(this.syncPending===job)this.syncPending=null;}
  }
  async rooms(key){
    const acc=await this.authorized(key);
    await this.refresh(acc,true);
    return {ready:acc.ready,rooms:[...this.directory.values()].map(r=>({id:r.key,name:r.name}))};
  }
  async head(key){
    await this.authorized(key);
    const page=await this.request(base+'/events?newest=true&limit=1');
    if(!decimal(page.nextCursor))throw safeError('bad_cursor');
    return {cursor:page.nextCursor};
  }
  async grant({key,ids,reactions=[],jobs=[],peers=[],changes=[],handoff=false}){
    if(!Array.isArray(ids)||ids.length>100||!ids.every(id=>/^[a-f0-9]{64}$/.test(id)))throw safeError('policy');
    if(!ids.length){this.permitted.clear();this.imageRooms.clear();this.jobRooms.clear();this.changeRooms.clear();this.reserved.clear();this.sources.clear();}
    if(!ids.length&&!peers.length){await this.direct.grant({ready:false},[],handoff);return {count:0,ids:[],peers:[]}}
    const acc=await this.authorized(key);
    const direct=await this.direct.grant(acc,peers,handoff);
    if(ids.length)await this.refresh(acc);
    this.permitted=new Set(ids.filter(id=>this.directory.has(id)));
    this.changeRooms=new Set(changes.filter(r=>this.permitted.has(r)));
    this.imageRooms=new Set(reactions.filter(r=>this.permitted.has(r)));
    this.jobRooms=new Set(jobs.filter(r=>this.permitted.has(r)));
    for(const [source,s] of this.reserved)if(!this.jobRooms.has(s.room)||s.expiry<=this.clock())this.reserved.delete(source);
    return {count:this.permitted.size,ids:[...this.permitted],...direct};
  }
  async members(room,own,who){
    let names=this.people.get(room.id);
    if(!names||this.clock()-names.at>600000){
      const by=new Map();let cursor;
      try{
        for(let i=0;i<8;i++){
          const p=new URLSearchParams({limit:'100'});if(cursor)p.set('cursor',cursor);
          const page=await this.request(base+'/groups/'+encodeURIComponent(room.id)+'/members?'+p);
          for(const m of page.items||[]){
            const label=clean(m.roomDisplayName||m.displayName||m.nickname||m.mentionName||m.alias,36);
            if(label&&validId(m.id))by.set(m.id,label);
            if(label&&validId(m.username))by.set(m.username,label);
          }
          if(!page.nextCursor||page.nextCursor===cursor||by.has(who)&&by.has(own))break;cursor=page.nextCursor;
        }
      }catch{/* Some groups are absent from contacts. A pseudonym is sufficient. */}
      names={by,at:this.clock()};this.people.set(room.id,names);
    }
    return {senderName:names.by.get(who)||'',selfName:names.by.get(own)||room.myName||''};
  }
  async pull({key,after}){
    const a=await this.authorized(key);
    if(!decimal(after))throw safeError('bad_cursor');
    if(!this.permitted.size&&!this.direct.active.size)throw safeError('grant_required');
    for(const [k,s] of this.sources)if(s.expiry<=this.clock()||!this.permitted.has(s.room))this.sources.delete(k);
    let page;
    try{page=await this.request(base+'/events?after='+after+'&limit=50');}
    catch(e){if(e.code==='event_cursor_expired')return {...await this.head(key),items:[],reset:true};throw e;}
    if(!decimal(page.nextCursor))throw safeError('bad_cursor');
    const items=[];
    for(const ev of page.items||[]){
      const d=ev.data;
      if(ev.kind==='group.updated'&&roomId(d?.groupId)){this.people.delete(d.groupId);this.verifiedAt=0;}
      if(!decimal(ev.cursor)||BigInt(ev.cursor)<=BigInt(after)||!d)continue;
      const rid=roomId(d.threadId)?identity(a.me,d.threadId):'';
      const control=await this.direct.control(a,ev,rid);
      if(control){items.push(control);continue}
      if(ev.kind!=='message.committed'||d.direction!=='incoming'||!validId(d.messageId))continue;
      if(!rid){
        try{const e=await this.direct.incoming(a,ev);if(e)items.push(e)}
        catch(e){if(![404,410].includes(e.status)&&!['not_found','contact_not_found','thread_not_found'].includes(e.code))throw e}
        continue;
      }
      if(this.direct.paused(rid))continue;
      if(!this.permitted.has(rid)||!this.directory.has(rid))continue;
      const room=this.directory.get(rid);
      let m;
      try{m=await this.client.getMessage(d.messageId);}
      catch(e){if(e.status===404||e.status===410)continue;throw e;}
      if(!m||m.id!==d.messageId||m.accountId!==ACCOUNT||m.threadId!==room.id||m.direction!=='incoming'||m.senderId===a.me||!validId(m.senderId)||
        ![1,49].includes(Number(m.type))||(Number(m.type)===49&&!m.quote)||m.recall||!clean(m.body))continue;
      const at=Date.parse(m.createdAt);
      if(!Number.isFinite(at)||at<this.clock()-180000||at>this.clock()+60000)continue;
      const member=identity(rid,m.senderId);
      const addressed=m.mentions?.self===true||m.mentions?.userIds?.includes?.(a.me)===true;
      const quoted=m.quote?.direction==='outgoing'&&m.quote?.senderId===a.me;
      const {senderName,selfName}=await this.members(room,a.me,m.senderId);
      const text=m.body.trim().slice(0,3500);
      this.sources.set(digest(d.messageId),{room:rid,user:m.senderId,mentioned:addressed,quote:m.quote?{serverId:m.quote.serverId,type:m.quote.type,sender:m.quote.senderId}:null,expiry:this.clock()+360000});
      if(this.sources.size>1000)this.sources.delete(this.sources.keys().next().value);
      items.push({kind:'group',room:rid,id:digest(d.messageId),seq:ev.cursor,at,member,actor:peerId(a.me,m.senderId),
        senderName:senderName||'群友 '+member.slice(0,4),selfName,mentions:addressed,quoted,text,
        ref:quoted?clean(m.quote?.embeddedText||m.quote?.body||m.quote?.content||m.quote?.text,240):''});
    }
    if(this.current?.key!==key)throw safeError('account_changed');
    return {cursor:page.nextCursor,items,more:page.items?.length===50};
  }
  async joined(room,source,{reserved=false}={}){
    const target=this.directory.get(room),ref=(reserved?this.reserved:this.sources).get(source);
    if(!target||ref?.room!==room||ref.expiry<=this.clock()||!this.permitted.has(room)||this.direct.paused(room))return false;
    if(!this.direct.handoff)return true;
    const key=this.current?.key;
    const path=base+'/groups/'+encodeURIComponent(target.id);
    const g=await this.request(path);
    if(g?.id!==target.id||g.isInGroup!==true)return false;
    if(reserved){
      const lookup=await this.request(path+'/members/'+encodeURIComponent(ref.user));
      if(lookup.state!=='present'||lookup.username!==ref.user||lookup.groupId!==target.id)return false;
    }
    return this.current?.key===key&&this.permitted.has(room)&&!this.direct.paused(room)&&ref.expiry>this.clock();
  }
  async checkJob({key,room,source,member}){
    await this.authorized(key);
    const ref=this.reserved.get(source);
    if(!ref||identity(room,ref.user)!==member||!this.jobRooms.has(room))return {ok:false};
    return {ok:await this.joined(room,source,{reserved:true})};
  }
  async send({key,room,id,text,source,mention}){
    const a=await this.authorized(key);
    if(this.direct.paused(room)||!this.permitted.has(room)||!this.directory.has(room)||!/^[a-f0-9]{64}$/.test(id)||
        typeof text!=='string'||!text.trim()||text.length>1500)throw safeError('policy');
    const target=this.directory.get(room);
    const ref=this.sources.get(source);
    if(!ref||ref.room!==room||ref.expiry<=this.clock())throw safeError('source_expired');
    if(identity(a.me,target.id)!==room||!roomId(target.id)||!await this.joined(room,source)||this.current?.key!==key)throw safeError('policy');
    const idempotencyKey='tyfish-'+id;
    let result;
    try{result=await this.client.sendText({threadId:target.id,text,idempotencyKey,
      ...(mention?{mentions:{userIds:[ref.user]}}:{})});}
    catch(e){
      if(e.status>=400&&e.status<500)throw safeError('send_refused');
      result=await this.request(base+'/sends/by-idempotency-key?key='+idempotencyKey).catch(()=>null);
    }
    for(let i=0;i<10&&validId(result?.id)&&pending.has(result.state);i++){
      await wait(600);
      const next=await this.request(base+'/sends/'+encodeURIComponent(result.id)).catch(()=>null);
      if(!next)break;result=next;
    }
    this.direct.record(result);if(result?.state==='accepted')ref.answered=true;
    return {state:['accepted','failed','cancelled'].includes(result?.state)?result.state:'needs_review'};
  }
  async reaction({key,room,id,source,face,asset}){
    const a=await this.authorized(key);
    const ref=this.sources.get(source),target=this.directory.get(room);
    const granted=()=>!this.direct.paused(room)&&this.current?.key===key&&this.permitted.has(room)&&this.imageRooms.has(room)&&
      target&&identity(a.me,target.id)===room&&ref?.room===room&&ref.answered&&
      ref.expiry>this.clock()&&this.sources.get(source)===ref;
    if(!granted()||ref.reacted||!validFace(face)||!/^[a-f0-9]{64}$/.test(id))throw safeError('policy');
    ref.reacted=true;
    const file=asset?safeMedia(asset):stickerFile(face);
    const data=await this.client.uploadMedia({name:file.fileName,bytes:file.bytes,mediaType:'image/png'});
    if(!validId(data.id)||!granted()||!await this.joined(room,source)||!granted())throw safeError('policy');
    let job=await this.request(base+'/sends',{method:'POST',key:'tyfish-'+id,
      body:{threadId:target.id,sourceId:data.id,kind:'image'}});
    for(let i=0;i<13&&validId(job?.id)&&pending.has(job.state);i++){
      await wait(700);
      job=await this.request(base+'/media-jobs/'+encodeURIComponent(job.id));
    }
    this.direct.record(job);return {state:['accepted','failed','cancelled'].includes(job?.state)?job.state:'needs_review'};
  }
  async reserve({key,room,source}){
    await this.authorized(key);
    const ref=this.sources.get(source);
    if(!ref||ref.room!==room||!this.permitted.has(room)||!this.jobRooms.has(room)||ref.expiry<=this.clock()||
      this.reserved.has(source)||this.reserved.size>=40)throw safeError('policy');
    this.reserved.set(source,{room,user:ref.user,expiry:this.clock()+70*60000});
    return {ok:true};
  }
  async publish({key,room,id,source,text}){
    const a=await this.authorized(key),ref=this.reserved.get(source),target=this.directory.get(room);
    if(this.direct.paused(room)||!target||!ref||ref.room!==room||!this.jobRooms.has(room)||!this.permitted.has(room)||ref.expiry<=this.clock()||
        identity(a.me,target.id)!==room||!roomId(target.id)||typeof text!=='string'||!text.trim()||text.length>1300||
        !/^[a-f0-9]{64}$/.test(id))return {state:'blocked'};
    if(!await this.joined(room,source,{reserved:true})||this.reserved.get(source)!==ref||!this.jobRooms.has(room))return {state:'blocked'};
    this.reserved.delete(source);
    let result=await this.client.sendText({threadId:target.id,text,idempotencyKey:'tyfish-release-'+id});
    for(let i=0;i<10&&validId(result?.id)&&pending.has(result.state);i++){
      await wait(600);result=await this.request(base+'/sends/'+encodeURIComponent(result.id));
    }
    this.direct.record(result);return {state:['accepted','failed','cancelled'].includes(result?.state)?result.state:'needs_review'};
  }
  async dispatch(cmd,b={}){
    if(['targets','prepare','commit','discard','operation','preview-image'].includes(cmd))return this.actions.dispatch(cmd,b);
    if(cmd==='friends')return this.direct.list(b);
    if(cmd==='direct')return this.direct.send(b);
    if(cmd==='eligible')return this.direct.eligible(b);
    if(cmd==='status')return this.status();
    if(cmd==='login')return this.start();
    if(cmd==='pair')return this.pairing();
    if(cmd==='cancel')return this.cancel();
    if(cmd==='logout')return this.logout();
    if(cmd==='rooms')return this.rooms(b.key);
    if(cmd==='head')return this.head(b.key);
    if(cmd==='grant')return this.grant(b);
    if(cmd==='pull')return this.pull(b);
    if(cmd==='send')return this.send(b);
    if(cmd==='reaction')return this.reaction(b);
    if(cmd==='check-job')return this.checkJob(b);
    if(cmd==='reserve')return this.reserve(b);
    if(cmd==='publish')return this.publish(b);
    throw safeError('unknown');
  }
}
