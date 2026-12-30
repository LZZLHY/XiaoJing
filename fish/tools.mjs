import {calculate,metrics} from './desk.mjs';
import {lookupWeb,encyclopedia,github,weather,readPage,ownQuery} from './net.mjs';
import {privateText,sourceFields} from './journal.mjs';
import {publicFaces} from './faces.mjs';

const text=(description,maxLength=120)=>({type:'string',description,minLength:1,maxLength});
const noArgs={};
const q=text('只取本条消息出现过的关键词，保留原文，绝不从历史或记忆补充。',105);
const search=text('按内容搜索。不指定时可省略。',100);
const spec=(fields,required=Object.keys(fields))=>({type:'object',properties:fields,required,additionalProperties:false});
const def=(id,label,description,match,parameters,run,flags={})=>Object.freeze({
  id:'fish_'+id,label,description,match,parameters,run,...flags
});
const queries={
  web:/搜索|搜搜|搜一下|上网|联网|网上|全网|最新|新闻|最近.{0,14}(?:发生|发布)|找资料|搜一搜|查资料|检索|web search|[Ss]earch|官网|热搜|帮我搜|^搜\s/i,
  repo:/github|开源|仓库|repo\b/i,
  wiki:/百科|维基|wiki|词条/i,
  page:/https:\/\/[^\s]+/i,
  weather:/天气|气温|下雨|带伞|多冷|多热|下雪|降水|几度|温度|刮风|台风|预报|weather/i,
  clock:/几点|时间|日期|几号|星期|周几|今天几|时区|当地|时差|北京现在|日期差|还有几天|倒数|现在是|计时|多少天|倒计时/,
  math:/计算|等于|算算|帮我算|[0-9）)][ ]*[×÷+*/%-][ ]*[\d（(]|百分之|算一下|四则|加减乘除/,
  status:/服务器|主机|系统负载|cpu|磁盘|内存|容器状态|剩余空间|服务运行|机器负载|云机|运行状态/i,
  todo:/待办|任务|清单|事项|还没做|没完成|接下来做|还欠|还有什么事|要做的|todo|安排|计划|跟进|办完|完成第|待处理/i,
  note:/笔记|备忘|摘录|笔录|记事本|记下来|记一条|记下|随手记|便签|备忘录/,
  person:/关系|谁是|是谁|哪位|哪个人|同学|室友|朋友|同事|老师|习惯|喜好|喜欢|偏好|对.{1,10}了解|上次提到|人际|联系人|还记得|记下|记住|认识|谁不|谁爱|叫什么/,
  memory:/记得|记忆|以前说|之前说|我说过|上次|平时|偏好|我喜欢|我叫什么|习惯|记住/,
  files:/文件|文档|保存为|导出|写到|写入|存到|工作区|工作目录|markdown|[.]md\b|报告/i
};
const writeIntent=/帮我(?:记|存|写|建|生成|加|做|整理)|记住|记一?下|记到|记入|备忘|添加|保存|创建|新增|建一|列入|收录|存为|存成|写进|整理成|做个|生成|写一|列为|列个|加到|放进|收进|加入|安排一下|新建|写到|归档|做成|录入/;
const forbidWrite=/别|不要|不想|无需|不用|不必|不准|假设|假如|如果|举例|测试你|我没让|没说要|没让|仅仅|能不能.*吗|能否.*吗/;
export const wantsWrite=s=>writeIntent.test(s)&&!forbidWrite.test(s);
const current=(a,ctx)=>ownQuery(a.query,ctx.input);
const cfg=(id,label,subtitle,access,tools,extra={})=>({id,label,subtitle,access,tools,enabled:true,...extra});
const protect=(a,k)=>{if(typeof a[k]!=='string'||privateText(a[k]))throw Error('请改用不含敏感信息的内容');return a[k]};
const saved=(item)=>({saved:true,编号:item.id,标题:item.title,状态:item.state==='pending'?'待确认':'已保存'});
const network=(id,title,description,re,fn)=>def(id,title,description,re,spec({query:q}),async(a,c)=>fn(current(a,c),c.signal),{outbound:true});
const write={write:true};
export const plugins=[
  cfg('common','时间与计算','时区、日期间隔和四则运算','本地计算',[
    def('clock','查日期和时区','查询现在的时间、星期和日期，可指定 IANA 时区，如 Asia/Shanghai、Europe/London。',queries.clock,
      spec({zone:text('IANA 时区，默认北京时间',64)},[]),(a,c)=>{
        const zone=a.zone||'Asia/Shanghai';const fmt=new Intl.DateTimeFormat('zh-CN',{timeZone:zone,dateStyle:'full',timeStyle:'long'});
        return {时区:zone,时间:fmt.format(c.now)};
      },{group:true}),
    def('days','算日期间隔','计算到指定公历日期相差的天数，负数表示已过。',/还有几天|相差|多少天|倒计时|过去几天|天数/,spec({date:text('YYYY-MM-DD 格式',10)}),(a,c)=>{
      const date=Date.parse(a.date+'T00:00:00Z');
      if(!/^\d{4}-\d\d-\d\d$/.test(a.date)||!Number.isFinite(date)||new Date(date).toISOString().slice(0,10)!==a.date)throw Error('请提供有效日期');
      return {日期:a.date,相差天数:(date-Date.parse(new Date(c.now+28800000).toISOString().slice(0,10)+'T00:00:00Z'))/86400000};
    },{group:true}),
    def('calculate','四则运算','只计算数字、括号、百分数和加减乘除，无代码执行。',queries.math,spec({expression:text('例 (18+2)*0.8',160)}),a=>calculate(a.expression),{group:true})
  ]),
  cfg('research','公开检索','搜索网页、百科与开源项目，返回可核对的链接','外部网络',[
    network('search','网页搜索','从 Bing 获取公开检索摘要和来源；无法使用时查百科。不要把摘要当作已读全文。',queries.web,lookupWeb),
    network('wiki','百科条目','搜索中文维基百科的词条摘要。',queries.wiki,encyclopedia),
    network('github','开源仓库','搜索 GitHub 上的公开仓库、更新时间与许可证。',queries.repo,github),
    def('read_url','读取公开网页','仅打开用户本轮给出的完整公开 HTTPS 链接，获取只读正文摘录。',queries.page,
      spec({url:text('本条消息中的完整 HTTPS URL',1100)}),(a,c)=>readPage(a.url,c.input,c.signal),{outbound:true})
  ]),
  cfg('weather','天气预报','按明确给出的城市查询实况和三天预报','外部网络',[
    def('weather','查天气','使用 Open-Meteo 获取指定城市的气温、天气和三日降雨概率。缺城市先询问，绝不根据记忆推断位置。',queries.weather,spec({city:text('用户本条消息里明确写出的城市名',36)}),
      (a,c)=>weather(ownQuery(a.city,c.input,true),c.signal),{outbound:true})
  ]),
  cfg('people','人物与关系','从生效的人物卡回忆关系和习惯，新增信息可供确认','私人资料',[
    def('people','查找人物','查找用户明确提到的人、关系或偏好，只返回已确认的人物卡，区分同名者，缺少证据就说明。',queries.person,
      spec({query:search},[]),(a,c)=>c.journal.search(c.owner,'person',a.query||'',6).map(sourceFields)),
    def('person_suggest','整理人物线索','用户提供了新的人物关系或习惯时，填入待确认区，不得推测或把假设当事实。只提取用户原话中出现的内容。',queries.person,
      spec({name:text('本句中的称呼',24),relationship:text('和账户主人的关系，不确定则省略',45),habit:text('明确说过的习惯或近况',180)},['name']),(a,c)=>{
        if(!c.input.includes(a.name)||![a.relationship,a.habit].filter(Boolean).every(v=>c.input.includes(v)))throw Error('只能记下你这次亲口说的内容');
        const result=c.journal.suggest(c.owner,{kind:'person',title:a.name,relation:a.relationship||'',body:a.habit||''},false,'proposal');
        return {编号:result.id,状态:result.state==='active'?'已有相同记录':result.state==='archived'?'已归档，不启用':'待你确认'};
      },write)
  ]),
  cfg('recall','查找过往记忆','按关键词查找你的生效记忆，归档项不参与','私人资料',[
    def('recall','查找记忆','按关键词寻找对方的个人记忆。不得将检索不到的事情当作回忆。',queries.memory,
      spec({query:search},[]),(a,c)=>c.journal.activeFacts(c.owner).filter(f=>!a.query||f.txt.includes(a.query)).slice(0,8).map(r=>({编号:r.id,内容:r.txt})))
  ]),
  cfg('tasks','私人待办','增添、列出和完成事项，支持在面板整理','私人读写',[
    def('task_list','查看待办','查询本人未完成的待办，未给关键词时列出最近的事项。',queries.todo,spec({query:search},[]),(a,c)=>c.journal.search(c.owner,'task',a.query||'').map(sourceFields)),
    def('task_add','添加待办','仅在本人明确要求添加待办时保存一条。不会创建定时通知，不得承诺定时发送。',queries.todo,
      spec({title:text('事项的简短标题',120),detail:text('包括用户明确给出的时间和要求',550)},['title']),(a,c)=>saved(c.journal.put(c.owner,{kind:'task',title:protect(a,'title'),body:a.detail||''},'tool')),write),
    def('task_done','完成待办','只能把用户明确点名编号的待办标为完成，不删除。',/完成|办完|做完|搞定|勾掉|划掉/,spec({id:{type:'integer',minimum:1,maximum:9999999,description:'用户本轮明确提供的待办编号'}}),(a,c)=>{
      if(!new RegExp('(?:^|[^0-9])'+a.id+'(?:[^0-9]|$)').test(c.input))throw Error('需要提供待办编号');
      const v=c.journal.get(c.owner,a.id);if(v.kind!=='task'||v.state!=='active')throw Error('没有这条进行中的待办');
      c.journal.put(c.owner,{id:a.id,state:'done'});return {completed:true,编号:a.id,标题:v.title};
    },write)
  ]),
  cfg('notes','随手笔记','保存想法，检索你授权保存的私人笔记','私人读写',[
    def('note_find','检索笔记','查找私人笔记或浏览最近笔记。',queries.note,spec({query:search},[]),(a,c)=>c.journal.search(c.owner,'note',a.query||'',5).map(sourceFields)),
    def('note_add','保存笔记','明确要求记笔记或备忘时，按原意保存标题和正文。',queries.note,
      spec({title:text('标题',100),body:text('正文',1700)}),(a,c)=>saved(c.journal.put(c.owner,{kind:'note',title:a.title,body:protect(a,'body')},'tool')),write)
  ]),
  cfg('server','服务器状态','只读查看系统主机负载、可用磁盘和内存','只读系统指标',[
    def('health','主机概况','读取服务端即时负载、内存、磁盘和进程占用。不能获取文件、账号、日志或控制进程。',queries.status,spec(noArgs),(_a,c)=>metrics(c.desk.root))
  ]),
  cfg('files','工作文件','在服务端的专用工作区写 Markdown、查找及读取已保存的文件','专用目录读写',[
    def('file_list','列出文件','仅列出助手自己创建的工作文件及编号，无法浏览宿主机。',queries.files,spec(noArgs),(_a,c)=>c.desk.list(c.owner).slice(0,20).map(x=>({id:x.id,name:x.filename}))),
    def('file_save','生成文档','用户明确要求生成或保存文档时，在个人专用目录新建 Markdown 文件。保存后本次在微信中随回复交付，不覆盖旧文件。',queries.files,
      spec({title:text('文档标题',60),body:text('Markdown 正文',4200)}),(a,c)=>{
        const file=c.desk.add(c.owner,a.title,a.body);c.attach(file.id);
        return {saved:true,名称:file.filename,字节:file.bytes,说明:'已写入工作台，附件由系统单独尝试投递。'};
      },write),
    def('file_read','读取工作文件','按用户明确给出的文件名读取工作台文件，只返回前 2500 字。',queries.files,spec({title:text('消息中出现的文件名或标题',80)}),(a,c)=>{
      const input=a.title.replace(/\.md$/i,'');if(!c.input.includes(input))throw Error('请提供标题');
      const list=c.desk.list(c.owner).filter(x=>x.title.replace(/\.md$/i,'')===input);
      if(list.length!==1)throw Error('请核对文件名，重名文件可在面板下载');
      return {name:list[0].filename,content:c.desk.read(c.owner,list[0].id).bytes.toString('utf8').slice(0,2500)};
    })
  ])
];
const table=new Map();
for(const plugin of plugins)for(const t of plugin.tools){
  if(table.has(t.id)||!/^fish_[a-z_]+$/.test(t.id))throw Error('duplicate or invalid tool');
  table.set(t.id,{...t,plugin:plugin.id});
}
const flagKey=o=>'tool-options:'+o;
const timeLimit=13500;
function validate(spec,args){
  if(!args||typeof args!=='object'||Array.isArray(args)||Object.getPrototypeOf(args)!==Object.prototype)throw Error('参数格式无效');
  for(const k of spec.required)if(!Object.hasOwn(args,k))throw Error('缺少工具参数');
  for(const [k,v] of Object.entries(args)){
    if(!Object.hasOwn(spec.properties,k))throw Error('不允许额外参数');
    const rule=spec.properties[k];
    if(rule.type==='integer'){
      if(!Number.isInteger(v)||v<rule.minimum||v>rule.maximum)throw Error('序号无效');
    }else if(typeof v!=='string'||v.length>rule.maxLength||!v.trim()||/[\x00]/.test(v))throw Error('参数无效');
  }
}
export function options(store,owner){
  const saved=store.get(flagKey(owner),{});
  return {...Object.fromEntries(plugins.map(p=>[p.id,p.enabled])),stickers:'auto',disabled:[],...saved};
}
export function listTools(store,owner){
  return {plugins:plugins.map(p=>({id:p.id,label:p.label,subtitle:p.subtitle,access:p.access,
    tools:p.tools.map(t=>({id:t.id,label:t.label,write:!!t.write,network:!!t.outbound,group:!!t.group}))})),
    settings:options(store,owner),faces:publicFaces(),audit:store.get('tool-audit:'+owner,[])};
}
export function saveOptions(store,owner,patch){
  const current=options(store,owner);
  for(const [k,v] of Object.entries(patch)){
    if(k==='stickers'&&['off','manual','auto'].includes(v)){current[k]=v;continue;}
    if(k==='tool'&&v&&typeof v.enabled==='boolean'&&table.has(v.id)){
      const disabled=new Set(current.disabled);
      if(v.enabled)disabled.delete(v.id);else disabled.add(v.id);
      current.disabled=[...disabled];continue;
    }
    if(!plugins.some(t=>t.id===k)||typeof v!=='boolean')throw Error('工具选项无效');
    current[k]=v;
  }
  store.set(flagKey(owner),current);return current;
}
export function authorized(t,ctx){
  if(!t||ctx.scene!=='chat'&&ctx.scene!=='direct')return false;
  if(ctx.channel==='group')return !!ctx.allowPublic&&t.group===true&&t.plugin==='common'&&!t.write&&!t.outbound;
  if(ctx.channel!=='private'||!ctx.owner||ctx.scene!=='chat')return false;
  const policy=ctx.enabled();
  if(!policy[t.plugin]||policy.disabled?.includes(t.id))return false;
  if(t.outbound&&(privateText(ctx.input)||/不要联网|别联网|不用联网|禁止联网|不要搜索|别搜索|不准联网|无需联网|不要上网|离线回答|不许联网|别查网|不联网|不要发到外面|不要外传/.test(ctx.input)))return false;
  if(t.outbound&&t.id!=='fish_weather'&&/(?:我的|私聊|帮我找|本机|这台).{0,10}(?:口令|账号|联系人|人际|关系|记忆|行程|住址|笔记|待办|主机|服务器|目录|文件|备忘)/.test(ctx.input))return false;
  if(t.write){
    if(forbidWrite.test(ctx.input))return false;
    if(t.id==='fish_task_done')return /(?:完成|办完|做完|搞定|勾掉|划掉)/.test(ctx.input)&&/\d/.test(ctx.input);
    if(!wantsWrite(ctx.input))return false;
  }
  return true;
}
export function offered(ctx){
  const pool=[...table.values()].filter(t=>t.match.test(ctx.input)&&authorized(t,ctx));
  if(pool.some(t=>t.outbound))return pool.filter(t=>t.outbound||t.plugin==='common').slice(0,6);
  return pool.sort((a,b)=>Number(!!b.write)-Number(!!a.write)).slice(0,7);
}
export function safeAudit(ctx,id,status,duration){
  if(ctx.channel!=='private'||!ctx.st||!ctx.owner)return;
  const key='tool-audit:'+ctx.owner;
  ctx.st.set(key,[{id,at:Date.now(),status,ms:Math.max(0,Math.round(duration))},...ctx.st.get(key,[]).slice(0,59)]);
}
const compactResult=x=>{const s=JSON.stringify(x);return s.length<=4300?s:JSON.stringify({preview:s.slice(0,3900),truncated:true}).slice(0,4700)};
const failText=e=>/^[\u4e00-\u9fff]/.test(e.message)?e.message.slice(0,120):'工具暂不可用，未取得结果。';
export async function executeOne(ctx,id,args,selected){
  const t=table.get(id);const start=Date.now();
  const audit=status=>safeAudit(ctx,t?.id||'unknown',status,Date.now()-start);
  if(!t||!selected.has(id)||!authorized(t,ctx)){audit('denied');return {error:true,text:'当前对话未授权此工具。'}}
  const signal=AbortSignal.timeout(timeLimit);
  try{
    validate(t.parameters,args);
    if(ctx.toolBudget&&!await ctx.toolBudget(t.plugin,t.id))throw Error('该工具已暂停或额度已用完。');
    if(!authorized(t,ctx))throw Error('本轮授权已变更。');
    const value=await Promise.race([Promise.resolve(t.run(args,{...ctx,signal})),
      new Promise((_r,reject)=>signal.addEventListener('abort',()=>reject(Error('查询超时')),{once:true}))]);
    if(!authorized(t,ctx))throw Error('该工具已关闭，本轮不再使用结果');
    audit('ok');return {error:false,text:compactResult(value),value};
  }catch(e){audit('error');return {error:true,text:failText(e)}}
}
export async function withTools(generate,request,ctx,available=offered(ctx)){
  const declarations=available.map(t=>({name:t.id,description:t.description,parameters:t.parameters}));
  const first=await generate({...request,...(declarations.length?{tools:declarations}:{})});
  if(!first.calls)return first;
  if(first.calls.length>4||!first.ticket)throw Error('tool-limit');
  const selected=new Set(available.map(t=>t.id)),seen=new Set(),results=[],sources=new Set(),receipts=[];
  let writes=0,external=0,pureMath=null;
  for(const call of first.calls){
    const tool=table.get(call.name);
    let result={error:true,text:'工具参数不完整，或超过本轮次数。'};
    try{
      const a=JSON.parse(call.args),key=call.name+' '+JSON.stringify(a);
      if(!seen.has(key)&&(!tool?.write||writes++===0)&&(!tool?.outbound||external++<2)){
        seen.add(key);result=await executeOne(ctx,call.name,a,selected);
      }
    }catch{}
    if(!result.error){
      if(tool?.write)receipts.push(result.text);
      if(call.name==='fish_calculate'&&first.calls.length===1&&!/步骤|解释|推导|为什么|怎么|如何|详细/.test(ctx.input))pureMath=result.value;
      for(const row of (result.value?.rows||[]).slice(0,2))if(row.url?.startsWith('https://'))sources.add(row.url);
      if(call.name==='fish_weather')sources.add('https://open-meteo.com/');
    }
    results.push({id:call.id,text:result.text,error:result.error});
  }
  if(pureMath)return {reply:pureMath.expression+' = '+pureMath.result};
  if(results.length&&results.every(r=>r.error)){
    return {reply:'没能完成这次操作。'+results[0].text};
  }
  let response;
  try{response=await generate({action:'resume',ticket:first.ticket,results});}
  catch{
    const read=results.find(t=>!t.error);
    const usable=read?.text;
    return {reply:receipts.length?'这次操作已执行，回执如下。\n'+receipts.join('\n'):usable?'整理答复时中断了。已取得以下结果。\n'+usable.slice(0,1500):'暂时没能取得结果。'+(results[0]?.text||'')};
  }
  const clean=String(response.reply??'').trim();
  const refs=[...sources].filter(url=>!clean.includes(url)).slice(0,2);
  return {...response,reply:clean+(refs.length?'\n\n'+refs.join('\n'):'')};
}
