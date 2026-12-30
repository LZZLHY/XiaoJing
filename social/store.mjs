import {randomBytes,createHash} from 'node:crypto';
import {DatabaseSync} from 'node:sqlite';
import {privateText} from '../fish/journal.mjs';
export const hex=(v,n=64)=>typeof v==='string'&&v.length===n&&/^[a-f0-9]+$/.test(v);
export const hash=x=>createHash('sha256').update(JSON.stringify(x)).digest('hex');
export const uid=()=>randomBytes(16).toString('hex');
export const requireRule=(cond,msg='当前身份没有这项权限')=>{if(!cond)throw Error(msg)};
export function line(value,limit=100,optional=false){
  requireRule(typeof value==='string'&&value.length<=limit,'请检查输入内容的长度');
  const s=value.replace(/[\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]/g,' ').trim();
  requireRule((optional||s)&&!privateText(s),'请填写内容并移除隐私凭据、电话或联系方式');
  return s;
}
export const utcDay=now=>new Date(now+28800000).toISOString().slice(0,10);
export function atomic(db,fn){
  if(db.isTransaction)return fn();
  db.exec('BEGIN IMMEDIATE');
  try{const v=fn();if(v?.then)throw Error('async transaction');db.exec('COMMIT');return v}
  catch(e){db.exec('ROLLBACK');throw e}
}
export function acquireLease(path){
  const lock=new DatabaseSync(path);
  try{lock.exec('PRAGMA busy_timeout=0;BEGIN EXCLUSIVE;CREATE TABLE IF NOT EXISTS singleton(id INTEGER PRIMARY KEY)')}
  catch{lock.close();throw Error('another event consumer is running')}
  return ()=>lock.close();
}
const schema=`
  CREATE TABLE IF NOT EXISTS social_schema(version INTEGER PRIMARY KEY,applied INTEGER NOT NULL);
  CREATE TABLE IF NOT EXISTS social_people(account TEXT NOT NULL,peer TEXT NOT NULL,person TEXT NOT NULL UNIQUE,label TEXT NOT NULL,created INTEGER NOT NULL,PRIMARY KEY(account,peer));
  CREATE TABLE IF NOT EXISTS social_alias(account TEXT,room TEXT,member TEXT,peer TEXT NOT NULL,PRIMARY KEY(account,room,member));
  CREATE TABLE IF NOT EXISTS social_access(account TEXT,peer TEXT,space TEXT NOT NULL UNIQUE,revision INTEGER NOT NULL,state TEXT NOT NULL,expires INTEGER NOT NULL,policy TEXT NOT NULL,PRIMARY KEY(account,peer));
  CREATE TABLE IF NOT EXISTS social_circles(account TEXT NOT NULL,id TEXT PRIMARY KEY,label TEXT NOT NULL,created INTEGER NOT NULL,version INTEGER NOT NULL);
  CREATE TABLE IF NOT EXISTS social_members(circle TEXT NOT NULL,kind TEXT NOT NULL,target TEXT NOT NULL,epoch TEXT NOT NULL,created INTEGER NOT NULL,PRIMARY KEY(circle,kind,target));
  CREATE TABLE IF NOT EXISTS social_facts(id TEXT PRIMARY KEY,account TEXT NOT NULL,circle TEXT NOT NULL,author TEXT NOT NULL,topic TEXT NOT NULL,body TEXT NOT NULL,audience TEXT NOT NULL,source TEXT NOT NULL,purpose TEXT NOT NULL,created INTEGER NOT NULL,expires INTEGER NOT NULL,revision INTEGER NOT NULL);
  CREATE INDEX IF NOT EXISTS circle_recall ON social_facts(account,circle,expires);
  CREATE TABLE IF NOT EXISTS exposure_revision(account TEXT PRIMARY KEY,revision INTEGER NOT NULL);
  CREATE TABLE IF NOT EXISTS message_ledger(account TEXT NOT NULL,event TEXT NOT NULL,route TEXT NOT NULL,scope TEXT NOT NULL,stamp INTEGER NOT NULL,stage TEXT NOT NULL,revision INTEGER,PRIMARY KEY(account,event));
  CREATE TABLE IF NOT EXISTS delivery_ledger(id TEXT PRIMARY KEY,account TEXT NOT NULL,route TEXT NOT NULL,source TEXT NOT NULL,stage TEXT NOT NULL,stamp INTEGER NOT NULL);
  CREATE TABLE IF NOT EXISTS usage_ledger(payer TEXT,day TEXT,bucket TEXT,used INTEGER NOT NULL,PRIMARY KEY(payer,day,bucket));
  CREATE TABLE IF NOT EXISTS social_audit(at INTEGER NOT NULL,kind TEXT NOT NULL,subject TEXT NOT NULL,state TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS handoff(account TEXT,target TEXT,until INTEGER NOT NULL,PRIMARY KEY(account,target));
  CREATE TABLE IF NOT EXISTS plugin_registry(name TEXT PRIMARY KEY,version TEXT NOT NULL,state TEXT NOT NULL,fingerprint TEXT NOT NULL,revision INTEGER NOT NULL,options TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS plugin_grants(name TEXT,account TEXT,kind TEXT,target TEXT,revision INTEGER NOT NULL,consent TEXT NOT NULL,PRIMARY KEY(name,account,kind,target));
  CREATE TABLE IF NOT EXISTS revocation_applied(id TEXT PRIMARY KEY);
`;
export class SocialStore{
  constructor(st,{clock=Date.now,revocations=':memory:'}={}){
    this.st=st;this.db=st.db;this.now=clock;
    atomic(this.db,()=>{
      this.db.exec(schema);
      this.run('INSERT OR IGNORE INTO social_schema VALUES(1,?)',clock());
      this.run("UPDATE delivery_ledger SET stage='needs_review' WHERE stage='submitting'");
      this.run("UPDATE message_ledger SET stage='interrupted' WHERE stage IN ('queued','running')");
    });
    // This separate denial log must survive restoration of a stale backup.
    this.log=new DatabaseSync(revocations);
    this.log.exec('PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL; CREATE TABLE IF NOT EXISTS deny(id TEXT PRIMARY KEY,kind TEXT NOT NULL,account TEXT NOT NULL,target TEXT NOT NULL,version TEXT NOT NULL,stamp INTEGER NOT NULL)');
    this.replay();
  }
  one(sql,...args){return this.db.prepare(sql).get(...args)}
  all(sql,...args){return this.db.prepare(sql).all(...args)}
  run(sql,...args){return this.db.prepare(sql).run(...args)}
  tx(fn){return atomic(this.db,fn)}
  close(){this.log.close()}
  revision(account){return this.one('SELECT revision FROM exposure_revision WHERE account=?',account)?.revision||0}
  changed(account){
    this.run('INSERT INTO exposure_revision VALUES(?,1) ON CONFLICT(account) DO UPDATE SET revision=revision+1',account);
    this.onChange?.(account);
  }
  audit(kind,subject,state){
    this.run('INSERT INTO social_audit VALUES(?,?,?,?)',this.now(),kind,hash(subject).slice(0,12),state);
  }
  person(account,peer,label){
    requireRule(hex(account)&&hex(peer));
    const name=line(label||'已授权好友',54);
    this.run('INSERT INTO social_people VALUES(?,?,?,?,?) ON CONFLICT(account,peer) DO UPDATE SET label=excluded.label',account,peer,uid(),name,this.now());
    return this.one('SELECT person FROM social_people WHERE account=? AND peer=?',account,peer).person;
  }
  alias(account,e){
    if(![account,e.room,e.member,e.actor].every(x=>hex(x)))return;
    // Only new, verified native events may create a cross-room identity link.
    // Existing room hashes and similar display names are never reverse-matched.
    this.run('INSERT OR IGNORE INTO social_alias VALUES(?,?,?,?)',account,e.room,e.member,e.actor);
  }
  receive(account,e,kind,revision){
    if(!hex(account)||!hex(e.id)||!hex(e.peer||e.room))return false;
    return !!this.run("INSERT OR IGNORE INTO message_ledger VALUES(?,?,?,?,?,'queued',?)",account,e.id,kind,e.peer||e.room,this.now(),revision||0).changes;
  }
  mark(account,event,stage){this.run('UPDATE message_ledger SET stage=? WHERE account=? AND event=?',stage,account,event)}
  async deliver({id,account,scope,source,valid},send){
    if(!valid()||!this.run("INSERT OR IGNORE INTO delivery_ledger VALUES(?,?,?,?,'submitting',?)",id,account,scope,source,this.now()).changes)return {state:'blocked'};
    let state='needs_review';
    try{
      if(!valid())state='cancelled';
      else{
        const r=await send();
        if(['failed','blocked','cancelled','accepted','needs_review'].includes(r?.state))state=r.state;
      }
    }catch(e){if(['policy','source_expired','send_refused'].includes(e.code))state='failed'}
    this.run('UPDATE delivery_ledger SET stage=?,stamp=? WHERE id=?',state,this.now(),id);
    return {state};
  }
  charge(payer,bucket,limit,count=1){
    requireRule(Number.isSafeInteger(count)&&count>=1&&Number.isSafeInteger(limit)&&limit>=0);
    if(count>limit)return false;
    return !!this.run('INSERT INTO usage_ledger VALUES(?,?,?,?) ON CONFLICT(payer,day,bucket) DO UPDATE SET used=used+excluded.used WHERE used+excluded.used<=?',payer,utcDay(this.now()),bucket,count,limit).changes;
  }
  usage(payer){return Object.fromEntries(this.all('SELECT bucket,used FROM usage_ledger WHERE payer=? AND day=?',payer,utcDay(this.now())).map(x=>[x.bucket,x.used]))}
  pause(account,target){
    this.run('INSERT OR REPLACE INTO handoff VALUES(?,?,?)',account,target,this.now()+900000);
    this.audit('takeover',target,'paused');
  }
  paused(account,target){return (this.one('SELECT until FROM handoff WHERE account=? AND target=?',account,target)?.until||0)>this.now()}
  deny(kind,account,target,version=''){
    const id=uid();
    this.log.prepare('INSERT INTO deny VALUES(?,?,?,?,?,?)').run(id,kind,account,target,String(version),this.now());
    this.apply({id,kind,account,target,version:String(version)});
  }
  apply({id,kind,account,target,version}){
    if(this.one('SELECT id FROM revocation_applied WHERE id=?',id))return;
    this.tx(()=>{
      if(kind==='fact')this.run('DELETE FROM social_facts WHERE account=? AND id=?',account,target);
      else if(kind==='membership')this.run('DELETE FROM social_members WHERE epoch=?',target);
      else if(kind==='circle'){
        this.run('DELETE FROM social_members WHERE circle=?',target);
        this.run('DELETE FROM social_facts WHERE circle=? AND account=?',target,account);
        this.run('DELETE FROM social_circles WHERE id=? AND account=?',target,account);
      }else if(kind==='access'){
        this.run("UPDATE social_access SET state='revoked',revision=revision+1 WHERE account=? AND space=? AND revision<=?",account,target,Number(version));
      }else if(kind==='plugin'){
        this.run('DELETE FROM plugin_grants WHERE account=? AND consent=?',account,target);
      }else if(kind==='plugin-all'){
        this.run('DELETE FROM plugin_grants WHERE name=? AND revision<=?',target,Number(version));
        this.run("UPDATE plugin_registry SET state='suspended',revision=revision+1 WHERE name=? AND revision<=?",target,Number(version));
      }else if(kind==='erase'){
        this.run('DELETE FROM social_facts WHERE account=? AND author=?',account,target);
        this.run("DELETE FROM social_members WHERE target=? AND kind='person' AND circle IN (SELECT id FROM social_circles WHERE account=?)",target,account);
        this.run('DELETE FROM social_access WHERE account=? AND peer=?',account,target);
        this.run('DELETE FROM social_alias WHERE account=? AND peer=?',account,target);
        this.run('DELETE FROM social_people WHERE account=? AND peer=?',account,target);
        this.run('DELETE FROM plugin_grants WHERE account=? AND target=?',account,target);
      }else throw Error('invalid denial record');
      this.run('INSERT INTO revocation_applied VALUES(?)',id);
      this.changed(account);
    });
  }
  replay(){for(const item of this.log.prepare('SELECT * FROM deny ORDER BY rowid').iterate())this.apply(item)}
  clean(){
    const now=this.now();
    for(const item of this.all('SELECT id,account FROM social_facts WHERE expires<=?',now))this.deny('fact',item.account,item.id);
    this.run('DELETE FROM handoff WHERE until<=?',now);
    for(const table of ['message_ledger','delivery_ledger'])this.run('DELETE FROM '+table+' WHERE stamp<?',now-86400000*7);
    this.run('DELETE FROM social_audit WHERE at<?',now-86400000*30);
    this.run('DELETE FROM usage_ledger WHERE day<?',utcDay(now-86400000*30));
  }
}
