// A second audience on the same native event stream. Body lookup is deliberately
// after the whitelist, namespace, chat kind and friendship checks.
import {createHash} from 'node:crypto';
import {setTimeout as wait} from 'node:timers/promises';
import {validFace,stickerFile} from '../fish/faces.mjs';
const base='/v1/accounts/fish';
const digest=v=>createHash('sha256').update(v).digest('hex');
export const peerId=(me,peer)=>digest(JSON.stringify(['wechat',me,peer]));
const keyOK=id=>typeof id==='string'&&/^[a-f0-9]{64}$/.test(id);
const normalId=s=>typeof s==='string'&&/^[A-Za-z0-9_.-]{1,128}$/.test(s)&&!/^(\.{1,2}|filehelper|fmessage|newsapp|weixin|weixinteam|medianote|floatbottle|gh_.*)$/i.test(s);
const ordinary=c=>c?.namespace==='wechat'&&c.category==='unknown'&&c.openIm==null&&c.businessType==null&&c.businessKind==null;
export const isFriend=(p,me)=>normalId(p?.id)&&p.id===p.username&&p.id!==me&&p.relation==='friend'&&p.blocked===false&&ordinary(p.classification);
const label=s=>String(s||'微信好友').replace(/[\x00-\x1f\u202a-\u202e\u2066-\u2069]/g,' ').trim().slice(0,54);
const denied=code=>Object.assign(Error('direct'),{code:code||'policy'});
const pending=new Set(['queued','running','starting','submitting','resuming']);
const recent=(time,now)=>Number.isFinite(time)&&time>=now-180000&&time<=now+60000;
export class DirectThreads{
  constructor(channel){this.h=channel;this.reset()}
  reset(){
    this.active=new Map();this.friends=new Map();this.sources=new Map();this.botPosts=new Map();this.botServers=new Map();
    this.handoff=false;this.manual=new Map();this.scanned=0;
  }
  async scan(a,force=false){
    if(!a.ready)throw denied('directory_unavailable');
    if(!force&&this.scanned&&this.h.clock()-this.scanned<60000)return;
    let cursor='';const found=new Map();
    for(let i=0;i<100;i++){
      const q=new URLSearchParams({limit:'200',relation:'friend',blocked:'false'});if(cursor)q.set('cursor',cursor);
      const page=await this.h.request(base+'/contacts?'+q);
      for(const p of page.items||[])if(isFriend(p,a.me)){
        const id=peerId(a.me,p.id);
        found.set(id,{native:p.id,id,label:label(p.remark||p.displayName||p.nickname)});
      }
      if(!page.nextCursor||cursor===page.nextCursor)break;
      cursor=page.nextCursor;
    }
    if(a.key!==this.h.current?.key)throw denied();
    this.friends=found;this.scanned=this.h.clock();
  }
  async list({key,search='',offset=0}){
    const a=await this.h.authorized(key);
    if(typeof search!=='string'||search.length>60||!Number.isSafeInteger(offset)||offset<0)throw denied();
    await this.scan(a,!offset&&!search);
    const rows=[...this.friends.values()].filter(r=>r.label.toLocaleLowerCase().includes(search.trim().toLocaleLowerCase()));
    return {total:rows.length,items:rows.slice(offset,offset+80).map(({id,label})=>({id,label}))};
  }
  async grant(a,peers=[],handoff=false){
    if(!Array.isArray(peers)||peers.length>100||peers.some(p=>!keyOK(p?.id)||!Number.isSafeInteger(p.revision)))throw denied();
    this.handoff=handoff===true;
    const stale=[];
    if(peers.length&&a.ready)await this.scan(a);
    const next=new Map();
    if(a.ready)for(const p of peers){
      const entry=this.friends.get(p.id);
      if(entry)next.set(p.id,{...entry,revision:p.revision,stickers:!!p.stickers});else stale.push(p.id);
    }
    this.active=next;
    for(const [k,s] of this.sources)if(!this.has(s)||s.expiry<=this.h.clock())this.sources.delete(k);
    return {peers:[...next.keys()],stale};
  }
  has(s){const target=this.active.get(s.peer);return target&&s.revision===target.revision&&target.native===s.thread}
  async verify(a,entry,thread=true){
    if(!entry||!a?.ready||a.key!==this.h.current?.key||peerId(a.me,entry.native)!==entry.id)return false;
    const raw=encodeURIComponent(entry.native);
    const p=await this.h.request(base+'/contacts/'+raw);
    if(!isFriend(p,a.me)||p.id!==entry.native)return false;
    if(!thread)return true;
    const chat=await this.h.request(base+'/threads/'+raw);
    return chat?.kind==='direct'&&chat.id===entry.native&&chat.peerId===entry.native&&
      chat.accountId==='fish'&&ordinary(chat.classification);
  }
  async eligible({key,peer,revision}){
    const a=await this.h.authorized(key),entry=this.active.get(peer);
    return {allowed:!!entry&&entry.revision===revision&&await this.verify(a,entry,false)&&this.active.get(peer)?.revision===revision};
  }
  record(result){
    if(!result)return;
    const until=this.h.clock()+15*60000;
    const local=result.localMessageId||result.result?.localMessageId;
    const remote=result.serverId||result.serverMessageId||result.result?.serverMessageId;
    if(local)this.botPosts.set(String(local),until);
    if(remote)this.botServers.set(String(remote),until);
    for(const map of [this.botPosts,this.botServers])for(const [id,t] of map)if(t<=this.h.clock()||map.size>1000)map.delete(id);
  }
  async control(a,ev,rid){
    const d=ev.data,seq=ev.cursor;
    if(!d)return null;
    if(ev.kind==='contact.updated'){
      if(!normalId(d.contactId))return null;
      this.scanned=0;
      const id=peerId(a.me,d.contactId),entry=this.active.get(id);
      if(!entry)return null;
      if(d.relationship==='removed'||!await this.verify(a,entry,false)){
        this.active.delete(id);this.friends.delete(id);
        return {kind:'removed',peer:id,seq};
      }
      return null;
    }
    if(ev.kind!=='message.committed'||d.direction!=='outgoing'||!this.handoff||!d.messageId||!d.threadId)return null;
    const id=peerId(a.me,d.threadId),isRoom=this.h.permitted.has(rid);
    if(!isRoom&&!this.active.has(id))return null;
    if((this.botPosts.get(String(d.messageId))||0)>this.h.clock())return null;
    // An unknown outbound origin is treated as a person taking over. Do not
    // compare message text. Only native send ids may prove a bot receipt.
    if(this.botServers.size&&typeof d.messageId==='string'&&d.messageId.length<1536){
      const m=await this.h.client.getMessage(d.messageId).catch(()=>null);
      if(m?.threadId===d.threadId&&m.direction==='outgoing'&&this.botServers.get(String(m.serverId))>this.h.clock())return null;
    }
    const target=isRoom?rid:id;
    this.manual.set(target,this.h.clock()+15*60000);
    return {kind:'handoff',...(isRoom?{room:rid}:{peer:id}),seq,at:this.h.clock()};
  }
  paused(target){return this.manual.get(target)>this.h.clock()}
  async incoming(a,ev){
    const d=ev.data;
    if(!normalId(d.threadId))return;
    const id=peerId(a.me,d.threadId),entry=this.active.get(id);
    if(!entry||entry.native!==d.threadId||this.paused(id))return;
    if(!await this.verify(a,entry)){
      this.active.delete(id);this.scanned=0;
      return {kind:'removed',peer:id,seq:ev.cursor};
    }
    const m=await this.h.client.getMessage(d.messageId);
    if(!m||m.accountId!=='fish'||m.id!==d.messageId||m.threadId!==d.threadId||m.senderId!==entry.native||
      m.direction!=='incoming'||m.recall||![1,49].includes(Number(m.type))||Number(m.type)===49&&!m.quote||
      typeof m.body!=='string'||!m.body.trim()||!recent(Date.parse(m.createdAt),this.h.clock()))return;
    const source=digest(d.messageId),at=Date.parse(m.createdAt);
    if(this.active.get(id)?.revision!==entry.revision)return;
    this.sources.set(source,{peer:id,revision:entry.revision,thread:m.threadId,expiry:this.h.clock()+360000});
    if(this.sources.size>1000)this.sources.delete(this.sources.keys().next().value);
    return {kind:'direct',peer:id,id:source,seq:ev.cursor,at,revision:entry.revision,
      plain:Number(m.type)===1&&!m.quote,text:m.body.trim().slice(0,3500)};
  }
  async send({key,peer,source,revision,id,text,face,asset}){
    const a=await this.h.authorized(key),ref=this.sources.get(source);
    const entry=this.active.get(peer);
    const valid=()=>!!ref&&ref.peer===peer&&ref.revision===revision&&ref.expiry>this.h.clock()&&this.has(ref)&&
      !this.paused(peer)&&this.h.current?.key===key&&this.sources.get(source)===ref;
    if(!valid()||!keyOK(id)||!await this.verify(a,entry)||!valid())throw denied();
    const idempotencyKey='tyfish-dm-'+id;
    let result;
    if(face){
      if(!this.active.get(peer).stickers||!validFace(face)||!ref.answered||ref.reacted)throw denied();
      ref.reacted=true;
      const file=asset?this.h.safeMedia(asset):stickerFile(face);
      const media=await this.h.client.uploadMedia({name:file.fileName,bytes:file.bytes,mediaType:file.mediaType||'image/png'});
      if(!media?.id||!valid()||!this.active.get(peer).stickers||!await this.verify(a,entry)||!valid())throw denied();
      result=await this.h.request(base+'/sends',{method:'POST',key:idempotencyKey,body:{threadId:ref.thread,sourceId:media.id,kind:'image'}});
    }else{
      if(typeof text!=='string'||!text.trim()||text.length>1500||ref.submitted)throw denied();
      ref.submitted=true;
      try{result=await this.h.client.sendText({threadId:ref.thread,text,idempotencyKey})}
      catch(e){
        if(e.status>=400&&e.status<500)throw denied('send_refused');
        result=await this.h.request(base+'/sends/by-idempotency-key?key='+idempotencyKey).catch(()=>null);
      }
    }
    this.record(result);
    for(let i=0;i<10&&result?.id&&pending.has(result.state);i++){
      await wait(500);
      result=await this.h.request(base+(face?'/media-jobs/':'/sends/')+encodeURIComponent(result.id));this.record(result);
    }
    if(result?.state==='accepted')ref.answered=true;
    return {state:['accepted','failed','cancelled'].includes(result?.state)?result.state:'needs_review'};
  }
}
