import { setTimeout as sleep } from 'node:timers/promises';
import {createWeixinApi,normalizeWeixinApiBaseUrl,WEIXIN_QR_BASE_URL,extractWeixinText,weixinMessageId,rejectedProviderResponse,splitWeixinText} from '../vendor/weixin-api.mjs';
import { dayTime,due,ownerKey } from './pond.mjs';
import {validImage} from '../native/catalog.mjs';
import {stickerFile} from './faces.mjs';
import {options,safeAudit} from './tools.mjs';

const server=(s,fallback)=>!s?fallback:normalizeWeixinApiBaseUrl(s.includes('://')?s:'https://'+s);
const errorText=e=>e.message==='sign-in'?'请先从养鱼面板打开 DSH，登录 DeepSeek 账号。':'暂时没能连接模型，请稍后再试，或在面板检查 DeepSeek 登录和额度。';
export class WeChat{
  constructor(store,companion,api=createWeixinApi()){
    this.store=store;this.ai=companion;this.api=api;this.account=store.get('account');this.status='unbound';
    this.busy=0;this.pair=null;this.chain=Promise.resolve();
  }
  get owner(){return this.store.get('owner','first')}
  summary(){
    const p=this.pair;
    return {status:this.status,bound:!!this.account,phase:p?.state||'',hint:p?.hint||'',last:this.store.get('last',0),
      sent:this.store.get('sent',''),event:this.store.get('event',''),active:this.busy>0};
  }
  async startPair(){
    if(this.account&&this.status!=='expired')throw Error('请先解除旧绑定');
    this.pair?.abort.abort();
    const p=this.pair={state:'creating',abort:new AbortController(),end:Date.now()+300000};
    try{
      const info=await this.api.beginLogin({signal:p.abort.signal});
      if(this.pair!==p)return;
      Object.assign(p,{qr:info.qrcodeUrl,state:'pending',id:info.qrcode,base:WEIXIN_QR_BASE_URL});
      void this.pollPair(p);
    }catch{if(this.pair===p){p.state='error';p.hint='申请二维码失败，请检查微信通道后重试。';}}
  }
  verify(code){
    if(this.pair?.state!=='verify'||!/^\d{4,8}$/.test(code))throw Error('请在微信提示后填写匹配的数字');
    this.pair.code=code;this.pair.state='scanned';
  }
  async pollPair(p){
    const signal=p.abort.signal;
    try{
      while(!signal.aborted&&Date.now()<p.end){
        if(p.state==='verify'){await sleep(700,undefined,{signal});continue;}
        const result=await this.api.pollLogin({qrcode:p.id,baseUrl:p.base,verifyCode:p.code,signal});
        if(signal.aborted||this.pair!==p)return;
        p.code=undefined;
        if(result.status==='wrong_owner'){p.state='error';p.hint='绑定者与首次绑定不一致，请核对微信。';return}
        if(result.status==='confirmed'){
          const isolated=this.api.isolated===true;
          if(isolated?!result.binding?.isolated:!result.bot_token||!result.ilink_bot_id||!result.ilink_user_id)throw Error();
          const owner=isolated?result.binding.user:ownerKey(result.ilink_user_id);
          const previous=this.store.get('owner');
          if(previous&&previous!==owner){
            p.state='error';p.hint='绑定者不一致。为保护原来的记忆，请使用首次绑定的微信。';return;
          }
          const account=isolated?result.binding:{token:result.bot_token,bot:result.ilink_bot_id,user:result.ilink_user_id,
            baseUrl:server(result.baseurl,p.base)};
          if(isolated)await this.api.bind({...account,signal});
          if(!previous){
            this.store.db.exec('BEGIN IMMEDIATE');
            try{
              this.store.save(owner,this.store.config('first'));
              this.store.db.prepare("UPDATE facts SET owner=? WHERE owner='first'").run(owner);
              for(const table of ['desk_items','fact_flags'])this.store.db.prepare("UPDATE "+table+" SET owner=? WHERE owner='first'").run(owner);
              for(const kind of ['persona-saved:','persona-history:','tool-options:','tool-audit:']){
                this.store.db.prepare('UPDATE kv SET k=? WHERE k=?').run(kind+owner,kind+'first');
              }
              this.store.set('owner',owner);this.store.db.exec('COMMIT');
            }catch(e){this.store.db.exec('ROLLBACK');throw e;}
          }
          this.store.set('cursor','');this.store.set('context','');this.store.set('last',0);
          this.store.set('account',account);this.account=account;
          this.pair=null;this.run();return;
        }
        if(result.status==='scaned_but_redirect')p.base=server(result.redirect_host,p.base);
        if(['expired','binded_redirect','verify_code_blocked'].includes(result.status)){
          p.state='error';p.hint=result.status==='expired'?'二维码已过期，请重新生成。':result.status==='binded_redirect'?'微信已有绑定。请先在微信 ClawBot 管理中核实。':'配对码暂不可用，请重新扫码。';return;
        }
        p.state=result.status==='need_verifycode'?'verify':result.status==='wait'?'pending':'scanned';
        await sleep(1000,undefined,{signal});
      }
      if(!signal.aborted){p.state='error';p.hint='本次配对已超时，请重新扫码。';}
    }catch{if(!signal.aborted){p.state='error';p.hint='微信连接中断，请重新生成二维码。';}}
  }
  run(){
    if(!this.account)return;
    this.stop?.abort();this.stop=new AbortController();
    this.status='connecting';this.loop=this.monitor(this.account,this.stop.signal);
  }
  async monitor(acc,signal){
    let n=0;
    while(!signal.aborted){
      try{
        if(this.status!=='online')await this.api.notifyStart({...acc,signal});
        if(signal.aborted)return;
        this.status='online';
        const response=await this.api.getUpdates({...acc,signal,getUpdatesBuf:this.store.get('cursor','')});
        if(signal.aborted)return;
        const code=rejectedProviderResponse(response,['errcode','ret']);
        if(code==='-14'){this.status='expired';return;}
        if(code)throw Error('updates');
        n=0;
        for(const m of response.msgs??[]){
          if(signal.aborted)return;
          await this.serial(()=>this.receive(acc,m,signal));
        }
        if(!signal.aborted&&response.get_updates_buf)this.store.set('cursor',response.get_updates_buf);
        if(!response.msgs?.length)await sleep(350,undefined,{signal});
      }catch(e){
        if(signal.aborted)return;
        if(e.code==='stale-token'||String(e.providerCode)==='-14'){this.status='expired';return;}
        this.status='retrying';
        await sleep(Math.min(60000,2000*2**Math.min(n++,5)),undefined,{signal}).catch(()=>{});
      }
    }
  }
  serial(fn){
    const run=this.chain.then(async()=>{this.busy++;try{return await fn();}finally{this.busy--;}});
    this.chain=run.catch(()=>{});return run;
  }
  async ownerNotice(owner,text,stillValid=()=>true){
    const acc=this.account;
    if(!acc||this.owner!==owner||this.status!=='online'||!this.stop)return false;
    return this.serial(async()=>{
      if(!stillValid()||this.account!==acc||this.owner!==owner||this.status!=='online'||this.stop.signal.aborted||!this.store.get('context'))return false;
      await this.send(acc,text,this.stop.signal);
      return true;
    });
  }
  async ownerPreview(owner,bytes,id,valid,inline=false){
    const invoke=async()=>{
      const acc=this.account;
      if(!valid()||this.status!=='online'||this.owner!==owner||!acc||!this.stop||!this.store.get('context'))return false;
      try{
        const mime=validImage(bytes);
        await this.api.sendImage({...acc,toUserId:acc.user,contextToken:this.store.get('context'),
          signal:AbortSignal.any([this.stop.signal,AbortSignal.timeout(38000)]),
          file:{fileName:'review-'+id+'.'+mime.slice(6),bytes,deliveryKey:'approve-'+id}});
        return valid()&&this.owner===owner&&this.account===acc;
      }catch{return false}
    };
    return inline?invoke():this.serial(invoke);
  }
  async receive(acc,m,signal){
    if(signal.aborted||acc!==this.account||m.message_type===2||m.from_user_id!==acc.user||
      m.group_id||m.room_id||m.chatroom_id)return;
    const id=weixinMessageId(m);
    const now=Date.now();
    if(!id||!this.store.claim(this.api.isolated?id:ownerKey(acc.bot+'|'+id),now))return;
    if(m.context_token)this.store.set('context',m.context_token);
    this.store.set('last',now);
    const text=extractWeixinText(m);
    if(text&&(this.jobs||this.actions)){
      const native=m.item_list?.length===1&&m.item_list[0].type===1&&!m.item_list[0].ref_msg&&!m.item_list[0].refer_msg&&!m.refer_msg&&!m.ref_msg;
      if(this.actions){
        const change=await this.actions.privateMessage(this.owner,text,native);
        if(change!==null){
          if(!signal.aborted&&acc===this.account)await this.send(acc,change,signal,m.run_id);
          return;
        }
      }
      const control=/^(批准任务|发布结果|取消任务|拒绝任务|重试任务|待审批|查看审批|审批列表|任务进度|任务状态|任务结果|查看结果)/.test(text.trim());
      const reply=control&&!native?'审批操作只能由你在私聊中发送独立的文字指令。':this.jobs?await this.jobs.privateMessage(this.owner,text):null;
      if(reply!==null){
        if(!signal.aborted&&acc===this.account)await this.send(acc,reply,signal,m.run_id);
        return;
      }
    }
    const shared=text?this.social?.ownerRecall(text):null;
    const fresh=()=>!shared||shared.account===this.social.key&&this.social.links.fresh(shared.account,shared);
    let result;
    try{result=text==='圈内资料'?{text:shared?.entries.length?shared.entries.map(x=>'「'+x.社交圈+'」'+x.公开条目).join('\n'):'还没有分享给本人私聊的圈内资料。'}:
      text?await this.ai.turn(this.owner,text,{now,shared:shared?.entries||[],live:fresh}):{text:'我可以读文字和微信已转成文字的语音。'};}
    catch(e){result={text:errorText(e)};}
    if(signal.aborted||acc!==this.account)return;
    if(!fresh())return;
    if(result.text)await this.send(acc,result.text,signal,m.run_id,fresh);
    if(signal.aborted||acc!==this.account)return;
    const settings=options(this.store,this.owner);
    const media={...acc,toUserId:acc.user,contextToken:m.context_token||this.store.get('context')||undefined,
      runId:m.run_id,signal:AbortSignal.any([signal,AbortSignal.timeout(36000)])};
    const start=Date.now(),context={channel:'private',owner:this.owner,st:this.store};
    if(result.face&&settings.stickers!=='off'&&(result.explicit||settings.stickers==='auto')){
      try{
        const social=this.social;
        const pick=social?await social.gallery.resolve({account:social.privateTarget,kind:'owner',target:social.privateTarget},result.face):null;
        if(signal.aborted||acc!==this.account||options(this.store,this.owner).stickers==='off'||pick&&!pick.valid())return;
        const file=pick?.file||stickerFile(result.face);
        await this.api.sendImage({...media,file:{...file,deliveryKey:'face-'+ownerKey(acc.bot+':'+id)}});
        this.store.set('last-face:'+this.owner,now);
        safeAudit(context,'sticker','ok',Date.now()-start);
      }catch{
        safeAudit(context,'sticker','error',Date.now()-start);
        if(!result.text&&!signal.aborted&&acc===this.account)await this.send(acc,'这张表情图暂时没能发出去。',signal,m.run_id);
      }
    }
    if(result.attachment&&settings.files&&!signal.aborted&&acc===this.account){
      try{
        const doc=this.ai.desk.read(this.owner,result.attachment);
        await this.api.sendFile({...media,file:{fileName:doc.filename,bytes:doc.bytes,deliveryKey:'doc-'+ownerKey(acc.bot+':'+id)}});
        safeAudit(context,'document','ok',Date.now()-start);
      }catch{
        safeAudit(context,'document','error',Date.now()-start);
        if(!signal.aborted&&acc===this.account)await this.send(acc,'文档已在工作台保存，微信附件未确认送达。',signal,m.run_id);
      }
    }
  }
  async send(acc,text,signal,runId,valid=()=>true){
    for(const part of splitWeixinText(text.slice(0,5000))){
      signal.throwIfAborted();
      if(this.account!==acc||!valid())return;
      await this.api.sendText({...acc,toUserId:acc.user,contextToken:this.store.get('context')||undefined,
        text:part,runId,signal});
    }
  }
  async tick(now=Date.now()){
    if(this.status!=='online'||!this.account||this.busy)return;
    const owner=this.owner, st=this.store,acc=this.account;
    const signal=this.stop.signal;
    if(!st.get('context')||!due(st.config(owner),st.get('last',0),st.get('attempt',''),now))return;
    const day=dayTime(now).day, started=Date.now();
    st.set('attempt',day); // reserve before inference, including across restarts
    st.set('event','正在准备问候');
    try{
      const text=await this.ai.answer(owner,'',{proactive:true,now});
      if(text.includes('[SKIP]')||text.length>150){st.set('event','今天保持安静');return;}
      if(signal.aborted||this.account!==acc||this.status!=='online'||this.busy||
        !due(st.config(owner),st.get('last',0),st.get('sent',''),now+(Date.now()-started))) {
        st.set('event','临时取消，避免打扰');return;
      }
      await this.send(acc,text,signal);
      st.set('sent',day);st.set('event','微信已接受今天的问候');
    }catch{st.set('event','本次未送达，今天不重复尝试');}
  }
  async disconnect(){
    this.jobs?.disconnectOwner(this.owner);this.actions?.revoke();
    this.pair?.abort.abort();this.pair=null;
    this.stop?.abort();const acc=this.account;this.account=null;this.status='unbound';
    this.ai.forgetContext(this.owner);
    for(const key of ['account','cursor','context','last'])this.store.set(key,null);
    if(acc)await this.api.notifyStop({...acc,signal:AbortSignal.timeout(5000)}).catch(()=>{});
  }
}
