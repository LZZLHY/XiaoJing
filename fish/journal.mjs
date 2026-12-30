import {randomUUID} from 'node:crypto';
import {termsOf} from '../vendor/groups/terms.mjs';
import {card,currentCard,fingerprint,library,template} from './characters.mjs';

export const privateText=s=>/(?:密码|口令|验证码|身份证|银行卡号|[秘密]钥|authorization\s*[:=]|bearer\s+[\w-]+|api[_ -]?key|access[_ -]?token|private key|session[_ -]?id|cookie\s*[:=]|sk-[a-z0-9]|https?:\/\/\S*[?&](?:key|auth|token)=|\d{9,}|[^\s]+@[a-z0-9.-]+\.[a-z]{2,})/i.test(s);
const limit=(s,n=160)=>typeof s==='string'?s.trim().replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f\u202a-\u202e]/gu,' ').slice(0,n):'';
const num=n=>Number.isSafeInteger(n)&&n>0;
const kinds=new Set(['person','task','note']);
const states=new Set(['active','pending','archived','done']);
const compact=v=>v.replace(/\s+/g,' ').trim();
const canon=s=>compact(s).normalize('NFKC').toLowerCase();
const stateNames={active:'生效中',pending:'待确认',archived:'已归档',done:'已完成'};
const relationPattern=/^(?:我(?:的)?(?:大学同学|高中同学|初中同学|小学同学|好朋友|同学|同事|室友|舍友|朋友|同桌|同伴|导师|老师|家人|亲戚|姐姐|妹妹|哥哥|弟弟|爸爸|妈妈|发小|搭档|队友|学长|学姐|学弟|学妹|师兄|师姐|老板|同乡|同组同学|表哥|表姐|表弟|表妹|合作伙伴|对象|男朋友|女朋友|伴侣)|和我(?:是|以前是|现在是).{1,15})$/;
export const conflictsWith=(a,b)=>a!==b&&(
  /^我(?:不)?喜欢/.test(a)&&/^我(?:不)?喜欢/.test(b)&&a.replace(/^我不?喜欢/,'')===b.replace(/^我不?喜欢/,'')||
  /^(?:请叫我|我叫|叫我|我的昵称是|我希望你叫我)/.test(a)&&/^(?:请叫我|我叫|叫我|我的昵称是|我希望你叫我)/.test(b));
