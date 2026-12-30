import {base,brief,refuse,sha} from './targets.mjs';
import {segment as E} from './operations.mjs';
const equal=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const fmt=value=>value===true?'是':value===false?'否':value==null||value===''?'未设置':
  typeof value==='object'?brief(JSON.stringify(value),180):brief(value,240);
const here=(row,key)=>{refuse(row&&String(row.id)===String(key),'target_changed');return row};
const profileOps=['avatar','nickname','signature','pat','region','gender','cover','reset_qr'];
const manage=new Set(['announcement','clear_announcement','member_remove','join_approval','group_pin','group_unpin']);
const ownerOnly=new Set(['admin_add','admin_remove']);
export async function examine(h,a,op,v,refs,route,old,readBack=false){
  const get=p=>h.request(base+p),snap={},context={};
  let before='',match=null;
  const observe=(field,current,wanted,changed=false)=>{
    snap[field]=current??null;before=fmt(current);
    if(readBack)match=changed?!equal(current,old?.snap[field]):equal(current,wanted);
  };
  if(route){
    refuse(a.key===route.key&&h.changeRooms.has(route.room)&&h.permitted.has(route.room)&&!h.direct.paused(route.room));
    const expected=h.directory.get(route.room);
    refuse(expected&&sha([a.me,expected.id])===route.room&&(!v.room||v.room===expected.id)&&(!v.thread||v.thread===expected.id),'target_changed');
    const ref=old?.ref||h.sources.get(route.source);
    refuse(ref&&ref.room===route.room&&ref.mentioned&&sha([route.room,ref.user])===route.member&&(!old?ref.expiry>h.clock():true),'source_expired');
    const room=here(await get('/groups/'+E(expected.id)),expected.id);
    refuse(room.isInGroup===true,'not_joined');
    const m=await get('/groups/'+E(expected.id)+'/members/'+E(ref.user));
    refuse(m?.groupId===expected.id&&m.username===ref.user&&m.state==='present'&&m.member?.username===ref.user,'not_joined');
    snap.requester=[route.room,route.member,room.ownerId,room.administratorIds];
  }
  if(profileOps.includes(op)){
    const p=await get('/profile');
    refuse(p.accountId==='fish'&&p.username===a.me,'account_changed');
    const k=({avatar:'avatarRevision',pat:'patSuffix',cover:'cover',reset_qr:'username'})[op]||op;
    const desired=op==='region'?{country:v.country,province:v.province,city:v.city}:op==='gender'?v.gender:v.value;
    observe(k,p[k],desired,['avatar','cover'].includes(op));
    if(op==='avatar')before=p.avatarAvailable?'已设置头像，版本 '+sha(String(p.avatarRevision||'')).slice(0,8):'目前没有已同步头像';
    if(op==='reset_qr'){before='当前二维码将失效';match=null}
  }
  if(op==='download_limit')observe('limit',(await get('/settings')).autoDownloadMaxBytes,v.size*1048576);
  if(['status','end_status'].includes(op)){
    const state=(await get('/profile/status')).status;
    snap.status=[state?.statusId,state?.text];before=fmt(state?.text);
    if(readBack)match=op==='status'?state?.iconId===v.icon&&state?.text===v.value:!state;
  }
  if(v.room){
    const path='/groups/'+E(v.room),g=here(await get(path),v.room);
    refuse(g.isInGroup===true||readBack&&op==='leave','not_joined');
    const owner=g.ownerId===a.me,admin=owner||g.administratorIds?.includes(a.me);
    if(!readBack&&manage.has(op))refuse(admin,'group_permission');
    if(!readBack&&ownerOnly.has(op))refuse(owner,'group_permission');
    snap.room=[g.id,g.isInGroup,g.ownerId,g.administratorIds,g.name];
    const k=({room_title:'name',room_alias:'myDisplayName',room_remark:'remark',room_save:'savedToContacts',join_approval:'joinApproval',announcement:'announcement',clear_announcement:'announcement',leave:'isInGroup'})[op];
    if(k)observe(k,g[k]??(k==='announcement'?'':null),op==='leave'?false:op==='clear_announcement'?'':v.flag??v.value);
    if(v.member||op==='member_remove'){
      for(const member of v.member?[v.member]:v.members){
        refuse(member!==a.me&&member!==g.ownerId);
        const lookup=await get(path+'/members/'+E(member));
        refuse(lookup.groupId===v.room&&lookup.username===member,'target_changed');
        if(!readBack)refuse(lookup.state==='present'&&lookup.member?.username===member,'not_joined');
        snap['member:'+member]=[lookup.state,lookup.member?.displayName];
      }
    }
    if(v.member)observe('admin',g.administratorIds?.includes(v.member)||false,op==='admin_add');
    if(['group_pin','group_unpin'].includes(op)){
      const pins=(await get(path+'/pins')).items||[];
      if(v.pin&&!readBack)refuse(pins.some(x=>x.id===v.pin),'target_changed');
      snap.pins=pins.map(x=>x.id);before='当前 '+pins.length+' 条置顶';
      if(readBack)match=v.pin?!pins.some(x=>x.id===v.pin):pins.some(x=>x.messageId===v.message);
    }
  }
  if(v.thread||v.destination){
    for(const id of [v.thread,v.destination].filter(Boolean)){
      const t=here(await get('/threads/'+E(id)),id);
      refuse(t.accountId==='fish'&&['direct','group'].includes(t.kind)&&t.peerId===id,'target_changed');
      snap['thread:'+id]=[t.kind,t.displayName];
      if(id===v.thread){
        if(op==='fold')refuse(t.kind==='group');
        if(op==='read')context.readStateVersion=t.readStateVersion;
        const k={read:'readStateVersion',unread:'markedUnread',pin_chat:'pinned',mute:'muted',fold:'folded'}[op];
        if(k)observe(k,t[k],op==='read'?undefined:op==='unread'?true:v.flag,op==='read');
      }
    }
  }
  if(v.message){
    const msg=here(await get('/messages/'+E(v.message)),v.message);
    refuse(msg.threadId===(v.thread||v.room)&&msg.accountId==='fish'&&(!msg.recall||readBack&&op==='recall'),'target_changed');
    if(op==='recall')refuse(msg.direction==='outgoing'&&msg.serverId,'not_author');
    context.serverId=msg.serverId;snap.message=[msg.version,msg.threadId,msg.senderId,msg.serverId,msg.recall];
    if(op==='recall'&&readBack)match=!!msg.recall;
  }
  if(v.contact){
    const p=here(await get('/contacts/'+E(v.contact)),v.contact);
    if(!readBack)refuse(p.relation==='friend','target_changed');
    context.privacyVersion=p.privacyVersion;
    snap.contact=[p.id,p.privacyVersion,p.relation,p.displayName];
    const k=({remark:'remark',description:'description',star:'starred',block:'blocked',privacy:'privacy',contact_labels:'labels',remark_image:'remarkImageRevision',clear_image:'remarkImageRevision'})[op];
    if(k==='privacy')observe(k,p.privacy,{chatsOnly:v.chatsOnly,hideMyPosts:v.hideMine,hideTheirPosts:v.hideTheirs});
    else if(k==='labels')observe(k,(p.labels||[]).map(x=>Number(x.id)).sort(),v.labels.map(Number).sort());
    else if(k)observe(k,p[k],v.flag??v.value,k==='remarkImageRevision');
  }
  if(v.request){
    const q=here(await get('/contact-requests/'+E(v.request)),v.request);
    refuse(q.version&&(op!=='accept_friend'||q.actionable),'target_changed');
    context.version=q.version;snap.request=q.version;before=fmt(q.displayName);
  }
  if(op==='add_friend'){
    const found=old?.discovery||await h.request(base+'/search/contacts',{method:'POST',body:{query:v.target}});
    refuse(found.recipientRef&&(!found.expiresAt||Date.parse(found.expiresAt)>h.clock()),'target_expired');
    context.recipientRef=found.recipientRef;
    snap.discovered=found.contactId;before='匹配到 '+brief(found.displayName);
    context.discovery=found;
  }
  if(v.moment){
    const moment=here(await get('/moments/'+E(v.moment)),v.moment);
    if(['moment_delete','moment_pin'].includes(op))refuse(moment.author===a.me,'not_author');
    if(v.comment&&!readBack){
      const comment=moment.comments?.find(c=>c.id===v.comment);
      refuse(comment&&(op!=='moment_uncomment'||comment.user===a.me),'not_author');
    }
    snap.moment=[moment.id,moment.author,moment.deleted,moment.text];
    if(op==='moment_pin')observe('pin',moment.pinned,v.flag);
    if(op==='moment_like')observe('like',moment.likedByMe,v.flag);
  }
  if(v.favorite){
    const favorite=here(await get('/favorites/'+E(v.favorite)),v.favorite);
    snap.favorite=[favorite.updatedAt,favorite.id,favorite.starred,favorite.tags];
    if(op==='favorite_star')observe('star',favorite.starred,v.flag);
  }
  if(v.official){
    const official=here(await get('/official-accounts/'+E(v.official)),v.official);
    snap.official=[official.id,official.syncVersion,official.followed];
    if(op==='official_star')observe('starred',official.starred,v.flag);
  }
  if(!readBack){
    const all=new Map();
    for(const t of refs){
      if(t.field==='contact'&&!v.contact){
        const peer=here(await get('/contacts/'+E(t.rawId)),t.rawId);
        refuse(peer.relation==='friend'&&peer.blocked===false,'target_changed');
        snap['recipient:'+t.rawId]=[peer.privacyVersion,peer.displayName];
      }
      if(!['label','tag','sticker','pack','button','reminder','icon'].includes(t.field))continue;
      if(!all.has(t.field))all.set(t.field,await h.actions.targets.rows(a,t.field,t.parent,op));
      const x=all.get(t.field).find(x=>String(x.id)===t.rawId);
      refuse(x,'target_changed');snap['ref:'+t.ref]=[x.name,x.caption,x.label,x.key,x.membership,x.remindAt];
      if(t.field==='button'){refuse(t.buttonKey===x.key,'target_changed');context.buttonKey=x.key}
    }
  }
  return {before,match,snap,context};
}
