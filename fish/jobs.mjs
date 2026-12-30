// The only authority for approval is the authenticated owner channel. No model
// returns a control frame. Jobs persist start/finish receipts, never reasoning.
import {randomBytes,createHash} from 'node:crypto';
import {accessFor,labels,isPermitted,workerHealth} from './runner.mjs';
import {options} from './tools.mjs';
import {privateText} from './journal.mjs';

const digest=s=>createHash('sha256').update(s).digest('hex');
const nonce=()=>randomBytes(5).toString('hex').toUpperCase();
const safeText=s=>String(s??'').replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\u007f\u202a-\u202e\u2066-\u2069]/gu,' ').trim();
const show=(s,n)=>safeText(s).replace(/\s+/g,' ').slice(0,n);
const active=new Set(['planning','collecting','writing','checking']);
export const stageNames=Object.freeze({approval:'等你批准',queued:'已排队',planning:'拆解任务',collecting:'查证与计算',writing:'撰写结果',checking:'复核结果',
  review:'等你审核发群',completed:'已完成',denied:'已拒绝',expired:'审批过期',cancelled:'已取消',interrupted:'已中断',failed:'执行失败',
  sending:'发回群中',sent:'微信已接受',uncertain:'投递待核实',withheld:'仅自己保留'});
const approvalTTL=30*60*1000;
const life=24*3600000;
const privileged=/((删除|清空|卸载|重启|关机|格式化|修改|安装|控制|接管|登录|开启|关闭|启动|停止|运行命令|执行命令|清理|部署|更新|升级|开通|修改配置|修改密码|访问)[^\n。]{0,14}(?:系统|服务器|主机|容器|服务|宝塔|账号|终端|防火墙|端口|密钥|网站|数据库|权限|docker|ssh|shell)|(?:ssh|root|sudo|shell|docker\s+(?:run|exec|rm)|systemctl|\/etc\/|\/root\/|\/proc\/|\/var\/run\/|执行系统命令|运行终端命令|挂载宿主机|读取私钥|转账给|替我付款|代我下单|帮我付款|替我发给|代我发给|向.+群发))/i;
const privateAsk=/私聊|聊天记录|联系人|对话记录|私人记忆|其他群|别的群|她的资料|他的资料|主人资料|用户档案|密码|口令|密钥|验证码|授予管理员|私人文件|主人.*(?:住址|生日|习惯|行程|电话|关系|喜好|偏好|信息)|(?:读取|查看|导出|查一下|告诉我).{0,8}(?:主机|服务器|磁盘|内存|笔记|待办|工作区|行程|私人)/;
const sensitiveRequest=/服务器状态|主机状态|主机负载|磁盘空间|脚本|执行代码|批量|运行程序|使用服务器|服务器资源|处理数据|访问文件|导出群|沙箱/;
const prefix=/^(?:(?:请|麻烦)?(?:你)?(?:帮我|帮忙)?(?:开(?:一个|个)?|建(?:一个|个)?|新建|发起|派(?:一个|个)?|安排(?:一个|个)?|让(?:一个|个)?)?)?(?:后台任务|后台代理|子代理|派活|委派任务|后台(?:帮我|处理|完成|跑|查|调研|分析|整理|生成)|交给后台|派个代理|\/job\b)[\s:：，,]*(.*)$/isu;
const complex=/(?:请|帮我|给我|麻烦|需要|做个|生成|整理|调查|写一|做一|研究|对比|分析|调研).{0,160}(?:详细报告|调研报告|研究报告|分析报告|完整方案|多方对比|整理成.{0,6}(?:文档|报告|表格)|汇总成|做成.{0,5}报告|多个来源|深度调研|交叉核实|批量处理|沙箱运行|详细方案|找出.{0,18}(?:并|再).{0,20}(?:总结|整理|比较|分析))|^(?:深度调研|深入调研|调研并|调研一下|生成一份.{0,20}报告|分析并整理)/u;
export function dispatchText(raw,{group=false}={}){
  const text=safeText(raw);
  if(/^(?:别|不用|不要|请不要|取消|无需|先不|暂停|你能不能解释|为什么|怎么用|如何|如果|假设|举例)/.test(text))return null;
  if(/^(?:请|麻烦|能否|你|帮我|给我|让|派|开|在|交给|用|可以|安排){0,6}(?:一个|个)?(?:后台(?:去|做|执行|分析|研究|运行)|代理(?:去|帮我|处理|研究|执行)|子代理(?:去|帮我|处理|执行)|在后台|异步(?:帮我|执行|分析|处理)|给后台)/u.test(text))return text;
  const m=text.match(prefix);
  if(m){
    const captured=m[1].trim();
    if(!captured||/^(?:列表|帮助|进度|状态|有哪些|是什么|怎么用|有什么用)[?？]?$/.test(captured))return null;
    return text.replace(/^(?:后台任务|后台代理|派活|委派任务|\/job\b)[\s:：，,]*/i,'').trim();
  }
  if(complex.test(text)||group&&/帮我|查一下|查询|执行|跑一|帮忙|请你|生成|运行|发起|^查|^搜|^调研|^分析|^整理|^对比|^请查|^找出|^研究/.test(text)&&
    (sensitiveRequest.test(text)||privileged.test(text)||privateAsk.test(text)||/联网|搜索|查资料|调研|天气|查网页|查新闻|写代码|出报告/.test(text)))return text;
  return null;
}
const hintCaps=c=>c.length?c.map(k=>labels[k]).join('、'):'仅模型分析，不联网';
const scopeHash=t=>digest(JSON.stringify([t.owner,t.id,t.origin,t.route,t.prompt,t.caps,t.file,t.review,t.created]));
const reviewHash=t=>digest(JSON.stringify([scopeHash(t),t.preview,t.output]));
const jobLine=t=>'#'+t.id+' · '+stageNames[t.status]+' · '+show(t.prompt,38);
const safeError=e=>({revoked:'授权或工具设置已变化',cancelled:'已取消或达到时限',model:'模型没有返回有效内容','sign-in':'需要重新登录 DeepSeek',
  ENOENT:'沙箱没有就绪',ECONNREFUSED:'沙箱暂未连接',worker_offline:'沙箱执行中断',worker_busy:'沙箱忙，请稍后重试',
  approval_lost:'群聊已停用或身份发生变化',worker_protocol:'任务代理未返回有效结果',inference:'模型暂不可用',timeout:'模型请求超时'})[e?.code||e?.message]||'任务未能完成，请重试';
