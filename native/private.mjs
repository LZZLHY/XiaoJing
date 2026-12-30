// iLink vault. Only this process owns the session, native identities and cursors.
// Its IPC has exactly one recipient. No endpoint, recipient or token from a caller
// is used to construct a provider request.
import {createHash,randomBytes} from 'node:crypto';
import fs from 'node:fs';
import {createWeixinApi,extractWeixinText,weixinMessageId,WEIXIN_QR_BASE_URL,normalizeWeixinApiBaseUrl} from '../vendor/weixin-api.mjs';
const id=value=>createHash('sha256').update(String(value)).digest('hex');
const ref=()=>randomBytes(24).toString('hex');
const url=(s,fallback)=>!s?fallback:normalizeWeixinApiBaseUrl(s.includes('://')?s:'https://'+s);
const reject=()=>{throw Object.assign(Error('binding'),{code:'binding'})};
export function saveVault(file,data){
  const tmp=file+'.new';
  const fd=fs.openSync(tmp,'w',0o600);
  try{fs.writeFileSync(fd,JSON.stringify(data));fs.fsyncSync(fd)}finally{fs.closeSync(fd)}
  fs.renameSync(tmp,file);
}
export function credentials(acc,cursor='',context=''){
  if(!acc?.bot||!acc.user||!acc.token||!acc.baseUrl)reject();
  const handle=ref(),stamp=ref();
  return {account:acc,owner:id(acc.user),handle,history:{[stamp]:cursor||''},cursor:stamp,context:context||'',contextRef:context?ref():''};
}
export function projection(state){
  return {user:state.owner,bot:id(state.account.bot),handle:state.handle,isolated:true};
}
export class PrivateGateway{
  constructor(file,api=createWeixinApi()){
    this.file=file;this.api=api;this.pair=null;this.runs=new Map();
    this.state=fs.existsSync(file)?JSON.parse(fs.readFileSync(file,'utf8')):{};
  }
  save(next=this.state){saveVault(this.file,next);this.state=next}
  async dispatch(op,b,signal){
    if(op==='health')return {ok:true};
    if(op==='beginLogin'){
      const info=await this.api.beginLogin({signal});
      this.pair={id:ref(),code:info.qrcode,base:WEIXIN_QR_BASE_URL,until:Date.now()+300000};
      return {qrcode:this.pair.id,qrcodeUrl:info.qrcodeUrl};
    }
    if(op==='pollLogin'){
      const p=this.pair;
      if(!p||p.until<Date.now()||b.qrcode!==p.id)return {status:'expired'};
      const result=await this.api.pollLogin({qrcode:p.code,baseUrl:p.base,verifyCode:b.verifyCode,signal});
      if(this.pair!==p||signal.aborted)return {status:'expired'};
      if(result.status==='confirmed'){
        const s=credentials({user:result.ilink_user_id,bot:result.ilink_bot_id,token:result.bot_token,baseUrl:url(result.baseurl,p.base)});
        this.pair=null;
        if(this.state.owner&&this.state.owner!==s.owner)return {status:'wrong_owner'};
        // Pairing is only committed once the business layer has checked the
        // original binding. A QR attempt cannot replace an existing owner.
        this.pending={s,until:Date.now()+30000};
        return {status:'confirmed',binding:projection(s)};
      }
      if(result.status==='scaned_but_redirect')p.base=url(result.redirect_host,p.base);
      return {status:result.status};
    }
    if(op==='bind'){
      const p=this.pending;
      if(!p||p.until<Date.now()||p.s.handle!==b.handle||p.s.owner!==b.user)reject();
      this.save(p.s);this.pending=null;this.runs.clear();return {ok:true};
    }
    const s=this.state,acc=s.account;
    if(!acc||!s.handle||s.handle!==b.handle)reject();
    const upstream={...acc,signal};
    if(op==='notifyStart'){await this.api.notifyStart(upstream);return {ok:true}}
    if(op==='notifyStop'){
      this.save({owner:s.owner});this.runs.clear();this.pair=this.pending=null;
      await this.api.notifyStop(upstream);return {ok:true};
    }
    if(op==='getUpdates'){
      if(this.polling)throw Error('busy');
      this.polling=true;
      try{
        const cursor=b.getUpdatesBuf||s.cursor;
        if(!Object.hasOwn(s.history,cursor))reject();
        const page=await this.api.getUpdates({...upstream,getUpdatesBuf:s.history[cursor]});
        if(s!==this.state||signal.aborted)reject();
        const msgs=[];
        for(const m of page.msgs||[]){
          if(m.from_user_id!==acc.user||m.message_type===2||m.group_id||m.room_id||m.chatroom_id)continue;
          const mid=weixinMessageId(m);if(!mid)continue;
          const text=extractWeixinText(m)?.slice(0,12500),key=id(acc.bot+'|'+mid);
          const strict=m.item_list?.length===1&&m.item_list[0].type===1&&!m.item_list[0].ref_msg&&!m.item_list[0].refer_msg&&!m.refer_msg&&!m.ref_msg;
          if(m.context_token){s.context=m.context_token;s.contextRef=ref()}
          this.runs.set(key,{runId:m.run_id,context:m.context_token});
          if(this.runs.size>256)this.runs.delete(this.runs.keys().next().value);
          msgs.push({from_user_id:s.owner,message_id:key,run_id:key,context_token:s.contextRef,
            item_list:!text?[]:strict?[{type:1,text_item:{text}}]:[{type:3,voice_item:{text}}]});
        }
        const changed=page.get_updates_buf&&page.get_updates_buf!==s.history[cursor];
        if(changed){
          // Keep both sides of the cursor handoff until the caller acknowledges it.
          const next=ref();s.history={[cursor]:s.history[cursor],[next]:page.get_updates_buf};s.cursor=next;
        }
        if(changed||msgs.length)this.save();
        return {ret:page.ret,errcode:page.errcode,msgs,get_updates_buf:s.cursor};
      }finally{this.polling=false}
    }
    if(!['sendText','sendImage','sendFile'].includes(op)||b.toUserId!==s.owner)reject();
    const known=this.runs.get(b.runId);
    const input={...upstream,toUserId:acc.user,contextToken:known?.context||s.context||undefined,runId:known?.runId};
    if(op==='sendText'){
      if(typeof b.text!=='string'||!b.text||b.text.length>1800)reject();
      await this.api.sendText({...input,text:b.text});
    }else{
      const f=b.file;
      if(!f||!/^[^/\\\x00-\x1f]{1,220}$/.test(f.fileName)||typeof f.data!=='string'||f.data.length>14000000)reject();
      const bytes=Buffer.from(f.data,'base64');
      if(!bytes.length||bytes.length>10485760)reject();
      await this.api[op]({...input,file:{fileName:f.fileName,bytes,deliveryKey:f.deliveryKey}});
    }
    return {ok:true};
  }
}
