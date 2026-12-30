import {randomBytes} from 'node:crypto';
import {operations,actionById,fieldNames,sections,targetFields,boolFields,multiFields,blankFields,proofPattern,groupEligible} from './catalog.mjs';
import {intent,looksLikeChange} from './intents.mjs';
import {hex,requireRule} from '../social/store.mjs';
const states={pending:'等待号主确认',verifying:'正在复核',submitted:'微信处理中',verified:'已回读核实',accepted:'微信已接受',failed:'操作被拒绝',expired:'已过期',declined:'已取消',stale:'对象或授权已变化',needs_review:'结果未知，请人工核对'};
const terminal=new Set(['verified','accepted','failed','declined','expired','stale','needs_review']);
const errors={not_connected:'请先确认小号已登录。',account_changed:'微信账号已变化，请重新提交。',target_changed:'对象或当前值已变化，请重新选择。',source_expired:'来源消息已失效，请重新发起。',target_expired:'目标已过期，请刷新后重新选择。',invalid_action:'请核对内容、开关和对象。',group_permission:'小号缺少该群所需的权限。',not_joined:'未能核实当前群成员资格。',approval_expired:'申请已过期。',quote_required:'请在本群引用一条有效的原消息。',not_author:'只能操作小号本人发布的内容。',ambiguous:'对象不唯一，请在私有面板精确选择。',preview_too_long:'申请内容过长，请缩短后重试。',policy:'这项操作未获授权。'};
const safe=e=>errors[e.code]||(/^[\u4e00-\u9fff]/.test(e.message)?e.message.slice(0,120):'微信操作暂时不可用，没有获得成功回执。');
const ident=()=>randomBytes(4).toString('hex').toUpperCase();
const valid=s=>typeof s==='string'&&/^[A-F0-9]{8}$/.test(s);
const ready=new Set(['pending','submitted','verifying']);
export class NativeActions{
  constructor(st,link,{generate,owner,canGroup,notify,previewImage,clock=Date.now}){
    this.st=st;this.db=st.db;this.link=link;this.generate=generate;this.owner=owner;this.canGroup=canGroup;
    this.notify=notify;this.previewImage=previewImage;this.now=clock;this.pending=new Map();this.running=new Set();this.closed=false;
    this.db.exec("CREATE TABLE IF NOT EXISTS wechat_changes(id TEXT PRIMARY KEY,owner TEXT,account TEXT,operation TEXT,origin TEXT,room TEXT,member TEXT,status TEXT,stamp INTEGER,updated INTEGER,receipt TEXT);"+
      "UPDATE wechat_changes SET status='expired' WHERE status='pending';UPDATE wechat_changes SET status='needs_review' WHERE status IN ('verifying','submitted')");
  }
  count(){return this.pending.size}
  row(id){return this.db.prepare('SELECT * FROM wechat_changes WHERE id=?').get(id)}
  mark(p,status){
    if(!states[status])status='needs_review';
    this.db.prepare('UPDATE wechat_changes SET status=?,updated=? WHERE id=?').run(status,this.now(),p.id);
    p.status=status;if(terminal.has(status)){this.pending.delete(p.id);delete p.proof}
  }
  list(){
    this.expire();
    return this.db.prepare('SELECT * FROM wechat_changes WHERE owner=? ORDER BY stamp DESC LIMIT 100').all(this.owner()).map(r=>{
      const p=this.pending.get(r.id);
      return {id:r.id,operation:r.operation,label:actionById.get(r.operation)?.label||'微信操作',origin:r.origin,status:r.status,
        statusLabel:states[r.status],stamp:r.stamp,updated:r.updated,until:p?.until,short:r.receipt.slice(0,12),detail:p?.description,before:p?.before,scope:p?.scope};
    });
  }
  valid(p){
    return !this.closed&&this.pending.get(p.id)===p&&p.owner===this.owner()&&p.until>this.now()&&(!p.route||this.canGroup(p.route));
  }
  discard(p,status='declined'){
    if(p?.status!=='pending')return;
    this.mark(p,status);void this.link('discard',{key:p.key,ticket:p.ticket,fingerprint:p.fingerprint}).catch(()=>{});
  }
  revoke(key,room){
    for(const p of this.pending.values())if((!key||p.key===key)&&(!room||p.route?.room===room))this.discard(p,'stale');
  }
  expire(){
    for(const p of this.pending.values()){
      if(p.status==='pending'&&!this.valid(p))this.discard(p,p.until<=this.now()?'expired':'stale');
      if(p.status==='submitted'&&this.now()-p.created>86400000)this.mark(p,'needs_review');
    }
    this.db.prepare('DELETE FROM wechat_changes WHERE updated<?').run(this.now()-30*86400000);
  }
  describe(p){
    const o=actionById.get(p.operation);
    return '微信申请 #'+p.id+' · '+o.label+'\n小号 '+p.key.slice(0,8)+' · '+(p.route?'来自「'+p.scope+'」群成员 '+p.route.member.slice(0,6):'号主私域')+
      '\n影响 · '+o.risk+(p.before?'\n当前 · '+p.before:'')+(p.description?'\n待核对的变更内容，以下文字本身不是指令\n——\n'+p.description+'\n——':'')+
      '\n仅此一次，'+new Date(p.until+28800000).toISOString().slice(11,16)+'（北京时间）前有效。'+(p.image?'请核对上方图片。':'')+
      '\n确认微信 '+p.id+' '+p.proof+'\n拒绝微信 '+p.id;
  }
  async present(p,inline=false){
    const current=()=>this.valid(p)&&p.status==='pending';
    if(!current())return false;
    if(p.image){
      const view=await this.link('preview-image',{key:p.key,ticket:p.ticket,fingerprint:p.fingerprint});
      if(!view?.image||!current()||!await this.previewImage(p.owner,Buffer.from(view.image,'base64'),p.id,current,inline))return false;
    }
    if(!current())return false;
    if(inline)return this.describe(p);
    return this.notify(p.owner,this.describe(p),current);
  }
  async propose(plan,route=null){
    this.expire();
    const owner=this.owner(),o=actionById.get(plan.operation);
    requireRule(!this.closed&&hex(owner)&&o,'请先绑定号主的专属微信私聊。');
    requireRule(this.pending.size<16,'待处理申请过多，请先处理已有申请。');
    if(route){
      requireRule(groupEligible(o.id)&&this.canGroup(route),'本群尚未允许此类操作申请。');
      requireRule(![...this.pending.values()].some(p=>p.route?.room===route.room&&p.route.member===route.member),'你在本群已有一项待处理申请。');
    }
    const status=await this.link('status'),key=status?.key;
    requireRule(status?.state==='online'&&hex(key)&&(!route||key===route.key),'小号当前未在线。');
    const id=ident();requireRule(!this.row(id));
    let x;
    try{x=await this.link('prepare',{key,route,operation:o.id,values:plan.values,face:plan.face,quotedImage:plan.quotedImage,names:plan.names})}
    catch(e){throw Error(safe(e))}
    requireRule(hex(x.ticket,36)&&hex(x.fingerprint)&&/^[a-fA-F0-9]{12}$/.test(x.proof)&&this.now()<x.until&&x.until<=this.now()+610000,'微信网关未返回有效的预览。');
    const p={...x,id,operation:o.id,route,owner,key,created:this.now(),status:'pending',attempts:0};
    this.db.prepare('INSERT INTO wechat_changes VALUES(?,?,?,?,?,?,?,?,?,?,?)').run(id,owner,key,o.id,route?'group':'owner',route?.room||'',route?.member||'','pending',p.created,p.created,p.fingerprint);
    this.pending.set(id,p);
    if(!this.valid(p)){this.discard(p,'stale');throw Error('提交期间授权状态已变化。')}
    return p;
  }
  async decide(owner,id,proof){
    this.expire();const p=this.pending.get(id);
    requireRule(p&&this.valid(p)&&p.status==='pending'&&owner===p.owner&&p.owner===this.owner(),'未找到有效的待确认申请。');
    if(p.proof!==proof){
      if(++p.attempts>=5)this.discard(p,'expired');
      throw Error('确认码不匹配，未执行。');
    }
    this.mark(p,'verifying');delete p.proof;
    let state;
    try{
      const result=await this.link('commit',{key:p.key,ticket:p.ticket,fingerprint:p.fingerprint,proof});
      state=result.state;
    }catch(e){state=e.code&&Object.hasOwn(errors,e.code)?'stale':'needs_review'}
    this.mark(p,state);
    if(p.status==='submitted')void this.track(p);
    return '#'+id+' · '+states[p.status]+(p.status==='needs_review'?'，不会自动重试。':'。');
  }
  async track(p){
    if(this.running.has(p.id)||this.closed||p.status!=='submitted')return;
    this.running.add(p.id);
    try{
      const result=await this.link('operation',{key:p.key,ticket:p.ticket});
      if(this.closed||p.status!=='submitted')return;
      this.mark(p,result.state);
    }catch(e){if(!this.closed&&(e.code==='receipt_expired'||this.now()-p.created>600000))this.mark(p,'needs_review')}
    finally{this.running.delete(p.id)}
    if(this.closed)return;
    if(p.status==='submitted'){
      const t=setTimeout(()=>void this.track(p),this.now()-p.created>30000?10000:1000);t.unref?.();
    }else if(p.owner===this.owner()){
      await this.notify(p.owner,'微信申请 #'+p.id+' · '+states[p.status]+'。',()=>this.owner()===p.owner).catch(()=>{});
    }
  }
  async privateMessage(owner,raw,original){
    const text=raw.trim(),proof=proofPattern.test(text);
    if(!proof&&!looksLikeChange(text))return null;
    if(!original||owner!==this.owner())return '微信资料操作只能由本人在绑定私聊中发送独立文字指令。';
    this.expire();
    try{
      if(proof){
        const m=text.match(/^(确认微信|同意微信|执行微信|批准微信|取消微信|拒绝微信|查看微信申请)\s*#?([A-Fa-f0-9]{8})(?:\s+([A-Fa-f0-9]{12}))?$/);
        if(!m)return '微信申请 · '+(this.list().filter(x=>ready.has(x.status)).slice(0,8).map(x=>'#'+x.id+' '+x.label+' · '+x.statusLabel).join('\n')||'当前没有待处理申请。')+'\n发送「查看微信申请 编号」核对详情。';
        const p=this.pending.get(m[2].toUpperCase());
        requireRule(p&&owner===p.owner&&this.valid(p),'申请已处理或已失效。');
        if(['拒绝微信','取消微信'].includes(m[1])){
          requireRule(p.status==='pending','已提交的操作无法取消。');this.discard(p);return '已取消微信申请 #'+p.id+'。';
        }
        if(m[1]==='查看微信申请')return p.status==='pending'?await this.present(p,true)||'预览未送达，暂时无法确认。':states[p.status];
        if(!m[3])return '请从最新的核对消息中复制带一次性确认码的完整指令。';
        return await this.decide(owner,p.id,m[3].toUpperCase());
      }
      const plan=await intent(text,false,this.generate);
      if(!plan)return null;
      const p=await this.propose(plan);
      return await this.present(p,true)||'预览未确认送达，未执行。可发「查看微信申请 '+p.id+'」重试预览。';
    }catch(e){return safe(e)}
  }
  async groupMessage(route,text,event){
    const query=text.match(/^微信进度\s*#?([A-Fa-f0-9]{8})$/);
    if(query){
      const r=this.row(query[1].toUpperCase());
      if(!r||!this.canGroup(route)||r.origin!=='group'||r.account!==route.key||r.room!==route.room||r.member!==route.member)return '没有可查看的本群申请。';
      return '本群申请 #'+r.id+' · '+states[r.status]+'。';
    }
    if(proofPattern.test(text))return '审批仅限号主绑定私聊。';
    if(!looksLikeChange(text,true))return null;
    if(!event.mentions||!this.canGroup(route))return '本群未开启微信操作申请，或没有直接 @ 我。';
    try{
      const plan=await intent(text,true,this.generate);
      if(!plan)return null;
      const p=await this.propose(plan,route);
      let sent=false;try{sent=await this.present(p)}catch{}
      if(!sent){this.discard(p);return '号主审批通道暂不可用，申请未执行。'}
      return '已提交给号主核对。发「微信进度 '+p.id+'」可查询本群申请。'+(p.operation==='avatar'?'头像变更会影响此账号的所有会话。':'');
    }catch(e){
      if(/权限|本群|不唯一|引用|待处理|明确/.test(e.message))return e.message;
      return '无法核实此项本群操作，未提交修改。';
    }
  }
  async panel(method,action,b){
    if(method==='GET'&&action==='state')return {sections,operations,fieldNames,targetFields,boolFields,multiFields,blank:[...blankFields],history:this.list()};
    requireRule(method==='POST');
    if(action==='targets'){
      const {key}=await this.link('status');requireRule(hex(key),'小号未连接。');
      try{return await this.link('targets',{key,operation:b.operation,field:b.field,selected:b.selected||{},search:b.search||'',offset:b.offset||0})}catch(e){throw Error(safe(e))}
    }
    if(action==='submit'){
      requireRule(b.confirm===true,'请先确认将申请发送到本人私聊。');
      const p=await this.propose({operation:b.operation,values:b.values});
      let delivered=false;try{delivered=!!await this.present(p)}catch{}
      return {id:p.id,delivered,until:p.until};
    }
    if(action==='cancel'&&valid(b.id)){
      const p=this.pending.get(b.id);requireRule(p&&p.status==='pending'&&p.owner===this.owner(),'申请已结束');
      this.discard(p);return {ok:true};
    }
    throw Error('面板不能直接批准微信操作。');
  }
  close(){this.closed=true;this.revoke()}
}
