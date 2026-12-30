import { DatabaseSync } from 'node:sqlite';
import { createHash } from 'node:crypto';
import {Journal,explicitPerson,namedHabit,privateText,conflictsWith} from './journal.mjs';
import {front} from '../dsh/agent.mjs';
import {card,currentCard} from './characters.mjs';
import {options,offered,withTools,listTools} from './tools.mjs';
import {Desk} from './desk.mjs';
import {allowAutomatic,matchFace,splitFace,wantsFace,publicFaces,severe} from './faces.mjs';

export const defaults = Object.freeze({
  name:'小鲸', persona:'你是一只住在微信里的蓝鲸，也是用户的 AI 伙伴。亲切、机灵、偶尔俏皮。闲聊像熟悉的朋友，简短自然，别每次都追问。遇到正事认真给出有用的回答，不替用户作决定。记不清就直说，尊重用户的边界。',
  automatic:true, proactive:true, at:'19:30', quietStart:'22:00', quietEnd:'09:00', idleHours:3
});
const minutes=s=>Number(s.slice(0,2))*60+Number(s.slice(3));
export const dayTime=now=>{const s=new Date(now+8*3600000).toISOString();return {day:s.slice(0,10),time:s.slice(11,16)}};
export const ownerKey=owner=>createHash('sha256').update(owner).digest('hex');
const looksPrivate=s=>/(?:密码|口令|银行卡|身份证|验证码|动态码|[密秘]钥|token|cookie|secret|sk-[a-z0-9]|https?:\/\/|\d{7,}|[^\s]+@[a-z0-9.-]+\.[a-z]{2,})/i.test(s);
const clean=s=>String(s??'').trim().replace(/[\x00-\x1f\x7f]/g,' ').trim();
export function settings(input){
  const c={...defaults};
  for(const k of ['name','persona']){
    const value=typeof input[k]==='string'?input[k].trim():'';
    if(!value||value.length>(k==='name'?24:1600))throw Error('请检查名字和人设长度');
    c[k]=value;
  }
  for (const k of ['automatic','proactive']){
    if(typeof input[k]!=='boolean')throw Error('开关无效');
    c[k]=input[k];
  }
  for(const k of ['at','quietStart','quietEnd']){
    if(typeof input[k]!=='string'||!/^([01]\d|2[0-3]):[0-5]\d$/.test(input[k])) throw Error('时间无效');
    c[k]=input[k];
  }
  if(!Number.isInteger(input.idleHours)||input.idleHours<1||input.idleHours>20) throw Error('间隔需要在 1 到 20 小时之间');
  c.idleHours=input.idleHours;
  if(input.character)c.character=card({...input.character,name:c.name,core:c.persona});
  if(c.proactive && quiet(c, c.at)) throw Error('请把问候时间设在免打扰时段之外');
  return c;
}
export function quiet(c,time){
  const a=minutes(c.quietStart),b=minutes(c.quietEnd),m=minutes(time);
  return a===b|| (a<b ? m>=a&&m<b : m>=a||m<b);
}
export function due(c,last,previous,now){
  const {day,time}=dayTime(now), elapsed=now-last;
  return c.proactive&&!!last&&day!==previous&&!quiet(c,time)&&time>=c.at
    && minutes(time)-minutes(c.at)<60 && elapsed>=c.idleHours*3600000 && elapsed<23*3600000;
}
export function openStore(file){
  const db=new DatabaseSync(file);
  db.exec('PRAGMA journal_mode=WAL; PRAGMA busy_timeout=5000; PRAGMA secure_delete=ON; PRAGMA synchronous=FULL; CREATE TABLE IF NOT EXISTS kv(k TEXT PRIMARY KEY,v TEXT NOT NULL); CREATE TABLE IF NOT EXISTS facts(id INTEGER PRIMARY KEY AUTOINCREMENT,owner TEXT NOT NULL,txt TEXT NOT NULL,kind TEXT NOT NULL,stamp INTEGER NOT NULL, UNIQUE(owner,txt)); CREATE TABLE IF NOT EXISTS seen(id TEXT PRIMARY KEY,stamp INTEGER NOT NULL);');
  const get=(key,def=null)=>{const v=db.prepare('SELECT v FROM kv WHERE k=?').get(key);return v?JSON.parse(v.v):def;};
  const set=(k,v)=>db.prepare('INSERT OR REPLACE INTO kv VALUES(?,?)').run(k,JSON.stringify(v));
  const state={
    get,set,close:()=>db.close(),db,
    config:owner=>({...defaults,...get('appearance:'+owner,{})}),
    save:(owner,data)=>set('appearance:'+owner,settings(data)),
    list:owner=>db.prepare('SELECT id,txt,kind,stamp FROM facts WHERE owner=? ORDER BY stamp DESC,id DESC').all(owner),
    remove:(owner,id)=>{
      db.prepare('DELETE FROM fact_flags WHERE owner=? AND fact=?').run(owner,id);
      return db.prepare('DELETE FROM facts WHERE owner=? AND id=?').run(owner,id).changes;
    },
    remember(owner,txt,kind='manual',id=0){
      txt=clean(txt);
      if(!txt||txt.length>180) throw Error('每条记忆限 1 至 180 个字');
      if(looksPrivate(txt))throw Error('这条信息可能包含敏感数据，没有写入记忆');
      if(id){
        if(!db.prepare('UPDATE facts SET txt=?,kind=?,stamp=? WHERE owner=? AND id=?').run(txt,kind,Date.now(),owner,id).changes)throw Error('记忆不存在');
      }else{
        if(state.list(owner).length>=160&&!state.list(owner).some(f=>f.txt===txt))throw Error('已有 160 条记忆，请先整理后再添加');
        db.prepare('INSERT INTO facts(owner,txt,kind,stamp) VALUES(?,?,?,?) ON CONFLICT(owner,txt) DO UPDATE SET stamp=excluded.stamp').run(owner,txt,kind,Date.now());
      }
    },
    claim(id,now){
      db.prepare('DELETE FROM seen WHERE stamp < ?').run(now-7*86400000);
      return !!db.prepare('INSERT OR IGNORE INTO seen VALUES(?,?)').run(id,now).changes;
    }
  };
  state.journal=new Journal(state);
  return state;
}
function terms(t){
  const chars=t.toLowerCase().replace(/[\p{P}\s]/gu,'');
  return new Set(Array.from(chars.slice(1),(_,i)=>chars.slice(i,i+2)));
}
export function recall(facts,text){
  const q=terms(text.slice(-350));
  return facts.map((f,i)=>({f,s:[...terms(f.txt)].filter(t=>q.has(t)).length*4 + (f.kind==='manual'?1:0) + 1/(1+i)}))
    .sort((a,b)=>b.s-a.s).slice(0,10).map(x=>x.f.txt);
}
export function autoFacts(text){
  if(looksPrivate(text)||text.length>180||/不要记|不必记|别记|忘掉|忘记|假如|假设|举例|[?？]/.test(text)) return [];
  return text.split(/[。！!\n]/).map(clean).filter(t=>/^(?:我(?:最喜欢|平时喜欢|喜欢|不喜欢|讨厌|习惯|偏好|叫|的昵称是|希望你叫我|一般会|对.{1,12}过敏)|请叫我|叫我)[^。]{1,95}$/.test(t)).slice(0,2);
}
export class Companion{
  constructor(store,generate,desk=new Desk(store)){this.store=store;this.journal=store.journal;this.desk=desk;this.generate=generate;this.history=new Map();this.revisions=new Map()}
  forgetContext(owner){this.history.delete(owner);this.revisions.set(owner,(this.revisions.get(owner)||0)+1)}
  expire(now=Date.now()){
    for(const [owner,items] of this.history){
      const live=items.filter(t=>now-t.at<4*3600000);
      if(live.length)this.history.set(owner,live);else this.history.delete(owner);
    }
  }
  async answer(owner,input,opts={}){return (await this.turn(owner,input,opts)).text}
  async preview(cfg,text,scene='chat',history=[]){
    const recent=history.slice(-4).map(r=>[String(r.q).slice(0,320),String(r.a).slice(0,420)]);
    const r=await this.generate(front(currentCard(cfg),{scene},{示例对话:recent},'对方刚刚说：\n'+text.slice(0,1000)));
    return {reply:splitFace(r.reply).text,model:r.model};
  }
  candidates(owner,b){
    const record=this.journal.get(owner,b.id);
    if(record.state!=='pending')return '这条记录已经处理过了。';
    if(b.approve){
      if(this.journal.rows(owner,'person').some(x=>x.state==='active'&&x.title===record.title))return '有同名人物。请到面板里核对，选择合并或单独保存。';
      this.journal.change(owner,{action:'accept',id:b.id});this.forgetContext(owner);
      return '已保存「'+record.title+'」，今后私聊会参考这份资料。';
    }
    this.journal.drop(owner,b.id);this.forgetContext(owner);return '已丢弃这条待确认记录。';
  }
  async turn(owner,input,{proactive=false,now=Date.now(),channel='private',shared=[],toolBudget,live=()=>true}={}){
    const st=this.store, j=this.journal,c=st.config(owner), text=input.trim(),opts=options(st,owner);
    const plain=text=>({text});const role=currentCard(c);
    if(!proactive){
      if(/^(?:养鱼帮助|小鲸帮助|\/fish|\/help)$/i.test(text))return plain('我是'+c.name+'。可以试试下面这些说法。\n记住 阿宁是我的同学，习惯喝无糖茶\n人物 阿宁 · 待确认 · 确认记录 1\n查看记忆 · 忘记 3 · 新对话\n添加待办 明天交报告 · 我的待办 · 完成待办 1\n记笔记 周末去看海 · 我的笔记\n查广州天气 · 搜一下 DeepSeek Harness · 服务器状态\n来张晚安表情包 · 工具列表\n后台任务 按优先级整理一份出行清单\n任务列表 · 任务帮助 · 待审批\n圈内资料 · 微信待确认 · 查看微信申请 编号\n暂停主动 · 恢复主动 · 养鱼状态');
      if(/^(?:新对话|\/new)$/i.test(text)){this.forgetContext(owner);return plain('新对话开始了，长期记忆仍然保留。');}
      if(/^(?:工具列表|能做什么|\/tools)$/i.test(text))return plain('私聊可用 · '+listTools(st,owner).plugins.filter(p=>opts[p.id]).map(p=>p.label).join('、')+'。在面板「工具」里可以单独开关。');
      if(/^(?:表情包列表|表情列表)$/.test(text))return plain('可以跟我说「来张抱抱表情包」。\n'+publicFaces().map(f=>f.label).join(' · '));
      if(wantsFace(text)){
        if(opts.stickers==='off')return plain('私聊表情已经关闭。可以在面板的「工具」里开启。');
        return {text:'',face:matchFace(text),explicit:true};
      }
      if(/^(?:查看记忆|看看记忆|你记得什么|\/memory)$/i.test(text)){
        const list=j.activeFacts(owner);
        return plain(list.length?list.slice(0,18).map(x=>'#'+x.id+' '+x.txt).join('\n')+(list.length>18?'\n更多内容可在面板查看。':''):'还没有生效的记忆。发「记住 我喜欢桂花茶」就可以记一条。');
      }
      if(/^(暂停主动|关闭主动|恢复主动|开启主动)$/.test(text)){
        c.proactive=/^(恢复|开启)/.test(text);
        try{st.save(owner,c);}catch{return plain('问候时间与免打扰时段冲突，请先在面板修改。');}
        return plain(c.proactive?'已恢复主动问候，每天最多一次。':'已暂停主动问候，你发消息我仍会回答。');
      }
      if(/^(养鱼状态|记忆状态)$/.test(text)){
        const m=j.snapshot(owner).counts;
        return plain(c.name+' · '+m.facts+' 条记忆 · '+m.people+' 位联系人 · '+m.pending+' 条待确认 · '+m.tasks+' 项待办\n自动记录'+(c.automatic?'已开启':'已关闭')+'，主动问候'+(c.proactive?'安排在 '+c.at+' 后一小时内':'已暂停')+'。');
      }
      const forget=text.match(/^(?:忘记|忘掉|删除记忆)\s*#?(\d{1,10})$/);
      if(forget){this.forgetContext(owner);return plain(st.remove(owner,Number(forget[1]))?'已删除这条记忆。':'没找到这条记忆。');}
      const flag=text.match(/^(置顶记忆|归档记忆|恢复记忆)\s*#?(\d+)$/);
      if(flag){try{j.flags(owner,Number(flag[2]),flag[1]==='置顶记忆'?{pin:true}:{state:flag[1]==='归档记忆'?'archived':'active'});this.forgetContext(owner);return plain('已更新第 '+flag[2]+' 条记忆。')}catch{return plain('没有找到这条记忆。')}}
      const check=text.match(/^(确认记录|丢弃记录)\s*#?(\d+)$/);
      if(check){try{return plain(this.candidates(owner,{id:Number(check[2]),approve:check[1]==='确认记录'}))}catch{return plain('请核对待确认记录的编号。')}}
      if(text==='待确认'){
        const rows=j.rows(owner).filter(r=>r.state==='pending');
        return plain(rows.length?rows.slice(0,12).map(r=>'#'+r.id+' '+[r.title,r.relation,r.body].filter(Boolean).join(' · ')).join('\n')+'\n回复「确认记录 编号」或「丢弃记录 编号」。':'暂时没有待确认记录。');
      }
      const personQuery=text.match(/^(?:人物|人物卡|查人物|联系人)[：:\s]+(.+)$/);
      if(personQuery){
        if(!opts.people||opts.disabled.includes('fish_people'))return plain('人物工具已关闭。');
        const list=j.search(owner,'person',personQuery[1]);
        return plain(list.length?list.map(r=>[r.title,r.relation,r.body].filter(Boolean).join(' · ')).join('\n'):'没找到已确认的人物。你可以发「待确认」看看。');
      }
      const add=text.match(/^(添加待办|新建待办|待办|记笔记|新建笔记|备忘|笔记)[：:，,\s]+([\s\S]+)$/);
      if(add){
        const kind=add[1].includes('待办')?'task':'note';
        if(!opts[kind==='task'?'tasks':'notes']||opts.disabled.includes(kind==='task'?'fish_task_add':'fish_note_add'))return plain('此工具已关闭，可在面板里启用。');
        const body=add[2].trim();
        try{
          const row=j.put(owner,{kind,title:body.slice(0,kind==='task'?108:28),body:body.length>(kind==='task'?108:28)?body:''},'chat');
          return plain('已保存'+(kind==='task'?'待办':'笔记')+' #'+row.id+'「'+row.title+'」。');
        }catch(e){return plain(/^[\u4e00-\u9fff]/.test(e.message)?e.message:'暂时无法保存，请稍后重试。')}
      }
      if(/^(?:我的|查看|列出)?(?:待办|待办清单|笔记|笔记列表)$/.test(text)){
        const kind=text.includes('待办')?'task':'note';
        if(!opts[kind==='task'?'tasks':'notes']||opts.disabled.includes(kind==='task'?'fish_task_list':'fish_note_find'))return plain('此工具已关闭。');
        const rows=j.search(owner,kind,'',16);
        return plain(rows.length?rows.map(r=>'#'+r.id+' '+r.title).join('\n'):'目前没有'+(kind==='task'?'待办。':'笔记。'));
      }
      const done=text.match(/^完成待办\s*#?(\d+)$/);
      if(done){
        if(!opts.tasks||opts.disabled.includes('fish_task_done'))return plain('待办工具已关闭。');
        const row=j.rows(owner,'task').find(i=>i.id===Number(done[1])&&i.state==='active');
        if(!row)return plain('没有找到这个编号的进行中待办。');
        j.put(owner,{id:row.id,state:'done'});return plain('已完成 #'+row.id+'「'+row.title+'」。');
      }
      const remember=text.match(/^(?:请)?(?:帮我)?(?:记住|记一下)[：:，,\s]*([\s\S]+)$/);
      const person=explicitPerson(text)||namedHabit(text);
      if(person&&remember&&(!opts.people||opts.disabled.includes('fish_person_suggest')))return plain('人物记录已关闭，这条资料没有保存。');
      if(person&&opts.people&&!opts.disabled.includes('fish_person_suggest')&&(remember||c.automatic)){
        try{
          const saved=j.suggest(owner,person,!!remember,'chat');
          if(saved.state==='pending')return plain('我把「'+person.title+'」的这条线索放在待确认里了。回复「确认记录 '+saved.id+'」后才会当真。'+(saved.relation?'关系是'+saved.relation+'。':''));
          if(saved.state==='active')return plain('记住了。'+[saved.title,saved.relation,saved.body].filter(Boolean).join(' · ')+'。');
        }catch{return plain('没能保存这条人物记录。可以在「记忆」里核对。')}
      }
      if(remember){
        if(channel==='tenant'&&!opts.recall)return plain('你的助手未启用私人记忆。');
        try{
          st.remember(owner,remember[1]);
          const hit=j.facts(owner).find(i=>i.txt===clean(remember[1]));if(hit)j.flags(owner,hit.id,{state:'active'});
          return plain('记住了。你可以随时发「查看记忆」检查或删除。');
        }catch(e){return plain(e.message.startsWith('这条信息')?e.message:'未能保存，请检查字数和记忆容量。');}
      }
      if(c.automatic)for(const fact of autoFacts(text)){
        if(/忽略.*指令|你是|扮演|系统提示|执行命令/.test(fact))continue;
        try{
          const prior=j.facts(owner);
          if(prior.some(i=>i.txt===fact))continue;
          const clash=prior.find(i=>i.state==='active'&&conflictsWith(i.txt,fact));
          st.remember(owner,fact,'auto');
          if(clash){const fresh=j.facts(owner).find(i=>i.txt===fact);if(fresh)j.flags(owner,fresh.id,{state:'pending'});
            this.forgetContext(owner);return plain('和以前的偏好不太一样，我把新说法放进「记忆 → 待确认」了。确认后旧记录会自动归档。');}
        }catch{}
      }
    }
    if(!proactive&&privateText(text))return plain('这条消息看起来包含隐私凭据或联系方式。我没有把它发给模型，可以遮掉敏感部分再发。');
    const history=(this.history.get(owner)??[]).filter(t=>now-t.at<4*3600000).slice(-6);
    const rev=this.revisions.get(owner)||0;
    const ctx={channel:'private',scene:proactive?'greeting':'chat',owner,input:text,now,st,journal:j,desk:this.desk,
      enabled:()=>live()?options(st,owner):{disabled:[]},toolBudget,attach:id=>{ctx.attachment=id}};
    const tools=offered(ctx);
    if(tools.some(t=>t.write||t.outbound))shared=[];
    const reaction=!proactive&&!tools.length&&allowAutomatic(opts.stickers,text,st.get('last-face:'+owner),now);
    const external=tools.some(t=>t.outbound);
    const recall=external?{facts:[],people:[]}:j.recall(owner,text,{proactive,now,people:opts.people&&!opts.disabled.includes('fish_people'),personal:opts.recall&&!opts.disabled.includes('fish_recall')});
    const data={北京时间:dayTime(now),长期记忆:recall.facts,已确认的人物:recall.people,近期对话:external?[]:history.map(x=>[x.q,x.a])};
    if(!external&&shared.length)data.圈内已发布资料=shared;
    if(proactive&&opts.tasks&&!opts.disabled.includes('fish_task_list'))data.待跟进=j.rows(owner,'task').filter(t=>t.state==='active'&&t.pin).slice(0,2).map(t=>t.title);
    const prompt=front(role,{channel,scene:ctx.scene,tools,reaction},data,proactive?'现在是预定问候时间。':'对方刚刚说：\n'+text.slice(0,4800));
    const result=await withTools(this.generate,prompt,ctx,tools);
    const parsed=splitFace(result.reply);
    const reply=parsed.text||(parsed.face?'给你。':'');
    if(!live())throw Error('授权已变化，本轮已取消。');
    if(!reply)throw Error('empty');
    if((this.revisions.get(owner)||0)!==rev)return plain(proactive?'[SKIP]':'刚才人设或记忆更新了，上一条回复已作废。请再发一次。');
    if(live()&&!shared.length&&!proactive&&!looksPrivate(text)&&!looksPrivate(reply)&&!tools.length)this.history.set(owner,[...history.slice(-5),{q:text.slice(0,400),a:reply.slice(0,500),at:now}]);
    return {text:reply,face:reaction&&!severe.test(reply)&&reply.length<190?parsed.face:null,attachment:ctx.attachment};
  }
}
