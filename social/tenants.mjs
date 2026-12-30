// Separate deployment. This image has no owner credential, private database,
// admin API, SSH key, Rust gateway, Docker or owner worker mount.
import fs from 'node:fs';
import path from 'node:path';
import {Companion,openStore} from '../fish/pond.mjs';
import {Desk,calculate} from '../fish/desk.mjs';
import {template,library,currentCard} from '../fish/characters.mjs';
import {saveOptions} from '../fish/tools.mjs';
import {privateText} from '../fish/journal.mjs';
import {front} from '../dsh/agent.mjs';
import {wantsFace,matchFace,splitFace} from '../fish/faces.mjs';
import {dispatchText} from '../fish/jobs.mjs';
import {TenantWork} from './tenant-work.mjs';
import {hex,requireRule,line,hash} from './store.mjs';
const noteOpcodes=new Set(['note','task']);
const sensitive=/服务器|宝塔|主机|管理员权限|读取日志|修改微信|微信审批|执行微信|批准微信|发布结果|批准任务|其他用户|主人私聊|私钥|进程列表|ssh\b|docker|\/(?:root|etc|proc|home|opt)\//i;
const managed=/^(记住|请记住|请帮我记住|帮我记一下|忘掉|忘记|记一下|查看记忆|看看记忆|你记得什么|\/memory|确认记录|丢弃记录|待确认|人物|查人物|联系人|清空记忆|记忆状态|养鱼状态|置顶记忆|归档记忆|恢复记忆|删除记忆)/;
const internal=/^(?:暂停主动|关闭主动|恢复主动|开启主动|养鱼帮助|小鲸帮助|\/fish|\/help|工具列表|能做什么|\/tools|养鱼状态|记忆状态|\/memory)$/i;
export class TenantService{
  constructor({root,model,permit,clock=Date.now,runner}){
    this.root=path.resolve(root);this.model=model;this.permit=permit;this.now=clock;
    this.open=new Map();this.retired=new Set();this.work=new TenantWork(this,{runner});
    this.publicHistory=new Map();
    fs.mkdirSync(this.root,{recursive:true,mode:0o700});
    requireRule(!fs.lstatSync(this.root).isSymbolicLink());
  }
  dir(id){requireRule(hex(id,32));const d=path.resolve(this.root,id);requireRule(path.dirname(d)===this.root);return d}
  get(scope){
    const {space}=scope;
    requireRule(hex(space,32)&&!this.retired.has(space)&&scope.expires>this.now());
    let record=this.open.get(space);
    if(!record){
      const root=this.dir(space);fs.mkdirSync(root,{recursive:true,mode:0o700});
      requireRule(!fs.lstatSync(root).isSymbolicLink());
      const st=openStore(path.join(root,'tenant.sqlite'));
      const desk=new Desk(st,root);
      record={space,st,desk,epoch:scope.epoch,scope,busy:false,last:this.now(),closed:false};
      record.ai=new Companion(st,async request=>{
        const auth=record.current;
        requireRule(auth?.grants.includes('chat'),'你的助手尚未开启模型对话。');
        requireRule(await this.allowed(record,auth,'model'),'模型额度已用完或授权已变化。');
        try{return await this.model(request)}
        catch(e){throw Error(e.message==='sign-in'?'独立服务模型还没有登录。记忆、待办等已授权指令仍可使用。':'模型连接暂不可用，请稍后再试。')}
      },desk);
      this.open.set(space,record);this.work.recover(record);
    }
    if(record.epoch!==scope.epoch){
      this.invalidate(space);record.epoch=scope.epoch;
    }
    record.last=this.now();record.scope=scope;
    const can=name=>scope.grants.includes(name);
    const policy={server:false,files:can('notes'),common:can('common'),research:can('research'),weather:can('weather'),
      people:can('memory'),recall:can('memory'),notes:can('notes'),tasks:can('notes'),stickers:can('stickers')?'manual':'off'};
    saveOptions(record.st,space,policy);
    const cfg=record.st.config(space),automatic=can('memory')&&record.st.get('auto',false)===true;
    if(cfg.proactive||cfg.automatic!==automatic)record.st.save(space,{...cfg,proactive:false,automatic});
    return record;
  }
  live(rec,scope){return !rec.closed&&rec.epoch===scope.epoch&&!this.retired.has(scope.space)&&scope.expires>this.now()}
  async allowed(rec,scope,bucket){
    return this.live(rec,scope)&&await this.permit({space:scope.space,epoch:scope.epoch,bucket})&&this.live(rec,scope);
  }
  invalidate(space){
    const rec=this.open.get(space);
    this.publicHistory.delete(space);
    if(rec){rec.epoch='';rec.ai.forgetContext(space);this.work.revoke(rec)}
  }
  erase(space){
    const dir=this.dir(space);this.invalidate(space);this.retired.add(space);
    const rec=this.open.get(space);
    if(rec){rec.closed=true;rec.st.close();this.open.delete(space)}
    if(fs.existsSync(dir)){
      const stat=fs.lstatSync(dir);
      requireRule(stat.isDirectory()&&!stat.isSymbolicLink());
      fs.rmSync(dir,{recursive:true});
    }
    return {deleted:true};
  }
  async publicTurn(scope,{text,voice}){
    if(privateText(text)||sensitive.test(text))return {text:'我是公开 AI 分身，不能处理私人资料或管理请求。'};
    if(!scope.grants.includes('chat'))return {text:'公开分身的模型对话尚未开启。'};
    requireRule(await this.permit({space:scope.space,epoch:scope.epoch,bucket:'model'}),'当前对话额度不足。');
    const prev=this.publicHistory.get(scope.space);
    const history=prev?.epoch===scope.epoch&&prev.until>this.now()?prev.history:[];
    const profile=template(library.some(p=>p.id===voice?.preset)?voice.preset:'harbor',line(voice?.name||'小鲸',24));
    if(voice?.style)profile.samples=line(voice.style,650);
    let result;
    try{result=await this.model(front(profile,{channel:'friend'},{最近对话:history},text.slice(0,2600)))}
    catch{return {text:'公开分身暂时无法连接独立模型，请稍后再试。'}}
    const answer=splitFace(result.reply).text.slice(0,1150);
    if(await this.permit({space:scope.space,epoch:scope.epoch,bucket:'probe'}))
      this.publicHistory.set(scope.space,{epoch:scope.epoch,until:this.now()+1800000,history:[...history.slice(-3),[text.slice(0,240),answer.slice(0,300)]]});
    return {text:answer};
  }
  async turn(record,scope,{text,shared=[]}){
    const space=scope.space,can=k=>scope.grants.includes(k);
    const plain=text=>({text});
    if(privateText(text)||sensitive.test(text))return plain('我不会访问号主、其他用户或这台主机的私有资料。请不要在这里发送口令。');
    if(internal.test(text))return plain('这是你的个人助手。发「我的权限」查看已开通的功能。「退出我的助手」回到普通私聊。');
    if(!can('memory')&&(managed.test(text)||/(?:记住|记一下|忘记|人物卡|记忆|查人物|归档记录|确认记录)/.test(text)))return plain('你尚未启用私人记忆。');
    if(text==='圈内资料'){
      if(!can('circles'))return plain('圈内资料尚未开通。');
      return plain(shared.length?shared.map(x=>'「'+x.社交圈+'」'+x.公开条目).join('\n'):'没有可见的圈内资料。');
    }
    if(wantsFace(text))return can('stickers')?{face:matchFace(text),text:'给你。'}:plain('当前没有开通表情。');
    if(/^计算\s+/.test(text)&&can('common')){
      const a=calculate(text.replace(/^计算\s+/,''));
      return plain(a.expression+' = '+a.result);
    }
    const job=text.match(/^(任务结果|任务进度|取消任务)\s*#?([0-9A-Fa-f]{10})$/);
    if(job||text==='任务列表'){
      if(!can('jobs'))return plain('你的助手尚未开通后台任务。');
      const rows=this.work.readable(record);
      if(!job)return plain(rows.slice(0,10).map(x=>'#'+x.id+' · '+x.state).join('\n')||'还没有任务。');
      const row=rows.find(j=>j.id===job[2].toUpperCase());
      if(!row)return plain('没有这个任务。');
      if(job[1]==='取消任务'){this.work.cancel(record,row.id);return plain('这项任务已取消。')}
      return plain('#'+row.id+' · '+row.state+(row.output?'\n'+row.output.slice(0,1150)+(row.output.length>1150?'\n完整内容请在个人工作台查看。':''):''));
    }
    const prompt=dispatchText(text);
    if(prompt)return this.work.submit(record,scope,prompt);
    record.current=scope;
    const budget={weather:'weather',research:'research'};
    try{
      const result=await record.ai.turn(space,text,{channel:'tenant',now:this.now(),live:()=>this.live(record,scope),
        shared:can('circles')?shared:[],toolBudget:name=>this.allowed(record,scope,budget[name]||'tool')});
      return {text:result.text+(result.attachment?'\n文档已存入你的个人工作台。':''),face:result.face||null};
    }finally{record.current=null}
  }
  profile(rec,scope,all=false){
    const {space,grants}=scope,config=rec.st.config(space),snap=rec.st.journal.snapshot(space);
    const memory=all||grants.includes('memory'),notes=all||grants.includes('notes');
    return {name:config.name,character:currentCard(config),automatic:config.automatic,
      presets:library.map(p=>({id:p.id,title:p.title})),grants,expires:scope.expires,
      facts:memory?snap.facts:[],items:snap.list.filter(r=>r.kind==='person'?memory:notes),
      files:notes?rec.desk.list(space).map(f=>({...f,...(all?{content:rec.desk.read(space,f.id).bytes.toString('utf8')}:{})})):[],
      jobs:all||grants.includes('jobs')?this.work.readable(rec):[]};
  }
  async command(rec,scope,op,b){
    const {space,grants}=scope,{st,desk,ai}=rec;
    const need=name=>requireRule(grants.includes(name),'该插件未开通或已被停用。');
    if(op==='turn')return this.turn(rec,scope,b);
    if(op==='export'||op==='profile')return this.profile(rec,scope,op==='export');
    if(op==='role'){
      requireRule(library.some(p=>p.id===b.preset),'人设模板不存在');
      const p=template(b.preset,line(b.name,24));if(b.style)p.voice=line(b.style,450);
      st.journal.saveRole(space,p);
      st.set('auto',grants.includes('memory')&&b.automatic===true);
    }else if(op==='memory'){
      need('memory');
      if(b.action==='add')st.remember(space,line(b.text,180),'manual');
      else if(b.action==='drop'){requireRule(Number.isSafeInteger(b.id));st.remove(space,b.id)}
      else if(['active','archived'].includes(b.action))st.journal.flags(space,b.id,{state:b.action});
      else throw Error('无效的记忆操作');
    }else if(op==='record'){
      const kind=b.id?st.journal.get(space,b.id).kind:b.kind;
      requireRule(noteOpcodes.has(kind)||kind==='person');
      need(kind==='person'?'memory':'notes');
      if(b.action==='drop')st.journal.drop(space,b.id);
      else if(b.action==='accept')st.journal.change(space,{action:'accept',id:b.id});
      else if(b.action==='done'&&kind==='task')st.journal.put(space,{id:b.id,state:'done'});
      else if(b.action==='add')st.journal.put(space,{kind,title:b.title,body:b.body||'',relation:kind==='person'?b.relation||'':''});
      else throw Error('无效的资料操作');
    }else if(op==='document'){
      need('notes');
      if(b.action==='add')desk.add(space,b.title,b.body);
      else if(b.action==='drop')desk.drop(space,b.id);
      else if(b.action==='read'){const f=desk.read(space,b.id);return {name:f.filename,body:f.bytes.toString('utf8')}}
      else throw Error('无效的文档操作');
    }else if(op==='submit')return this.work.submit(rec,scope,b.prompt);
    else if(op==='cancel'){need('jobs');this.work.cancel(rec,b.id)}
    else throw Error('未知的工作台请求');
    ai.forgetContext(space);return {ok:true};
  }
  async dispatch(op,b){
    if(op==='health')return {ok:true};
    if(op==='status')return this.model({action:'status'}).catch(()=>({connected:false}));
    if(op==='invalidate'){requireRule(hex(b.space,32));this.invalidate(b.space);return {ok:true}}
    if(op==='erase')return this.erase(b.space);
    const {scope}=b;
    requireRule(scope&&hex(scope.space,32)&&hex(scope.epoch)&&Array.isArray(scope.grants)&&Number.isSafeInteger(scope.expires)&&scope.expires>this.now());
    const check=()=>this.permit({space:scope.space,epoch:scope.epoch,bucket:op==='export'?'export':'probe'});
    requireRule(await check(),'该服务已暂停或授权发生变化。');
    if(op==='public')return this.publicTurn(scope,b);
    if(scope.readOnly&&op!=='export')throw Error('你的空间已暂停，可以导出或删除资料。');
    const rec=this.get(scope);requireRule(!rec.busy,'请等待本账号上一项请求处理完毕。');
    rec.busy=true;
    try{
      const result=await this.command(rec,scope,op,b);
      requireRule(this.live(rec,scope)&&await check()&&this.live(rec,scope),'授权已变更，结果没有投递。');
      return result;
    }finally{rec.busy=false}
  }
  sweep(){
    for(const [id,rec] of this.open){
      rec.ai.expire(this.now());
      if(!rec.busy&&!this.work.active.has(id)&&!this.work.queue.has(id)&&this.now()-rec.last>3600000){
        rec.closed=true;rec.st.close();this.open.delete(id);
      }
    }
    for(const [id,p] of this.publicHistory)if(p.until<this.now())this.publicHistory.delete(id);
  }
  close(){
    this.work.shutdown();
    for(const r of this.open.values()){r.closed=true;r.st.close()}
    this.open.clear();this.publicHistory.clear();
  }
}