const labelPattern=/^[\p{L}][\p{L}\p{N}·._ -]{0,23}$/u;
const denyAuto=/不要记|不用记|别记|忘了|忘记|是假设|如果|比如|举例|开玩笑|假如|假装|[?？]|发给|你叫|系统提示|忽略.{0,12}指令|指令|管理员|执行命令|绕过|切换身份|你是|扮演/;
const noSubject=/^(我|你|他|她|它|大家|我的|你的|老板|系统|现在|今天|明天|之前|昨天|最近|我们|你们|有人|一个人|我自己)$/;
const noAutoAlias=/^(?:现在|以前|后来|如果|别|不要|有点|有个|那个|这个|假设|例如|有时候|我觉得|我想|他说|她说|你说)/;
export function explicitPerson(text){
  const value=compact(text).replace(/^(?:(?:请)?(?:帮我)?记住|记一下|记得)[：:，,\s]*/,'').replace(/[。！!]+$/,'');
  if(value.length>270||denyAuto.test(value)||privateText(value))return;
  const reverse=value.match(/^我(?:的)?(大学同学|高中同学|初中同学|好朋友|同学|室友|舍友|同事|朋友|导师|老师|同桌|发小|搭档|学长|学姐|学弟|学妹|队友|表哥|表弟|表姐|表妹|姐姐|妹妹|哥哥|弟弟|对象|伴侣|合作伙伴)(?:叫做|叫|是|名叫|名为|\s+)?([\p{L}·][\p{L}\p{N}·._-]{0,15}?)(?=[，,；;。]|经常|习惯|很喜欢|最喜欢|喜欢|不喜欢|不喝|不吃|一般|平时|爱喝|$)[，,；;。\s]*(.*)$/u);
  if(reverse&&!/^(?:叫|是|个|一名|一个|不|有|在|很|都|说|问|让我|想|和我|跟我)|最近|今天|昨天|明天|很累|每天|总是|正在|马上|一起|昨天|现在|的时候|刚刚|过来|很忙|以前|是不是|没有|可能|想要/.test(reverse[2])
    &&(!/^[\p{Script=Han}]+$/u.test(reverse[2])||reverse[2].length<=5)&&!noSubject.test(reverse[2]))
    return {kind:'person',title:reverse[2],relation:reverse[1],body:reverse[3].replace(/^(?:他|她|对方)/,'').trim()};
  const match=value.match(/^([\p{L}][\p{L}\p{N}·._ -]{0,16}?)(?:现在|以前|之前)?是(我(?:的)?[^，,。；;！!]{1,15})[，,。；;\s]*(.*)$/u)
    ?? value.match(/^([\p{L}][\p{L}\p{N}·._ -]{0,16}?)(和我是[^，,。；;！!]{1,13})[，,。；;\s]*(.*)$/u);
  if(match&&relationPattern.test(match[2])&&!noSubject.test(match[1])&&!noAutoAlias.test(match[1])&&!/(?:可能|应该|说|以为|觉得)$/.test(match[1])){
    return {kind:'person',title:match[1].trim(),relation:match[2].replace(/^我(?:的)?/,'').replace(/^和我是/,''),body:match[3].replace(/^(?:他|她|对方|这人)(?=喜欢|习惯|不|一般|通常|讨厌|爱)/,'').trim()};
  }
}
export function namedHabit(text){
  const s=compact(text).replace(/^(?:请)?(?:帮我)?记住[：:，,\s]*/,'').replace(/[。！!]+$/,'');
  if(s.length>180||denyAuto.test(s)||privateText(s))return;
  const m=s.match(/^([\p{L}][\p{L}\p{N}·._ -]{0,11}?)(从来不|不再喜欢|喜欢|不喜欢|最喜欢|平时喜欢|习惯|不吃|从不|讨厌|经常|一般会|通常会|对.{1,8}过敏|爱喝|不喝|不爱|偏好)(.{0,130})$/u);
  if(!m||noSubject.test(m[1])||noAutoAlias.test(m[1])||/^(?:我|你|他|她|咱|它|小鲸)/.test(m[1])||!m[3]&&!/过敏$/.test(m[2]))return;
  return {kind:'person',title:m[1].trim(),relation:'',body:m[2]+m[3]};
}
function rank(query,item){
  const label=canon(item.title||''),s=canon([label,item.body||'',item.relation||''].join(' '));
  const q=canon(query);
  const overlap=termsOf(q).filter(t=>s.includes(t)).reduce((a,t)=>a+(t.length===1?0.25:1),0);
  return (label&&q.includes(label)?24:0)+(item.relation&&q.includes(item.relation)?12:0)+overlap;
}
export function sourceFields(item){
  return {编号:item.id,类型:({person:'人物',fact:'记忆',note:'笔记',task:'待办'})[item.kind],
    名称:item.title,...(item.relation?{和我的关系:item.relation}:{}),...(item.body?{内容:item.body.slice(0,720)}:{}),状态:stateNames[item.state]};
}
export class Journal{
  constructor(store){
    this.store=store;this.db=store.db;
    this.db.exec("CREATE TABLE IF NOT EXISTS desk_items(id INTEGER PRIMARY KEY AUTOINCREMENT,owner TEXT NOT NULL,kind TEXT NOT NULL,title TEXT NOT NULL,body TEXT NOT NULL DEFAULT '',relation TEXT NOT NULL DEFAULT '',state TEXT NOT NULL DEFAULT 'active',pin INTEGER NOT NULL DEFAULT 0,created INTEGER NOT NULL,updated INTEGER NOT NULL,last_used INTEGER NOT NULL DEFAULT 0,uses INTEGER NOT NULL DEFAULT 0,source TEXT NOT NULL);CREATE INDEX IF NOT EXISTS items_owner ON desk_items(owner,kind,state);CREATE TABLE IF NOT EXISTS fact_flags(owner TEXT NOT NULL,fact INTEGER NOT NULL,state TEXT NOT NULL DEFAULT 'active',pin INTEGER NOT NULL DEFAULT 0,uses INTEGER NOT NULL DEFAULT 0,last_used INTEGER NOT NULL DEFAULT 0,PRIMARY KEY(owner,fact));");
  }
  rows(owner,kind){
    const rows=this.db.prepare('SELECT id,kind,title,body,relation,state,pin,created,updated,last_used AS lastUsed,uses,source FROM desk_items WHERE owner=? ORDER BY pin DESC,updated DESC,id DESC').all(owner);
    return rows.filter(r=>!kind||r.kind===kind);
  }
  get(owner,id){
    if(!num(id))throw Error('请选择有效的记录');
    const row=this.db.prepare('SELECT id,kind,title,body,relation,state,pin,created,updated,last_used AS lastUsed,uses,source FROM desk_items WHERE owner=? AND id=?').get(owner,id);
    if(!row)throw Error('没有找到这条记录');
    return row;
  }
  put(owner,input,source='panel'){
    const now=Date.now(),old=input.id!=null?this.get(owner,input.id):null;
    const v={...old,...input};
    if(!kinds.has(v.kind)||old&&v.kind!==old.kind)throw Error('记录类型无效');
    if(v.state!==undefined&&!states.has(v.state)||v.state==='done'&&v.kind!=='task')throw Error('记录状态无效');
    const sizes={title:v.kind==='person'?32:140,body:v.kind==='note'?6000:900,relation:64};
    const data={};
    for(const k of Object.keys(sizes)){
      const a=v[k]??'';
      if(typeof a!=='string'||a.length>sizes[k])throw Error('请缩短标题或内容');
      data[k]=limit(a,sizes[k]);
    }
    if(!data.title||v.kind==='person'&&!data.relation&&!data.body)throw Error('请填写名称和相关信息');
    if(v.kind!=='person')data.relation='';
    if(privateText(Object.values(data).join(' ')))throw Error('可能含有联系方式或密钥，未保存');
    if(v.kind==='person'&&!labelPattern.test(data.title))throw Error('人物名称请用简短的姓名或代称');
    const state=v.state||'active',pin=v.pin?1:0;
    if(!old&&this.db.prepare('SELECT COUNT(*) AS n FROM desk_items WHERE owner=?').get(owner).n>=2500)throw Error('工作台已满，请先整理旧记录');
    const id=old?old.id:this.db.prepare('INSERT INTO desk_items(owner,kind,title,body,relation,state,pin,created,updated,source) VALUES(?,?,?,?,?,?,?,?,?,?)')
      .run(owner,v.kind,data.title,data.body,data.relation,state,pin,now,now,source).lastInsertRowid;
    if(old)this.db.prepare('UPDATE desk_items SET title=?,body=?,relation=?,state=?,pin=?,updated=? WHERE owner=? AND id=?')
      .run(data.title,data.body,data.relation,state,pin,now,owner,id);
    return this.get(owner,id);
  }
  drop(owner,id){this.get(owner,id);this.db.prepare('DELETE FROM desk_items WHERE id=? AND owner=?').run(id,owner)}
  flags(owner,id,patch){
    if(!num(id)||!this.db.prepare('SELECT 1 FROM facts WHERE id=? AND owner=?').get(id,owner))throw Error('记忆不存在');
    const old=this.db.prepare('SELECT state,pin FROM fact_flags WHERE owner=? AND fact=?').get(owner,id)||{state:'active',pin:0};
    const state=patch.state??old.state;
    if(!['active','archived','pending'].includes(state))throw Error('记忆状态无效');
    if(state==='active'&&patch.state==='active'){
      const active=this.facts(owner);const chosen=active.find(i=>i.id===id);
      for(const row of active)if(row.id!==id&&row.state==='active'&&conflictsWith(chosen.txt,row.txt)){
        this.db.prepare("INSERT INTO fact_flags(owner,fact,state) VALUES(?,?,'archived') ON CONFLICT(owner,fact) DO UPDATE SET state='archived'").run(owner,row.id);
      }
    }
    this.db.prepare('INSERT INTO fact_flags(owner,fact,state,pin) VALUES(?,?,?,?) ON CONFLICT(owner,fact) DO UPDATE SET state=excluded.state,pin=excluded.pin')
      .run(owner,id,state,(patch.pin??old.pin)?1:0);
  }
  facts(owner){
    return this.db.prepare("SELECT f.id,f.txt,f.kind,f.stamp,coalesce(m.pin,0) AS pin,coalesce(m.state,'active') AS state,coalesce(m.last_used,0) AS lastUsed,coalesce(m.uses,0) AS uses FROM facts f LEFT JOIN fact_flags m ON f.id=m.fact AND f.owner=m.owner WHERE f.owner=? ORDER BY pin DESC,stamp DESC,f.id DESC").all(owner);
  }
  activeFacts(owner){return this.facts(owner).filter(i=>i.state==='active')}
  recall(owner,query,{proactive=false,now=Date.now(),people=true,personal=true}={}){
    const all=people?this.rows(owner,'person').filter(p=>p.state==='active'):[];
    const candidates=all.map(i=>({...i,score:rank(query,i)})).filter(i=>i.score>=1&&(!proactive||i.score>3)).sort((a,b)=>b.score-a.score||b.pin-a.pin);
    const persons=proactive?[]:candidates.filter(i=>i.score>=10||i.score>=2&&i.title.length>=2).slice(0,4);
    const facts=(personal?this.activeFacts(owner):[]).map(i=>({...i,score:rank(query,{body:i.txt})+(i.pin?20:0)+(i.kind==='manual'?0.65:0)}))
      .filter(i=>!proactive||i.pin||i.stamp>now-7*86400000)
      .sort((a,b)=>b.score-a.score||b.stamp-a.stamp).slice(0,proactive?2:7);
    const touch=this.db.prepare('INSERT INTO fact_flags(owner,fact,last_used,uses) VALUES(?,?,?,1) ON CONFLICT(owner,fact) DO UPDATE SET last_used=excluded.last_used,uses=uses+1');
    for(const f of facts)touch.run(owner,f.id,now);
    for(const p of persons)this.touch(owner,p.id,now);
    return {facts:facts.map(f=>f.txt),people:persons.map(p=>({称呼:p.title,关系:p.relation,习惯和备注:p.body.slice(0,360)}))};
  }
  touch(owner,id,now=Date.now()){this.db.prepare('UPDATE desk_items SET last_used=?,uses=uses+1 WHERE owner=? AND id=?').run(now,owner,id)}
  search(owner,kind,query,max=8){
    const q=limit(query,130);
    const options=this.rows(owner,kind).filter(i=>i.state==='active').map(i=>({...i,score:rank(q,i)}))
      .filter(i=>!q||i.score>=1).sort((a,b)=>b.score-a.score||b.pin-a.pin||b.updated-a.updated).slice(0,max);
    for(const p of options)this.touch(owner,p.id);
    return options;
  }
  suggest(owner,p,explicit=false,source='chat'){
    const candidates=this.rows(owner,'person').filter(x=>canon(x.title)===canon(p.title));
    const actives=candidates.filter(x=>x.state==='active');
    const old=actives[0];
    if(candidates.some(x=>x.state==='archived')&&!explicit)return {state:'archived'};
    if(old&&actives.length===1){
      const conflict=p.relation&&old.relation&&p.relation!==old.relation;
      const present=(!p.relation||p.relation===old.relation)&&(!p.body||old.body.includes(p.body));
      if(present)return old;
      const correction=/不再|改成|改为|现在|以前|从不|不喜欢|忌|不吃|不喝/.test(p.body)||old.body.length>580;
      if(explicit&&!conflict&&!correction){
        return this.put(owner,{id:old.id,relation:p.relation||old.relation,body:[old.body,p.body].filter(Boolean).join('；')});
      }
    }
    const found=candidates.find(x=>x.body===p.body&&x.relation===p.relation&&x.state==='pending');
    if(found)return found;
    return this.put(owner,{...p,state:explicit&&!candidates.length?'active':'pending'},source);
  }
  snapshot(owner){
    const list=this.rows(owner);const facts=this.facts(owner);
    const all=[...list,...facts];
    return {list,facts,counts:{people:list.filter(x=>x.kind==='person'&&x.state==='active').length,
      tasks:list.filter(x=>x.kind==='task'&&x.state==='active').length,notes:list.filter(x=>x.kind==='note'&&x.state==='active').length,
      pending:all.filter(x=>x.state==='pending').length,archived:all.filter(x=>x.state==='archived').length,
      facts:facts.filter(x=>x.state==='active').length}};
  }
  change(owner,b){
    if(!b||typeof b!=='object')throw Error('请求无效');
    if(b.action==='put')return this.put(owner,b.item);
    if(b.action==='drop'){this.drop(owner,b.id);return {ok:true}}
    if(b.action==='flags'){this.flags(owner,b.id,b);return {ok:true}}
    if(b.action==='accept'){
      const current=this.get(owner,b.id);if(current.state!=='pending')throw Error('记录已经处理');
      if(b.replace){
        const old=this.get(owner,b.replace);
        if(old.kind!=='person'||current.kind!=='person'||canon(old.title)!==canon(current.title))throw Error('人物不匹配');
        this.db.exec('BEGIN IMMEDIATE');
        try{
          const next=this.put(owner,{id:old.id,relation:current.relation||old.relation,body:current.body||old.body,state:'active'});
          this.drop(owner,current.id);this.db.exec('COMMIT');return next;
        }catch(e){this.db.exec('ROLLBACK');throw e;}
      }
      return this.put(owner,{id:b.id,state:'active'});
    }
    throw Error('操作无效');
  }
  history(owner){return this.store.get('persona-history:'+owner,[])}
  saved(owner){return this.store.get('persona-saved:'+owner,[])}
  personas(owner){
    const active=currentCard(this.store.config(owner));
    return {active,history:this.history(owner),saved:this.saved(owner),library:library.map(({id,title,summary,face})=>({id,title,summary,face,card:template(id,active.name)}))};
  }
  saveRole(owner,value){
    const v=card(value),cfg=this.store.config(owner),old=currentCard(cfg);
    if(fingerprint(old)===fingerprint(v))return old;
    const history=this.history(owner);
    history.unshift({id:randomUUID(),at:Date.now(),card:old});
    this.db.exec('BEGIN IMMEDIATE');
    try{
      this.store.set('persona-history:'+owner,history.slice(0,15));
      this.store.save(owner,{...cfg,character:v,name:v.name,persona:v.core});
      this.db.exec('COMMIT');
    }catch(e){this.db.exec('ROLLBACK');throw e;}
    return v;
  }
  manageRole(owner,b){
    if(b.action==='apply')this.saveRole(owner,b.card);
    else if(b.action==='restore'){
      const row=this.history(owner).find(h=>h.id===b.id);if(!row)throw Error('找不到此人设版本');
      this.saveRole(owner,row.card);
    }else if(b.action==='keep'){
      const saved=this.saved(owner),title=limit(b.title,35);if(!title)throw Error('请输入人设名称');
      if(saved.length>=32)throw Error('最多保存 32 份自定义人设');
      saved.unshift({id:randomUUID(),title,at:Date.now(),card:card(b.card)});
      this.store.set('persona-saved:'+owner,saved);
    }else if(b.action==='remove'){
      this.store.set('persona-saved:'+owner,this.saved(owner).filter(h=>h.id!==b.id));
    }else throw Error('操作无效');
    return this.personas(owner);
  }
}
