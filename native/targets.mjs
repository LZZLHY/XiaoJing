import {createHash} from 'node:crypto';
import {actionById,targetFields,multiFields} from './catalog.mjs';
import {segment as E} from './operations.mjs';
export const base='/v1/accounts/fish';
export const sha=v=>createHash('sha256').update(typeof v==='string'?v:JSON.stringify(v)).digest('hex');
export const refuse=(condition,code='policy')=>{if(!condition)throw Object.assign(Error('native policy'),{code})};
export const brief=(value,n=80)=>String(value??'').replace(/[\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]/g,' ').replace(/wxid_[\w.-]+|[\w.-]+@chatroom/g,'微信用户').trim().slice(0,n);
const cleanTitle=(field,x)=>{
  if(field==='message')return [String(x.createdAt||'').slice(0,16).replace('T',' '),x.direction==='outgoing'?'我发的':'收到的',brief(x.summary||x.body||'媒体消息',38)].join(' · ');
  if(field==='moment'||field==='comment')return brief(x.authorName||x.name||'动态',24)+' · '+brief(x.text||'媒体',48);
  if(field==='reminder')return brief(x.threadName)+' · '+brief(x.text,35);
  if(field==='pin')return brief(x.summary||'已置顶消息');
  return brief(x.roomDisplayName||x.remark||x.displayName||x.nickname||x.title||x.name||x.caption||x.label||x.description||x.text||'项目');
};
const parentField=(field,op)=>field==='member'||field==='members'&&op==='member_remove'||field==='pin'?'room':
  field==='message'?(op==='group_pin'?'room':'thread'):field==='comment'?'moment':field==='button'?'official':null;
