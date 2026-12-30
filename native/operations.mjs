// A closed translation table, reviewed against Agent WeChat v4.18.0. Native
// identifiers are resolved inside the gateway. HTTP methods and paths are fixed.
import {actionById,blankFields,boolFields,fieldNames,multiFields,targetFields,validImage} from './catalog.mjs';
const need=(v,message='请核对微信操作的参数')=>{if(!v)throw Object.assign(Error(message),{code:'invalid_action'})};
export const segment=v=>{
  const s=String(v??'');
  need(s.length&&s.length<1536&&!/[\/\\\x00-\x1f]/.test(s)&&!['.','..'].includes(s));
  return encodeURIComponent(s);
};
const len={room_title:64,room_alias:64,room_remark:128,remark:96,nickname:64,signature:150,pat:36,announcement:1200,
  favorite_text:1200,favorite_note:1200,favorite_edit:1200,description:1000,moment_comment:320,moment_reply:320,add_friend:120,status:220,send_text:1300,quote:1300,region:80};
export function fieldsFor(id,b){
  const spec=actionById.get(id);need(spec&&b&&typeof b==='object'&&!Array.isArray(b));
  need(Object.keys(b).every(k=>spec.fields.includes(k)),'存在未授权的额外参数');
  const out={};
  for(const k of spec.fields){
    const v=b[k];
    if(k==='image'){
      need(typeof v==='string'&&v.length<=14000000&&/^[a-zA-Z0-9+/]+={0,2}$/.test(v));
      const bytes=Buffer.from(v,'base64'),mime=validImage(bytes);
      if(id==='moment_images')need(['image/png','image/jpeg'].includes(mime),'朋友圈图片仅支持 PNG 和 JPEG');
      out[k]=v;continue;
    }
    if(boolFields.includes(k)){need(typeof v==='boolean');out[k]=v;continue}
    if(multiFields.includes(k)){
      need(Array.isArray(v)&&v.length<=30&&new Set(v).size===v.length&&v.every(x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x)));
      if(k==='members')need(v.length>=(id==='create_group'?2:1));
      out[k]=v;continue;
    }
    if(targetFields.includes(k)){
      if(k==='after'&&!v){out[k]='';continue}
      need(typeof v==='string'&&/^[a-f0-9]{64}$/.test(v),'请选择有效的'+fieldNames[k]);out[k]=v;continue;
    }
    if(k==='size'||k==='offset'){
      need(Number.isFinite(v)&&(k==='size'?Number.isInteger(v)&&v>=0&&v<=512:v>=-1&&v<=1));out[k]=v;continue;
    }
    need(typeof v==='string'&&!/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f\u202a-\u202e\u2066-\u2069]/.test(v));
    const t=v.trim();
    need(t.length<=(k==='value'?(len[id]||1000):80)&&(t||blankFields.has(id)),'请核对'+fieldNames[k]+'的长度');
    if(k==='target')need(/^[a-zA-Z][a-zA-Z0-9._-]{2,79}$/.test(t),'请使用具体的微信号或公众号 ID');
    if(k==='visibility')need(['everyone','only_me','visible_to','hidden_from'].includes(t),'请选择明确的可见范围');
    if(k==='gender')need(['male','female'].includes(t));
    if(k==='language')need(/^[a-z]{2,3}([-_][a-zA-Z]{2,8})?$/.test(t));
    if(k==='when')need(/(Z|[+-]\d{2}:\d{2})$/.test(t)&&Date.parse(t)>Date.now()+300000,'提醒时间必须晚于当前时间 5 分钟');
    out[k]=t;
  }
  if(out.visibility)need(['visible_to','hidden_from'].includes(out.visibility)?out.audience.length>0:!out.audience.length,'所选联系人和可见范围不相符');
  if(id==='sticker_move')need(out.sticker!==out.after);
  return out;
}
const asyncAccount='account-operations',media='media-jobs';
export function nativeRequest(id,v,context={}){
  const E=segment,P=(method,path,body,track='',key=false)=>({method,path,body,track,key}),
    post=(path,body,track=asyncAccount,key=true)=>P('POST',path,body,track,key),
    put=(path,body,track='',key=false)=>P('PUT',path,body,track,key),
    patch=(path,body,track=asyncAccount,key=false)=>P('PATCH',path,body,track,key),
    del=(path,body,track='',key=false)=>P('DELETE',path,body,track,key);
  const g=v.room?'/groups/'+E(v.room):'',t=v.thread?'/threads/'+E(v.thread):'',
    c=v.contact?'/contacts/'+E(v.contact):'',f=v.favorite?'/favorites/'+E(v.favorite):'',
    m=v.moment?'/moments/'+E(v.moment):'',o=v.official?'/official-accounts/'+E(v.official):'',
    msg=v.message?'/messages/'+E(v.message):'';
  const stat=()=>({kind:v.visibility,...(v.audience?.length?{users:v.audience}:{})});
  const settings=a=>{need(context.privacyVersion);return patch(c,{expectedVersion:context.privacyVersion,...a})};
  const send=(body,track='sends')=>post('/sends',{threadId:v.thread,...body},track);
  const binary=path=>({method:'PUT',path,raw:true,track:'',key:false});
  switch(id){
    case 'avatar':return binary('/profile/avatar');
    case 'nickname':case 'signature':return patch('/profile',{[id]:v.value},'');
    case 'pat':return patch('/profile',{patSuffix:v.value},'');
    case 'gender':return patch('/profile',{gender:v.gender},'');
    case 'region':return patch('/profile',{region:{city:v.city,country:v.country,province:v.province}},'');
    case 'cover':return binary('/profile/cover?offset='+Number(v.offset));
    case 'status':return put('/profile/status',{iconId:v.icon,text:v.value,visibility:stat()},'',true);
    case 'end_status':return del('/profile/status');
    case 'reset_qr':return post('/profile/qr-code/reset',undefined,'',false);
    case 'download_limit':return patch('/settings',{autoDownloadMaxBytes:v.size*1048576},'');
    case 'room_alias':return put(g+'/my-name',{displayName:v.value},asyncAccount);
    case 'room_title':return patch(g,{name:v.value},asyncAccount,true);
    case 'room_remark':return patch(g,{remark:v.value},asyncAccount,true);
    case 'room_save':return patch(g,{savedToContacts:v.flag},asyncAccount,true);
    case 'announcement':return put(g+'/announcement',{text:v.value},asyncAccount,true);
    case 'clear_announcement':return del(g+'/announcement',undefined,asyncAccount);
    case 'join_approval':return put(g+'/join-approval',{required:v.flag});
    case 'admin_add':return put(g+'/administrators/'+E(v.member));
    case 'admin_remove':return del(g+'/administrators/'+E(v.member));
    case 'member_add':return post(g+'/members',{members:v.members});
    case 'member_remove':return del(g+'/members',{members:v.members},asyncAccount,true);
    case 'group_pin':return post(g+'/pins',{messageId:v.message,replaceEarliest:v.replace},'',false);
    case 'group_unpin':return del(g+'/pins/'+E(v.pin));
    case 'leave':return post(g+'/leave');
    case 'group_refresh':return post(g+'/refresh',undefined,asyncAccount,false);
    case 'members_refresh':return post(g+'/members/refresh',undefined,asyncAccount,false);
    case 'create_group':return post('/groups',{members:v.members,...(v.value?{name:v.value}:{})});
    case 'sync_groups':return post('/group-sync',undefined,asyncAccount,false);
    case 'mute':return put(t+'/notifications',{muted:v.flag},asyncAccount);
    case 'pin_chat':return put(t+'/pin',{pinned:v.flag},asyncAccount);
    case 'fold':return put(t+'/fold',{folded:v.flag},asyncAccount);
    case 'read':need(context.readStateVersion);return post(t+'/read-state',{expectedVersion:context.readStateVersion},'',false);
    case 'unread':return put(t+'/unread-mark');
    case 'remark':return settings({remark:v.value});
    case 'description':return settings({description:v.value||null});
    case 'star':return settings({starred:v.flag});
    case 'block':return settings({blocked:v.flag});
    case 'privacy':return settings({privacy:{chatsOnly:v.chatsOnly,hideMyPosts:v.hideMine,hideTheirPosts:v.hideTheirs}});
    case 'contact_labels':return settings({labelIds:v.labels.map(Number)});
    case 'remark_image':return binary(c+'/remark-image');
    case 'clear_image':return del(c+'/remark-image');
    case 'contact_remove':return del(c,undefined,asyncAccount);
    case 'add_friend':need(context.recipientRef);return post('/contact-requests',{recipientRef:context.recipientRef,message:v.value});
    case 'accept_friend':need(context.version);return post('/contact-requests/'+E(v.request)+'/accept',{expectedVersion:context.version});
    case 'clear_request':need(context.version);return del('/contact-requests/'+E(v.request),{expectedVersion:context.version},asyncAccount);
    case 'label_add':return post('/contact-labels',{name:v.value},asyncAccount,false);
    case 'label_rename':return patch('/contact-labels/'+E(v.label),{name:v.value});
    case 'label_delete':return del('/contact-labels/'+E(v.label),undefined,asyncAccount);
    case 'contact_refresh':return post(c+'/refresh',undefined,asyncAccount,false);
    case 'labels_refresh':return post('/contact-labels/refresh',undefined,asyncAccount,false);
    case 'contacts_sync':return post('/contact-sync',undefined,asyncAccount,false);
    case 'moment_text':return post('/moments',{visibility:stat(),content:{kind:'text',text:v.value}});
    case 'moment_images':need(context.upload);return post('/moments',{visibility:stat(),content:{kind:'images',text:v.value,sources:[context.upload]}});
    case 'moment_delete':return del(m);
    case 'moment_pin':return patch(m,{pinned:v.flag},'');
    case 'moment_like':return v.flag?put(m+'/like'):del(m+'/like');
    case 'moment_comment':case 'moment_reply':return post(m+'/comments',{text:v.value,...(v.comment?{replyTo:v.comment}:{})});
    case 'moment_uncomment':return del(m+'/comments/'+E(v.comment));
    case 'moments_read':return post('/moments/read',{},'',false);
    case 'notices_read':return post('/moment-notices/read',undefined,'',false);
    case 'favorite_text':return post('/favorites',{text:v.value},'',false);
    case 'favorite_note':return post('/favorites',{note:{text:v.value}},'',false);
    case 'favorite_message':return post('/favorites',{messageId:v.message},'',false);
    case 'favorite_delete':return del(f);
    case 'favorite_star':return patch(f,{starred:v.flag},'');
    case 'favorite_tag_add':return patch(f,{addTags:[v.value]},'');
    case 'favorite_tag_remove':return patch(f,{removeTags:[v.value]},'');
    case 'favorite_edit':return put(f+'/note',{text:v.value});
    case 'favorite_rename':return patch('/favorite-tags/'+E(v.tag),{name:v.value},'');
    case 'favorite_drop_tag':return del('/favorite-tags/'+E(v.tag));
    case 'official_add':return post('/official-accounts',{id:v.target});
    case 'official_remove':return del(o,undefined,asyncAccount);
    case 'official_star':return put(o+'/star',{starred:v.flag},asyncAccount);
    case 'official_menu':need(context.buttonKey);return post(o+'/menu-clicks',{buttonId:Number(v.button),key:context.buttonKey});
    case 'official_refresh':return post(o+'/refresh',undefined,'',false);
    case 'sticker_save':need(context.preparation);return post('/custom-stickers',{source:{kind:'prepared',preparationId:context.preparation}},media);
    case 'sticker_drop':return del('/custom-stickers/'+E(v.sticker),undefined,media,true);
    case 'sticker_move':return patch('/custom-stickers/'+E(v.sticker),{position:{afterId:v.after||null}},media,true);
    case 'pack_add':return put('/sticker-packs/'+E(v.pack)+'/membership',{},media,true);
    case 'pack_remove':return del('/sticker-packs/'+E(v.pack)+'/membership',undefined,media,true);
    case 'sticker_sync':return post('/sticker-syncs',{scope:'all'},media);
    case 'send_text':return send({kind:'text',text:v.value});
    case 'send_image':need(context.upload);return send({kind:'image',sourceId:context.upload},media);
    case 'send_sticker':return send({kind:'sticker',source:{kind:'saved',stickerId:v.sticker}},media);
    case 'quote':return send({kind:'text',text:v.value,quote:{messageId:v.message}});
    case 'recall':need(context.serverId);return post(msg+'/recall',{serverId:String(context.serverId)});
    case 'reminder':return post('/message-reminders',{messageId:v.message,remindAt:v.when},'',false);
    case 'cancel_reminder':return del('/message-reminders/'+E(v.reminder));
    case 'translate':return post(msg+'/translation',{to:v.language},'',false);
    case 'untranslate':return del(msg+'/translation');
    case 'transcript':return post(msg+'/transcript',undefined,'',false);
    case 'forward':return post('/forwards',{mode:'separate',sourceThreadId:v.thread,destination:v.destination,messageIds:[v.message]});
    default:throw Error('此微信操作未开放');
  }
}
