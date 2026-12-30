import {Access} from './access.mjs';
import {hex,hash,requireRule} from './store.mjs';
import {privateText} from '../fish/journal.mjs';
import {severe} from '../fish/faces.mjs';
const secretPrompt=/^(?:同意开通|确认删除助手|申请开通|助手说明|进入我的助手|退出我的助手|个人助手|我的助手|我的权限|我的工作台|删除我的助手|暂停我的助手|恢复我的助手|助手帮助|申请权限|我是管理员|批准微信|执行微信|批准任务|发布结果|确认微信|取消微信|查看微信申请)/;
const plain=(text,after)=>({text,after});
const denyText=e=>/^[\u4e00-\u9fff]/.test(e?.message)?e.message.slice(0,150):'这次服务暂时不可用，请稍后再试。';
const management=/^(?:同意开通|确认删除助手|申请开通|助手说明|进入我的助手|退出我的助手|个人助手|我的助手|我的权限|我的工作台|删除我的助手|暂停我的助手|恢复我的助手|助手帮助|申请权限)(?:\s|$)/;
const elevated=/^(批准微信|执行微信|确认微信|微信审批|微信待确认|取消微信|查看微信申请|批准任务|发布结果|拒绝任务|我(是|就是)管理员|服务器状态|重启服务器|修改群名|修改微信)/;
export class DirectHost extends Access{
  constructor(opts){
    super(opts);this.gallery=opts.gallery;this.queue=[];this.working=new Set();this.running=true;
    this.limit=4;this.pending=new Set();this.onRequest=opts.onRequest;
  }
  observe(key,e){
    if(!this.running||key!==this.account||![key,e.peer,e.id].every(x=>hex(x))||!e.text||!Number.isFinite(e.at)||!/^\d{1,19}$/.test(e.seq))return;
    const row=this.row(key,e.peer),cfg=this.global(key),now=this.s.now();
    if(!this.available(row,true)||row.revision!==e.revision||BigInt(e.seq)<=BigInt(cfg.since)||BigInt(e.seq)<=BigInt(row.policy.since)||
       e.at<Math.max(cfg.at,row.policy.sinceAt)-3000||e.at<now-180000||e.at>now+60000)return;
    if(!this.s.receive(key,e,'direct',row.revision))return;
    if(this.queue.length>=80||this.queue.filter(v=>v.e.peer===e.peer).length>=8){this.s.mark(key,e.id,'limited');return}
    if(e.plain&&/^(?:退出我的助手|暂停我的助手|删除我的助手)$/.test(e.text.trim())){
      this.sessions.delete(e.peer);this.clear(row.space);
      this.queue=this.queue.filter(j=>j.row.space!==row.space);
      this.stopTurn(e.peer);
    }
    this.queue.push({e,key,row,epoch:cfg.epoch});this.drain();
  }
  drain(){
    while(this.running&&this.working.size<this.limit&&this.queue.length){
      const i=this.queue.findIndex(j=>!this.working.has(j.e.peer));if(i<0)break;
      const job=this.queue.splice(i,1)[0],peer=job.e.peer;
      this.working.add(peer);this.pending.add(job);
      this.process(job).catch(()=>this.s.mark(job.key,job.e.id,'failed')).finally(()=>{
        this.working.delete(peer);this.pending.delete(job);this.drain();
      });
    }
  }
  stopTurn(peer){for(const j of this.pending)if(!peer||j.e.peer===peer)j.cancelled=true}
  reset(){super.reset();this.stopTurn();this.queue=[]}
  takeover(key,e){
    const row=this.row(key,e.peer);
    if(!row)return;
    this.s.pause(key,e.peer);this.stopTurn(e.peer);this.clear(row.space);
    this.queue=this.queue.filter(v=>v.e.peer!==e.peer);
  }
  valid(job){
    const {row,e,key,epoch}=job,current=this.row(key,e.peer);
    return this.running&&!job.cancelled&&this.account===key&&this.available(current,true)&&current.revision===row.revision&&
      current.space===row.space&&this.global(key).epoch===epoch&&this.s.now()-e.at<300000&&
      (!job.route||this.scope(current).epoch===job.route.epoch)&&(!job.shared||this.links.fresh(key,job.shared))&&
      (!job.session||this.inside(current)&&this.sessions.get(row.peer)===job.session);
  }
  async process(job){
    const {row,e,key}=job;
    this.s.mark(key,e.id,'running');
    if(!this.valid(job)){this.s.mark(key,e.id,'cancelled');return}
    const text=e.text.trim();
    if(!this.s.charge(row.space,'messages',Math.max(row.policy.cap*5,100))&&!management.test(text)){this.s.mark(key,e.id,'limited');return}
    let outcome;
    try{outcome=await this.handle(job,text)}
    catch(err){outcome=plain(denyText(err))}
    if(!outcome?.text||!this.valid(job)){this.s.mark(key,e.id,outcome?'cancelled':'silent');return}
    const id=hash([key,e.peer,e.id,'direct']),valid=()=>this.valid(job);
    const payload={key,source:e.id,peer:e.peer,revision:row.revision,id};
    const msg=String(outcome.text).replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\u202A-\u202E\u2066-\u2069]/g,'').slice(0,1450);
    const receipt=await this.s.deliver({id,account:key,scope:e.peer,source:e.id,valid},()=>this.rooms.link('direct',{...payload,text:msg}));
    this.s.mark(key,e.id,receipt.state);
    if(outcome.after&&valid()){
      await outcome.after(receipt.state==='accepted');
      this.rooms.grantedAt=0;
    }
    if(receipt.state!=='accepted'||!outcome.face||!valid()||!this.selected(row).includes('stickers')||severe.test(text))return;
    if(!this.s.charge(row.space,'stickers',12))return;
    const pick=this.selected(row).includes('gallery')?await this.gallery.resolve({account:key,kind:'person',target:e.peer},outcome.face):null;
    const mediaId=hash([id,'image']);
    await this.s.deliver({id:mediaId,account:key,scope:e.peer,source:e.id,valid:()=>valid()&&(!pick||pick.valid())},
      ()=>this.rooms.link('direct',{...payload,id:mediaId,face:outcome.face,asset:pick?.asset}));
  }
  async handle(job,text){
    const {row,e,key}=job,p=row.policy;
    if(secretPrompt.test(text)&&!e.plain)return plain('开通、切换与管理只接受本人新发的独立文字指令。');
    if(elevated.test(text))return plain('这个入口没有微信号管理、服务器或号主审批权限。');
    if(['助手说明','个人助手','我的助手','申请开通','助手帮助'].includes(text)){
      if(!p.invite)return plain('这段私聊只开启了公开 AI 分身。');
      if(row.state==='paused')return plain('你的助手已暂停。可以发「我的工作台」导出或删除资料。');
      if(row.state==='active')return plain(this.instruction(row)+'\n发「进入我的助手」开始，或发「退出我的助手」结束。');
      return plain(this.instruction(row)+'\n阅读后如同意，请在 5 分钟内单独回复「同意开通 '+this.issue(row,'join')+'」。不回复不会开通。');
    }
    if(text.startsWith('同意开通')){
      requireRule(row.state==='invited'&&p.invite,'目前没有待确认的申请。');
      const grants=this.consume(row,'join',text.slice(4).trim());
      requireRule(hash(grants)===hash(this.registry.granted(key,'person',row.peer)),'授权刚有变动，请重新发「助手说明」。');
      return plain('已收到你的同意。下一步请发「进入我的助手」，普通私聊不会自动进入私人空间。',ok=>{
        if(ok)this.update(row,'active',{...p,accepted:true,acceptedAt:this.s.now(),consent:grants,selected:grants});
      });
    }
    if(text==='退出我的助手'){
      this.sessions.delete(row.peer);this.stopTurnExcept(job);
      return plain('已退出个人助手。之后的普通聊天不会使用你的私人资料。');
    }
    if(text==='进入我的助手'){
      if(row.state==='invited')return plain('请先发「助手说明」，阅读并确认开通。');
      if(row.state!=='active'||!p.accepted)return plain('当前没有启用的个人助手资格。');
      return plain('已进入你的个人助手。每条答复会标明身份。静置 30 分钟或发「退出我的助手」会结束本次会话。发「我的权限」或「我的工作台」管理资料。',ok=>{if(ok)this.enter(row)});
    }
    if(text==='我的权限'){
      const use=this.s.usage(row.space);
      return plain(this.instruction(row)+'\n当前为'+(this.inside(row)?'个人助手':'普通私聊')+'。今天已调用模型 '+(use.model||0)+' 次、工具 '+(use.tools||0)+' 次。');
    }
    if(text==='我的工作台'){
      requireRule(p.accepted&&['active','paused'].includes(row.state),'请先发「助手说明」开通个人助手。');
      return plain('个人工作台 · '+(process.env.PORTAL_ORIGIN||'目前仅可通过受信任的本地入口访问')+'\n一次性登录码 '+this.oneTime(row)+'\n5 分钟有效，请不要转发。');
    }
    if(text==='删除我的助手'){
      requireRule(p.accepted);
      return plain('删除会清除你的私人空间、任务、文档及你发布的圈内资料。不能删除微信里已经收到的消息。确认请在 5 分钟内发「确认删除助手 '+this.issue(row,'erase')+'」。');
    }
    if(text.startsWith('确认删除助手')){
      this.consume(row,'erase',text.slice(6).trim());
      return plain('已收到删除申请。将停用服务、撤回分享并清除个人空间。',()=>this.erase(row));
    }
    if(text==='暂停我的助手'&&row.state==='active')return plain('将暂停你的助手和未完成任务。你仍可在工作台导出或删除资料。',()=>this.revoke(key,row.peer,'paused'));
    if(row.state==='paused')return null;
    if(text.startsWith('申请权限')&&p.accepted){
      const capability=text.slice(4).trim();
      const name=[...this.registry.list.values()].find(x=>x.roles.includes('person')&&(x.name===capability||x.label===capability));
      requireRule(name,'请只填写希望申请的插件名称。');
      requireRule(!this.registry.granted(key,'person',row.peer).includes(name.name),'此插件已在你的可选范围内。');
      requireRule(this.s.charge(row.space,'request',3),'今天的申请次数已用完。');
      await this.onRequest?.(row,name);
      return plain('已记录申请。只提交了插件类别，没有转交你的会话或任务材料。');
    }
    job.route=this.scope(row);
    if(this.inside(row,true)){
      job.session=this.sessions.get(row.peer);
      if(job.route.grants.includes('circles'))job.shared=this.links.recall(key,'person',row.peer,text);
      const out=await this.agents('turn',{scope:job.route,text,shared:job.shared?.entries||[]});
      return {text:'「我的助手」'+out.text,face:out.face};
    }
    if(p.mode==='silent')return null;
    const matched=text.startsWith(p.name)||text.startsWith('小鲸')||text.startsWith('/ai ');
    if(p.mode==='wake'&&!matched)return null;
    if(privateText(text))return plain('这条消息可能含隐私凭据，公开分身已跳过。');
    const out=await this.agents('public',{scope:job.route,text,voice:{name:p.name,preset:p.preset,style:p.style}});
    return plain('「AI 分身」'+out.text);
  }
  stopTurnExcept(job){for(const j of this.pending)if(j!==job&&j.e.peer===job.e.peer)j.cancelled=true}
  stop(){this.running=false;this.reset()}
}