const nativeType=(field,op)=>({
  members:op==='member_remove'?'member':'contact',labels:'label',audience:'contact',destination:'thread',after:'sticker'
})[field]||field;
export class Targets{
  constructor(channel){this.h=channel;this.cache=new Map()}
  reset(){this.cache.clear()}
  ticket(a,field,raw,parent='',label=''){
    const id=String(raw.id??'');
    E(id);
    const ref=field==='room'?sha([a.me,id]):sha([a.key,field,parent,id]);
    const item={ref,rawId:id,key:a.key,field,parent,label:brief(label||cleanTitle(field,raw)),until:this.h.clock()+12*60000};
    if(field==='button')item.buttonKey=raw.key;
    this.cache.set(ref,item);
    if(this.cache.size>40000)this.cache.delete(this.cache.keys().next().value);
    return item;
  }
  get(a,field,ref,parent=''){
    if(field==='room'&&this.h.directory.has(ref)){
      const room=this.h.directory.get(ref);
      refuse(sha([a.me,room.id])===ref,'target_changed');
      return this.ticket(a,'room',room,'',room.name);
    }
    const x=this.cache.get(ref);
    refuse(x?.key===a.key&&x.field===field&&x.parent===parent&&x.until>=this.h.clock(),'target_expired');
    return x;
  }
  async rows(a,field,owner='',op='',search=''){
    let route,params={},property='items',pageable=false;
    switch(field){
      case 'room':await this.h.refresh(a,true);return [...this.h.directory.values()].map(r=>({id:r.id,displayName:r.name}));
      case 'contact':route='/contacts';params.relation='friend';pageable=true;break;
      case 'thread':route='/threads';pageable=true;break;
      case 'member':route='/groups/'+E(owner)+'/members';pageable=true;break;
      case 'message':route='/threads/'+E(owner)+'/messages';pageable=true;break;
      case 'pin':route='/groups/'+E(owner)+'/pins';break;
      case 'request':route='/contact-requests';break;
      case 'label':route='/contact-labels';break;
      case 'favorite':route='/favorites';break;
      case 'tag':route='/favorite-tags';property='tags';break;
      case 'moment':route='/moments';params.limit='80';if(['moment_delete','moment_pin'].includes(op))params.author=a.me;break;
      case 'comment':route='/moments/'+E(owner);property='comments';break;
      case 'official':route='/official-accounts';break;
      case 'button':route='/official-accounts/'+E(owner)+'/menu';property='buttons';break;
      case 'sticker':route='/custom-stickers';break;
      case 'icon':route='/profile/status/icons';property='groups';break;
      case 'pack':route='/sticker-packs';if(op==='pack_remove')params.membership='added';break;
      case 'reminder':route='/message-reminders';break;
      default:refuse(false);
    }
    if(pageable){params.limit='120';if(search&&['contact','thread'].includes(field))params.search=search}
    const out=[];
    for(let i=0;i<(pageable&&field!=='message'?70:1);i++){
      const query=new URLSearchParams(params).toString();
      const res=await this.h.request(base+route+(query?'?'+query:''));
      let rows=res?.[property]||[];
      if(field==='icon')rows=rows.flatMap(x=>x.icons||[]).filter(x=>x.id!=='userdefine');
      if(field==='button')rows=rows.flatMap(x=>[x,...(x.subItems||[])]).filter(x=>x.kind==='click'&&x.key);
      if(field==='message')rows=rows.filter(x=>x.threadId===owner&&!x.recall&&(op!=='recall'||x.direction==='outgoing'));
      if(field==='thread')rows=rows.filter(x=>['direct','group'].includes(x.kind)&&x.accountId==='fish'&&(op!=='fold'||x.kind==='group'));
      if(field==='request'&&op==='accept_friend')rows=rows.filter(x=>x.actionable);
      if(field==='comment'&&op==='moment_uncomment')rows=rows.filter(x=>x.user===a.me);
      if(field==='contact'&&['member_add','create_group','moment_text','moment_images','status'].includes(op))rows=rows.filter(x=>x.relation==='friend'&&!x.blocked&&x.id!==a.me);
      if(field==='member'&&['member_remove','admin_add','admin_remove'].includes(op))rows=rows.filter(x=>x.id!==a.me);
      if(field==='pack'&&op==='pack_add')rows=rows.filter(x=>x.eligible===true);
      out.push(...rows);
      if(!res.nextCursor||res.nextCursor===params.cursor)break;params.cursor=res.nextCursor;
    }
    return out;
  }
  async list({key,operation,field,selected={},search='',offset=0}){
    const a=await this.h.authorized(key),spec=actionById.get(operation);
    refuse(spec?.fields.includes(field)&&targetFields.includes(field)&&typeof search==='string'&&search.length<100&&
      Number.isSafeInteger(offset)&&offset>=0);
    const parent=parentField(field,operation),type=nativeType(field,operation);
    const owner=parent?this.get(a,parent,selected[parent]).rawId:'';
    const data=await this.rows(a,type,owner,operation,search);
    refuse(this.h.current?.key===key);
    const q=search.trim().toLocaleLowerCase();
    const rows=data.filter(x=>x.id!=null&&String(x.id)&&(!q||cleanTitle(type,x).toLocaleLowerCase().includes(q)));
    return {total:rows.length,items:rows.slice(offset,offset+100).map(row=>{
      const t=this.ticket(a,type,row,owner);
      return {ref:t.ref,label:t.label+' · '+t.ref.slice(0,6)};
    })};
  }
  resolve(a,op,values){
    const spec=actionById.get(op),v={...values},labels={},refs=[];
    for(const field of spec.fields){
      if(!targetFields.includes(field)||!values[field])continue;
      const parent=parentField(field,op),type=nativeType(field,op),multi=multiFields.includes(field);
      const list=(multi?values[field]:[values[field]]).map(ref=>this.get(a,type,ref,parent?v[parent]:''));
      refs.push(...list);
      v[field]=multi?list.map(x=>x.rawId):list[0].rawId;
      labels[field]=list.map(x=>x.label+' · '+x.ref.slice(0,6)).join('、')||'无';
    }
    return {v,labels,refs};
  }
  async exact(a,op,field,label,rawParent=''){
    const type=nativeType(field,op),rows=await this.rows(a,type,rawParent,op,field==='contact'?label:'');
    const matches=rows.filter(x=>[x.displayName,x.name,x.remark,x.nickname,x.roomDisplayName,x.title,x.caption,x.label]
      .some(y=>typeof y==='string'&&y.trim()===label.trim()));
    refuse(matches.length===1,'ambiguous');
    return this.ticket(a,type,matches[0],rawParent).ref;
  }
}
