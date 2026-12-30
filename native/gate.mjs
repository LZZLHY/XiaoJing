import {randomBytes,randomUUID} from 'node:crypto';
import {setTimeout as delay} from 'node:timers/promises';
import {actionById,groupEligible,fieldNames,validImage,targetFields,multiFields} from './catalog.mjs';
import {nativeRequest,fieldsFor,segment as E} from './operations.mjs';
import {Targets,base,brief,refuse,sha} from './targets.mjs';
import {examine} from './review.mjs';
import {stickerFile,validFace} from '../fish/faces.mjs';
const suffix=()=>randomBytes(18).toString('hex');
const pending=new Set(['queued','running','submitting','resuming','starting']);
const success=new Set(['available','succeeded','accepted','completed']);
const label={everyone:'所有可见联系人',only_me:'仅自己',visible_to:'指定联系人可见',hidden_from:'对所选联系人隐藏',male:'男',female:'女'};
const display=x=>typeof x==='boolean'?(x?'开启':'关闭'):Object.hasOwn(label,x)?label[x]:String(x??'')||'清空';
function summary(o,fields,labels){
  return o.fields.map(k=>{
    const val=fields[k];
    if(k==='image')return '图片 · '+Math.ceil(Buffer.byteLength(val,'base64')/1024)+' KiB · 校验 '+sha(val).slice(0,12);
    return fieldNames[k]+' · '+(labels[k]||display(val));
  }).join('\n');
}
const stateOf=v=>{
  if(v?.outcome==='refused'||['failed','cancelled','unsupported','rejected'].includes(v?.state))return 'failed';
  if(['unconfirmed','conflict_copy'].includes(v?.outcome)||v?.profileError||['expired','needs_review','partial'].includes(v?.state))return 'needs_review';
  if(pending.has(v?.state))return 'submitted';
  return v?.state&&!success.has(v.state)?'needs_review':'accepted';
};
export class WechatGate{
  constructor(channel){this.h=channel;this.targets=new Targets(channel);this.pending=new Map();this.receipts=new Map()}
  reset(){this.pending.clear();this.targets.reset();this.receipts.clear()}
  cleanup(){
    const now=this.h.clock();
    for(const [k,r] of this.pending)if(r.until<=now)this.pending.delete(k);
    for(const [k,r] of this.receipts)if(r.until<=now)this.receipts.delete(k);
    for(const [k,r] of this.targets.cache)if(r.until<=now)this.targets.cache.delete(k);
  }
  valid(p){
    return this.h.generation===p.gen&&this.h.current?.key===p.key&&p.until>this.h.clock()&&
      (!p.route||this.h.changeRooms.has(p.route.room)&&this.h.permitted.has(p.route.room)&&!this.h.direct.paused(p.route.room));
  }
  async quoted(a,route,field){
    const ref=this.h.sources.get(route.source),r=this.h.directory.get(route.room);
    refuse(ref?.room===route.room&&ref.mentioned&&ref.quote?.serverId&&r&&ref.expiry>this.h.clock(),'quote_required');
    const page=await this.h.request(base+'/threads/'+E(r.id)+'/messages?limit=100');
    const candidates=(page.items||[]).filter(m=>m.threadId===r.id&&m.accountId==='fish'&&m.serverId===ref.quote.serverId&&!m.recall&&
      (!ref.quote.sender||m.senderId===ref.quote.sender));
    refuse(candidates.length===1,'quote_required');
    const message=candidates[0];
    if(field==='message')return this.targets.ticket(a,'message',message,r.id).ref;
    refuse(Number(message.type)===3,'quote_required');
    const bytes=await this.h.request(base+'/messages/'+E(message.id)+'/image?quality=standard',{photo:true});
    validImage(bytes);return bytes.toString('base64');
  }
  async prepare({key,operation,values={},route,face,quotedImage=false,names={}}){
    this.cleanup();
    const h=this.h,a=await h.authorized(key),gen=h.generation,spec=actionById.get(operation);
    refuse(spec&&this.pending.size<24&&values&&typeof values==='object'&&!Array.isArray(values));
    const raw={...values};
    if(route){
      const ref=h.sources.get(route.source);
      refuse(groupEligible(operation)&&route.key===key&&h.changeRooms.has(route.room)&&h.permitted.has(route.room)&&
        ref?.room===route.room&&ref.mentioned&&ref.expiry>h.clock()&&sha([route.room,ref.user])===route.member&&!h.direct.paused(route.room));
      refuse(!Object.keys(raw).some(k=>['room','thread','image','member','members','message','pin'].includes(k))&&
        Object.keys(names).every(k=>['member','members'].includes(k)));
      const room=h.directory.get(route.room);refuse(room&&sha([a.me,room.id])===route.room);
      if(spec.fields.includes('room'))raw.room=route.room;
      if(spec.fields.includes('thread'))raw.thread=this.targets.ticket(a,'thread',room,'',room.name).ref;
      if(spec.fields.includes('message'))raw.message=await this.quoted(a,route,'message');
      if(spec.fields.includes('pin')){
        const quote=await this.quoted(a,route,'message'),msg=this.targets.get(a,'message',quote,room.id);
        const pin=(await this.targets.rows(a,'pin',room.id)).find(x=>x.messageId===msg.rawId);refuse(pin,'quote_required');
        raw.pin=this.targets.ticket(a,'pin',pin,room.id).ref;
      }
    }
    if(face){refuse(validFace(face)&&spec.fields.includes('image')&&!raw.image);raw.image=stickerFile(face).bytes.toString('base64')}
    if(quotedImage){refuse(route&&operation==='avatar'&&!raw.image);raw.image=await this.quoted(a,route,'image')}
    for(const field of spec.fields){
      if(!Object.hasOwn(names,field))continue;
      refuse(targetFields.includes(field)&&!raw[field]&&typeof names[field]==='string'&&names[field].length<=90,'invalid_action');
      const parent=raw.room?this.targets.get(a,'room',raw.room).rawId:raw.thread?this.targets.get(a,'thread',raw.thread).rawId:'';
      const ref=await this.targets.exact(a,operation,field,names[field],parent);
      raw[field]=multiFields.includes(field)?[ref]:ref;
    }
    const fields=fieldsFor(operation,raw),{v,labels,refs}=this.targets.resolve(a,operation,fields);
    const before=await examine(h,a,operation,v,refs,route);
    const text=summary(spec,fields,labels);
    refuse(text.length<=1450,'preview_too_long');
    const ticket=suffix(),proof=randomBytes(6).toString('hex').toUpperCase();
    const fingerprint=sha([key,operation,fields,route||null,before.snap,gen]);
    const p={key,ticket,gen,operation,route,ref:route?h.sources.get(route.source):null,v,refs,
      snap:before.snap,discovery:before.context.discovery,fingerprint,proof:sha([ticket,proof,fingerprint]),
      until:h.clock()+10*60000,attempts:0,shown:!v.image};
    refuse(this.valid(p),'account_changed');
    this.pending.set(ticket,p);
    const from=route?h.directory.get(route.room)?.name||'本群':'号主私域';
    return {ticket,proof,fingerprint,until:p.until,before:before.before,description:text,scope:brief(from,70),image:!!v.image};
  }
  async media(p,context){
    if(!p.v.image||!['moment_images','sticker_save','send_image'].includes(p.operation))return;
    const bytes=Buffer.from(p.v.image,'base64'),mime=validImage(bytes);
    const source=await this.h.client.uploadMedia({name:'approved.'+mime.slice(6),bytes,mediaType:mime});
    refuse(source?.id&&this.valid(p),'target_changed');context.upload=source.id;
    if(p.operation==='sticker_save'){
      let job=await this.h.request(base+'/sticker-preparations',{method:'POST',key:randomUUID(),body:{sourceId:source.id,fit:true}});
      for(let i=0;i<20&&pending.has(job.state)&&this.valid(p);i++){
        await delay(350);job=await this.h.request(base+'/sticker-preparations/'+E(job.id));
      }
      refuse(job?.state==='available'&&job.id&&this.valid(p),'preparation_failed');context.preparation=job.id;
    }
  }
  async finish(p,result){
    let state=stateOf(result);
    if(result?.state==='accepted'||p.track==='sends'||p.track==='media-jobs')this.h.direct.record(result);
    if(p.track&&!result?.state)state='needs_review';
    if(state==='accepted'&&p.key===this.h.current?.key){
      try{
        const a=await this.h.authorized(p.key);
        const confirmed=await examine(this.h,a,p.operation,p.v,p.refs,null,p,true);
        if(confirmed.match===true)state='verified';
        else if(confirmed.match===false)state='needs_review';
      }catch{if(['room_alias','room_title','avatar','join_approval'].includes(p.operation))state='needs_review'}
      this.h.verifiedAt=0;this.h.direct.scanned=0;
    }
    return {state};
  }
  async refresh(p){
    const r=await this.h.request(base+'/'+p.track+'/'+E(p.remote));
    refuse(r.id===p.remote&&(!r.accountId||r.accountId==='fish'),'target_changed');
    return this.finish(p,r);
  }
  async commit({key,ticket,fingerprint,proof}){
    const p=this.pending.get(ticket);
    refuse(p&&p.key===key&&this.valid(p)&&p.fingerprint===fingerprint&&p.shown,'approval_expired');
    if(++p.attempts>=5)this.pending.delete(ticket);
    refuse(typeof proof==='string'&&p.proof===sha([ticket,proof,fingerprint]),'approval_invalid');
    // Consume before the first await. Duplicate approval cannot race this call.
    this.pending.delete(ticket);
    const h=this.h,a=await h.authorized(key);
    refuse(this.valid(p),'account_changed');
    const current=await examine(h,a,p.operation,p.v,p.refs,p.route,p);
    refuse(sha(current.snap)===sha(p.snap)&&this.valid(p),'target_changed');
    const context=current.context;
    await this.media(p,context);
    if(context.upload){
      const after=await examine(h,await h.authorized(key),p.operation,p.v,p.refs,p.route,p);
      refuse(sha(after.snap)===sha(p.snap),'target_changed');
    }
    const spec=nativeRequest(p.operation,p.v,context);
    const raw=spec.raw?Buffer.from(p.v.image,'base64'):null;
    p.track=spec.track;
    refuse(this.valid(p),'account_changed');
    let result;
    try{
      result=await h.request(base+spec.path,{method:spec.method,body:spec.body,raw,mime:raw?validImage(raw):undefined,
        key:spec.key?'fish-approval-'+p.ticket:undefined,discard:p.operation==='reset_qr'});
    }catch(e){return {state:e.status>=400&&e.status<500?'failed':'needs_review'}}
    delete p.v.image;delete p.discovery;delete p.proof;
    const first=await this.finish(p,result);
    if(first.state!=='submitted')return first;
    if(!result?.id||!spec.track)return {state:'needs_review'};
    p.remote=result.id;p.until=h.clock()+24*3600000;
    this.receipts.set(ticket,p);
    return first;
  }
  async dispatch(op,b){
    this.cleanup();
    if(op==='targets')return this.targets.list(b);
    if(op==='prepare')return this.prepare(b);
    if(op==='commit')return this.commit(b);
    if(op==='operation'){
      const p=this.receipts.get(b.ticket);refuse(p&&p.key===b.key,'receipt_expired');
      await this.h.authorized(b.key);const result=await this.refresh(p);
      if(result.state!=='submitted')this.receipts.delete(b.ticket);
      return result;
    }
    const p=this.pending.get(b.ticket);refuse(p&&p.key===b.key&&p.fingerprint===b.fingerprint,'target_expired');
    if(op==='discard'){this.pending.delete(b.ticket);return {ok:true}}
    if(op==='preview-image'){refuse(p.v.image&&this.valid(p));p.shown=true;return {image:p.v.image}}
    refuse(false);
  }
}