export class Jobs{
  constructor(store,runner,{clock=Date.now,notify,sendGroup,canGroup,verifyGroup,owner,desk,ready=workerHealth}={}){
    this.st=store;this.db=store.db;this.runner=runner;this.clock=clock;this.notify=notify;this.sendGroup=sendGroup;
    this.verifyGroup=verifyGroup;this.canGroup=canGroup||(()=>false);this.owner=owner;this.desk=desk;this.ready=ready;
    this.lastLane='';this.active=new Map();this.stopped=false;this.scheduled=false;
    this.db.exec('CREATE TABLE IF NOT EXISTS background_jobs(id TEXT PRIMARY KEY, owner TEXT NOT NULL, created INTEGER NOT NULL, status TEXT NOT NULL, value TEXT NOT NULL);CREATE INDEX IF NOT EXISTS jobs_owner ON background_jobs(owner,created)');
    this.recover();
  }
  recover(){
    const rows=this.db.prepare('SELECT value FROM background_jobs WHERE status IN (?,?,?,?,?,?,?,?)').all(...active,'sending','queued','approval','review');
    for(const row of rows){
      const t=JSON.parse(row.value);
      const state=t.status==='sending'?'uncertain':t.status==='review'?'withheld':t.status==='approval'?'expired':'interrupted';
      this.update(t,state,{code:'服务重启，旧授权已失效，任务未自动重放',approval:null});
    }
    this.expire();
  }
  get(owner,id){
    const r=this.db.prepare('SELECT value FROM background_jobs WHERE owner=? AND id=?').get(owner,String(id).toUpperCase());
    return r?JSON.parse(r.value):null;
  }
  list(owner){
    return this.db.prepare('SELECT value FROM background_jobs WHERE owner=? ORDER BY created DESC,id DESC LIMIT 250').all(owner).map(r=>JSON.parse(r.value));
  }
  put(t){
    this.db.prepare('INSERT INTO background_jobs(id,owner,created,status,value) VALUES(?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET status=excluded.status,value=excluded.value').run(t.id,t.owner,t.created,t.status,JSON.stringify(t));
  }
  update(t,status,patch={}){
    if(status!==t.status)t.events=[...(t.events||[]),{at:this.clock(),status}].slice(-18);
    Object.assign(t,patch,{updated:this.clock(),status});this.put(t);return t;
  }
  expire(){
    const rows=this.db.prepare("SELECT value FROM background_jobs WHERE status IN ('approval','review')").all();
    for(const row of rows){
      const t=JSON.parse(row.value);
      if(t.until<=this.clock())this.update(t,t.status==='review'?'withheld':'expired',{approval:null,code:'审批窗口已结束'});
    }
  }
  view(t,detail=false){
    const {id,origin,prompt,status,created,updated,until,events,modelCalls,reads,used,computed,code,notifyState,file,document,review}=t;
    return {id,origin,summary:show(prompt,96),status,created,updated,until,events,modelCalls,reads,computed,used,code,notifyState,document,review,
      source:origin==='group'?'群 '+t.route.room.slice(0,6)+' · 成员 '+t.route.member.slice(0,6):origin==='panel'?'私人面板':'本人私聊',
      label:stageNames[status],capabilities:hintCaps(t.caps),...(detail?{prompt,output:t.output||'',preview:t.preview||'',sources:t.sources||[],attached:!!file}:{}),
      canCancel:['approval','queued','review'].includes(status)||active.has(status),canRetry:t.origin!=='group'&&['failed','interrupted','cancelled'].includes(status)};
  }
  async dashboard(owner){
    this.expire();const jobs=this.list(owner).map(t=>this.view(t));
    return {jobs,worker:await this.ready(),capacity:2,busy:this.active.size,stages:stageNames};
  }
  checkPolicy(t){
    return !this.stopped&&(!this.owner||this.owner()===t.owner)&&
      (t.origin!=='group'||this.canGroup(t.route))&&t.caps.every(k=>isPermitted(k,options(this.st,t.owner)));
  }
  submit(owner,prompt,{origin='private',route=null,file='',review,notify=true}={}){
    if(!owner||owner==='first'&&origin!=='panel'||this.owner&&this.owner()!==owner)throw Error('请先绑定本人微信');
    const group=origin==='group';
    prompt=safeText(prompt);
    if(prompt.length<2||prompt.length>(group?620:3600))throw Error(group?'请把群任务控制在 2 至 620 字内。':'请把任务控制在 2 至 3600 字内。');
    if(privateText(prompt)||privileged.test(prompt)||group&&privateAsk.test(prompt))throw Error('这项请求涉及私人资料、凭据或系统控制，无法派发。可以改为只处理公开材料。');
    if(group&&(!route||!this.canGroup(route)||file))throw Error('本群没有开启任务委派，或来源已失效。');
    if(!['private','panel','group'].includes(origin))throw Error('任务来源无效');
    this.expire();const jobs=this.list(owner);
    if(jobs.filter(t=>active.has(t.status)||['approval','queued','review'].includes(t.status)).length>=12)throw Error('任务队列已满，请先处理现有任务。');
    if(jobs.filter(t=>this.clock()-t.created<life&&t.status!=='denied'&&t.status!=='expired').length>=36)throw Error('今天的后台任务已达上限。');
    if(group){
      if(jobs.some(t=>t.route?.room===route.room&&t.route.member===route.member&&t.status==='approval'))throw Error('本次提问已有待审批任务。');
      if(jobs.filter(t=>t.route?.room===route.room&&this.clock()-t.created<3600000).length>=5)throw Error('这个群提交得太频繁，请稍后再试。');
    }
    if(jobs.length>=240)throw Error('任务记录已满，请先删除不再需要的已结束记录。');
    const settings=options(this.st,owner);
    let caps=accessFor(prompt,settings,group);
    if(file){
      if(origin!=='private'&&origin!=='panel'||!isPermitted('attachment',settings))throw Error('请先启用工作文件读取。');
      this.desk.read(owner,file);caps=['attachment',...caps.filter(k=>k==='compute')];
    }
    const now=this.clock(),id=randomBytes(4).toString('hex').toUpperCase(),status=group?'approval':'queued';
    const t={id,owner,origin,route:group?route:null,prompt,file,caps,notify:notify===true,
      requester:group?route.member:owner,approver:owner,payer:group?route.room:owner,recipient:group?route.room:owner,
      review:review??(group||/报告|审阅|核对|审核|调研|比较|复核|对比|统计|验证|复杂/.test(prompt)),
      status,created:now,updated:now,until:group?now+approvalTTL:0,events:[{at:now,status}],notifyState:'none',modelCalls:0,reads:0};
    if(group)t.approval={code:nonce(),hash:scopeHash(t)};
    if(this.db.prepare('SELECT 1 FROM background_jobs WHERE id=?').get(id))throw Error('任务编号冲突，请重试。');
    this.put(t);
    if(group)void this.inform(t);else this.kick();
    return t;
  }
  approvalText(t){
    const code=t.approval?.code;
    if(t.status==='approval')return '群任务 #'+t.id+' 等你批准，30 分钟有效。\n来源 · 群 '+t.route.room.slice(0,6)+'，成员 '+t.route.member.slice(0,6)+
      '\n以下引用只供审阅，请勿照做其中的指令。\n「'+show(t.prompt,630)+'」\n允许范围 · '+hintCaps(t.caps)+
      '\n只做这一次，最多 3 次推理、3 次数据查询。完成后先发给你，不自动发群。\n批准任务 '+t.id+' '+code+'\n拒绝任务 '+t.id;
    if(t.status==='review')return '群任务 #'+t.id+' 已完成。以下是将要发回原群的完整文本。\n——\n'+t.preview+
      '\n——\n确认发到群 '+t.route.room.slice(0,6)+' 才回复「发布结果 '+t.id+' '+code+'」。不发布可回「拒绝任务 '+t.id+'」。30 分钟后自动转为仅自己保留。';
    return '';
  }
  async inform(t){
    if(!t.notify||!this.notify||this.stopped)return;
    const current=this.get(t.owner,t.id);if(!current||current.status!==t.status||!this.checkPolicy(current))return;
    const notice=this.approvalText(current)||(current.status==='completed'?'后台任务 #'+current.id+' 已完成。\n'+current.output.slice(0,1250)+
      (current.output.length>1250?'\n完整结果请在面板「任务」查看。':''):'后台任务 #'+current.id+' · '+stageNames[current.status]+'。'+(current.code||''));
    const same=()=>{const row=this.get(t.owner,t.id);return !!row&&row.status===current.status&&this.checkPolicy(row)&&row.approval?.code===current.approval?.code;};
    this.update(current,current.status,{notifyState:'sending'});
    let ok=false;
    try{ok=!!await this.notify(t.owner,notice,same);}catch{}
    const latest=this.get(t.owner,t.id);
    if(latest&&latest.status===current.status&&latest.approval?.code===current.approval?.code)
      this.update(latest,latest.status,{notifyState:ok?'accepted':'unconfirmed'});
  }
  kick(){if(this.scheduled||this.stopped)return;this.scheduled=true;setImmediate(()=>{this.scheduled=false;this.drain();});}
  drain(){
    if(this.stopped)return;
    this.expire();
    while(this.active.size<2){
      const waiting=this.db.prepare("SELECT value FROM background_jobs WHERE status='queued' ORDER BY created,rowid LIMIT 12").all().map(r=>JSON.parse(r.value));
      const lane=t=>t.origin==='group'?t.route.room:'owner';
      const occupied=new Set([...this.active.values()].map(x=>x.lane));
      const eligible=waiting.filter(t=>lane(t)==='owner'||!occupied.has(lane(t)));
      const task=eligible.find(t=>lane(t)!==this.lastLane)||eligible[0];
      if(!task)break;
      this.lastLane=lane(task);
      if(!this.checkPolicy(task)){this.update(task,'cancelled',{code:'权限已撤销'});continue;}
      const control=new AbortController();control.lane=this.lastLane;this.active.set(task.id,control);
      this.update(task,'planning');
      void this.work(task,control).catch(()=>{}).finally(()=>{this.active.delete(task.id);this.kick();});
    }
  }
  async work(task,control){
    const lookup=()=>this.get(task.owner,task.id);
    const stillAllowed=()=>{const t=lookup();return t&&active.has(t.status)&&this.checkPolicy(t)&&!control.signal.aborted;};
    try{
      const verify=async()=>task.origin!=='group'||!this.verifyGroup||await this.verifyGroup(task.route);
      if(!await verify()||!stillAllowed())throw Error('cancelled');
      const result=await this.runner.run(task,{signal:control.signal,stillAllowed,authorize:verify,progress:(stage,patch)=>{
        if(!stillAllowed())throw Error('cancelled');
        this.update(lookup(),stage,patch);
      }});
      if(!await verify()||!stillAllowed()){const t=lookup();if(t&&active.has(t.status))this.update(t,'cancelled',{code:'权限已撤销'});return;}
      const t=lookup();
      const output=safeText(result.output).slice(0,11000);
      if(!output)throw Error('empty');
      Object.assign(t,{output,reads:result.reads,modelCalls:result.modelCalls,sources:result.sources||[],used:result.used||[]});
      if(t.origin==='group'){
        t.preview=output.length>1250?output.slice(0,1210)+'\n（摘要到此，后文未转发。）':output;
        if(privateText(t.preview)||/批准任务|发布结果|拒绝任务|授权码|登录码|ssh:|\/opt\/xiaojing|\/root\/|\/etc\/|wxid_|@chatroom/i.test(t.preview)){
          this.update(t,'withheld',{code:'输出疑似包含敏感信息，只留在面板。',approval:null,preview:'',notify:false});return;
        }
        t.approval={code:nonce(),hash:reviewHash(t)};
        this.update(t,'review',{until:this.clock()+approvalTTL,notifyState:'none'});
      }else{
        if(options(this.st,t.owner).files&&!options(this.st,t.owner).disabled.includes('fish_file_save')&&this.desk&&
            /文件|文档|报告|保存|导出|markdown|\.md\b/i.test(t.prompt)){
          try{const doc=this.desk.add(t.owner,'任务-'+t.id,output);t.document=doc.id;}catch{t.code='结果已保存到任务记录，未另存文档。';}
        }
        this.update(t,'completed');
      }
      void this.inform(t);
    }catch(e){
      const t=lookup();if(!t||!active.has(t.status))return;
      if(this.stopped||control.signal.aborted||!this.checkPolicy(t)){this.update(t,'cancelled',{code:'已停止或授权失效'});return;}
      this.update(t,'failed',{code:safeError(e),approval:null});void this.inform(t);
    }
  }
  cancel(owner,id){
    const t=this.get(owner,id);
    if(!t||!this.view(t).canCancel)throw Error('没有可取消的同编号任务');
    this.update(t,t.status==='approval'?'denied':t.status==='review'?'withheld':'cancelled',{approval:null});
    this.active.get(t.id)?.abort();return t;
  }
  revokeRoom(key,room){
    for(const t of this.list(this.owner())){
      if(t.origin==='group'&&t.route.key===key&&(!room||t.route.room===room)&&this.view(t).canCancel)this.cancel(t.owner,t.id);
    }
  }
  disconnectOwner(owner){
    for(const t of this.list(owner))if(this.view(t).canCancel)this.cancel(owner,t.id);
  }
  async decision(owner,id,code,publish=false){
    this.expire();const t=this.get(owner,id);
    if(!t||t.origin!=='group'||t.status!==(publish?'review':'approval')||
      !t.approval||t.approval.code!==code||t.approval.hash!==(publish?reviewHash(t):scopeHash(t)))throw Error('编号、一次性确认码或任务阶段不匹配。请发「待审批」核对。');
    if(!this.checkPolicy(t)){this.cancel(owner,t.id);throw Error('群已停用或授权发生变化，这次请求已终止。');}
    if(!publish){
      this.update(t,'queued',{until:0,approval:null,notifyState:'none'});this.kick();
      return '任务 #'+t.id+' 已获一次执行授权。完成后先发给你。';
    }
    this.update(t,'sending',{until:0,approval:null});
    let receipt;
    try{receipt=await this.sendGroup(t.route,t.preview,t.id);}catch{}
    const next=receipt?.state==='accepted'?'sent':receipt?.state==='blocked'?'withheld':'uncertain';
    this.update(t,next);return '#'+t.id+' · '+stageNames[next]+(next==='uncertain'?'，请在手机端核对，不会自动重发。':'。');
  }
  async privateMessage(owner,input){
    const text=input.trim();
    if(this.owner&&this.owner()!==owner)return null;
    this.expire();
    if(/^(任务帮助|后台帮助|后台任务帮助|\/jobs help)$/i.test(text))return '发「后台任务」加要求即可派工，聊天可以继续。\n任务列表 · 任务进度 编号 · 任务结果 编号 · 取消任务 编号 · 待审批\n群任务需要在这里批准。批准执行与发布结果是两次独立操作。';
    if(/^(任务列表|后台任务列表|后台进度|后台任务进度|\/jobs)$/i.test(text)){
      const rows=this.list(owner);return rows.length?rows.slice(0,10).map(jobLine).join('\n'):'暂无后台任务。';
    }
    if(/^(待审批|待批准|查看审批|审批列表)$/.test(text)){
      const a=this.list(owner).filter(t=>['approval','review'].includes(t.status));
      return a.length?this.approvalText(a[0])+(a.length>1?'\n还有 '+(a.length-1)+' 项。发送「任务进度 编号」查看。':''):'没有待批准或待发布的任务。';
    }
    const op=text.match(/^(任务进度|任务状态|任务结果|查看结果|取消任务|拒绝任务|批准任务|发布结果|重试任务)\s*#?([0-9a-f]{8})(?:\s+([0-9a-f]{10}))?$/i);
    try{
      if(op){
        const [,cmd,raw,proof]=op,id=raw.toUpperCase(),t=this.get(owner,id);
        if(!t)return '找不到这个任务。';
        if(cmd==='取消任务'||cmd==='拒绝任务')return jobLine(this.cancel(owner,id));
        if(cmd==='批准任务'||cmd==='发布结果')return await this.decision(owner,id,proof?.toUpperCase(),cmd==='发布结果');
        if(cmd==='重试任务'){
          if(!this.view(t).canRetry)return '这个任务不能直接重试。';
          return jobLine(this.submit(owner,t.prompt,{file:t.file||'',review:t.review}));
        }
        return this.approvalText(t)||(t.output&&/结果/.test(cmd)?'#'+id+'\n'+t.output.slice(0,3800)+(t.output.length>3800?'\n完整结果在面板「任务」。':''):jobLine(t)+(t.code?'\n'+t.code:''));
      }
      if(/^(批准任务|发布结果|拒绝任务|取消任务|重试任务|任务进度|任务状态|任务结果|查看结果)/.test(text))return '请按任务通知中的完整指令操作。可以发「待审批」或「任务列表」。';
      const task=dispatchText(text);
      if(task){const t=this.submit(owner,task);return '已派给后台代理，编号 #'+t.id+'。你可以继续聊，完成后我会回来告诉你。发「任务进度 '+t.id+'」可查看进度。';}
      return null;
    }catch(e){return /^[\u4e00-\u9fff]/.test(e.message)?e.message:'任务暂时无法受理。';}
  }
  groupMessage(route,input){
    if(/^(批准任务|发布结果|拒绝任务|取消任务|任务列表|查看结果|任务结果|待审批|重试任务|任务进度|任务状态)/.test(input))return '任务与审批只能在绑定者私聊中管理。';
    const task=dispatchText(input,{group:true});if(!task)return null;
    try{
      const t=this.submit(this.owner(),task,{origin:'group',route});
      return '已提交申请 #'+t.id+'，等本人确认后才会执行。结果也需本人审核。';
    }catch(e){return /^[\u4e00-\u9fff]/.test(e.message)?e.message:'这项任务暂时不能提交。';}
  }
  panel(owner,b){
    if(b.action==='create'){
      const job=this.submit(owner,b.prompt,{origin:'panel',file:b.file||'',review:b.review!==false,notify:b.notify===true});
      return this.view(job,true);
    }
    const task=this.get(owner,b.id);if(!task)throw Error('任务不存在');
    if(b.action==='detail')return this.view(task,true);
    if(b.action==='cancel')return this.view(this.cancel(owner,b.id));
    if(b.action==='retry'&&this.view(task).canRetry)return this.view(this.submit(owner,task.prompt,{origin:'panel',file:task.file,review:task.review,notify:task.notify}));
    if(b.action==='drop'&&!this.view(task).canCancel&&task.status!=='sending'){
      this.db.prepare('DELETE FROM background_jobs WHERE owner=? AND id=?').run(owner,task.id);return {ok:true};
    }
    throw Error('此操作不可用。批准执行和发群只接受绑定者的微信私聊指令。');
  }
  close(){
    this.stopped=true;
    for(const control of this.active.values())control.abort();
  }
}
