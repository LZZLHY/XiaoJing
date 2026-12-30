import {hex,uid,line,hash,requireRule} from './store.mjs';
const titles=['活动','约定','称呼','偏好','规则','公告'];
const days=86400000;
const score=(q,s)=>[...new Set([...q])].filter(c=>s.includes(c)).length;
export class Circles{
  constructor(store){this.s=store;this.drafts=new Map()}
  fetch(account,id){
    requireRule(hex(account)&&hex(id,32));
    const row=this.s.one('SELECT * FROM social_circles WHERE id=? AND account=?',id,account);
    requireRule(row,'该社交圈已停用或不存在');return row;
  }
  create(account,label){
    requireRule(hex(account),'微信账号未连接');
    const id=uid();
    requireRule(this.s.one('SELECT count(*) AS n FROM social_circles WHERE account=?',account).n<100,'社交圈数量已达上限');
    this.s.run('INSERT INTO social_circles VALUES(?,?,?,?,1)',account,id,line(label,40),this.s.now());
    this.s.changed(account);return id;
  }
  members(id){return this.s.all('SELECT kind,target,epoch,created FROM social_members WHERE circle=? ORDER BY created',id)}
  change(account,id,kind,target,join,{ownerTarget}={}){
    this.fetch(account,id);
    requireRule(['person','room'].includes(kind)&&hex(target));
    if(join&&kind==='person'&&target!==ownerTarget){
      requireRule(this.s.one('SELECT person FROM social_people WHERE account=? AND peer=?',account,target),'请先从已核验的好友中选择成员');
    }
    const existing=this.s.one('SELECT epoch FROM social_members WHERE circle=? AND kind=? AND target=?',id,kind,target);
    if(!!existing===join)return;
    this.s.tx(()=>{
      if(join){
        requireRule(this.members(id).length<400,'成员数量已达上限');
        this.s.run('INSERT INTO social_members VALUES(?,?,?,?,?)',id,kind,target,uid(),this.s.now());
      }else this.s.deny('membership',account,existing.epoch);
      this.s.run('UPDATE social_circles SET version=version+1 WHERE id=?',id);
      this.s.changed(account);
    });
  }
  list(account,actor='owner'){
    return this.s.all('SELECT id,label,version,created FROM social_circles WHERE account=? ORDER BY created',account).flatMap(c=>{
      const bindings=this.members(c.id);
      if(actor!=='owner'&&!bindings.some(b=>b.kind==='person'&&b.target===actor))return [];
      return [{...c,...(actor==='owner'?{bindings:bindings.map(({kind,target})=>({kind,target}))}:{})}];
    });
  }
  preview(account,author,input){
    const {circle,members=false,future=false,groups=[],topic,days:ttl}=input;
    const c=this.fetch(account,circle);
    const links=this.members(circle),people=links.filter(x=>x.kind==='person');
    requireRule(author==='owner'||people.some(x=>x.target===author));
    requireRule(titles.includes(topic)&&Number.isInteger(ttl)&&ttl>=1&&ttl<=365,'请选择条目类型和 1 至 365 天有效期');
    requireRule(typeof members==='boolean'&&typeof future==='boolean'&&(!future||members));
    requireRule(Array.isArray(groups)&&groups.length<=60&&groups.every(x=>hex(x)),'请核对群范围');
    requireRule(author==='owner'||!groups.length,'成员发布仅限自己的圈内偏好或称呼');
    if(author!=='owner')requireRule(['偏好','称呼'].includes(topic));
    const rooms=links.filter(x=>x.kind==='room'&&groups.includes(x.target));
    requireRule(new Set(groups).size===rooms.length,'仅允许发送到已关联且明确选中的群聊');
    requireRule((members&&people.length>0)||rooms.length,'请选择至少一个有效受众');
    const body=line(input.body,280);
    requireRule(!/https?:\/\/|wxid_|[\d -]{9,}/i.test(body),'请移除链接、微信号或联系方式');
    const audience={people:members?people.map(x=>x.epoch):[],future,rooms:rooms.map(x=>x.epoch)};
    const record={id:uid(),account,author,circle,topic,body,audience,version:c.version,revision:this.s.revision(account),
      source:author==='owner'?'owner-reviewed':'self-declared',purpose:'circle-chat',expires:this.s.now()+ttl*days};
    this.sweep();
    requireRule(this.drafts.size<180,'待确认的发布过多，请稍后重试');
    const token=uid();this.drafts.set(token,{record,until:this.s.now()+300000});
    return {token,label:c.label,topic,body,people:audience.people.length,future,groups,expires:record.expires,
      warning:rooms.length?'所选群的所有成员都可能看到此条目，包括日后加入者。':'只在已授权成员自己的助手内使用。'};
  }
  publish(account,author,token){
    const draft=this.drafts.get(token);
    requireRule(draft?.record.account===account&&draft.record.author===author);
    this.drafts.delete(token);
    const r=draft.record,s=this.s;
    requireRule(draft.until>s.now()&&this.fetch(account,r.circle).version===r.version&&r.revision===s.revision(account),'受众已变更或预览过期，请重新核对');
    requireRule(s.one('SELECT count(*) AS n FROM social_facts WHERE circle=?',r.circle).n<200,'圈内资料已满，请先撤回不再使用的条目');
    s.run('INSERT INTO social_facts VALUES(?,?,?,?,?,?,?,?,?,?,?,1)',r.id,account,r.circle,author,r.topic,r.body,JSON.stringify(r.audience),r.source,r.purpose,s.now(),r.expires);
    s.changed(account);s.audit('publication',r.id,'active');return r.id;
  }
  withdraw(account,author,id){
    requireRule(hex(id,32));
    const row=this.s.one('SELECT author FROM social_facts WHERE id=? AND account=?',id,account);
    requireRule(row&&(row.author===author||author==='owner'),'你不能撤回该条目');
    this.s.deny('fact',account,id);this.s.audit('publication',id,'withdrawn');
  }
  close(account,id){this.fetch(account,id);this.s.deny('circle',account,id)}
  records(account,author){
    return this.s.all('SELECT id,circle,topic,body,author,expires,created,audience FROM social_facts WHERE account=? AND expires>? ORDER BY created DESC LIMIT 1000',account,this.s.now())
      .filter(x=>x.author===author||author==='owner').map(x=>{
        const a=JSON.parse(x.audience);
        return {id:x.id,circle:x.circle,topic:x.topic,expires:x.expires,created:x.created,body:x.author===author?x.body:'成员自主分享 · 正文仅授权成员可见',own:x.author===author,people:a.people.length,groups:a.rooms.length,future:a.future};
      });
  }
  recall(account,kind,target,query=''){
    const s=this.s;
    requireRule(hex(account)&&['person','room'].includes(kind)&&hex(target));
    const rows=s.all("SELECT f.id,f.circle,c.label,f.topic,f.body,f.expires,f.audience,f.created,m.epoch FROM social_facts f JOIN social_circles c ON c.id=f.circle AND c.account=f.account JOIN social_members m ON m.circle=f.circle WHERE f.account=? AND f.purpose='circle-chat' AND f.expires>? AND m.kind=? AND m.target=? ORDER BY f.created DESC",account,s.now(),kind,target);
    // A person being present in a room never makes their private items public.
    const visible=rows.filter(r=>{
      const a=JSON.parse(r.audience);
      return kind==='room'?a.rooms.includes(r.epoch):a.future||a.people.includes(r.epoch);
    });
    const selected=visible.sort((a,b)=>score(query,b.body)-score(query,a.body)).slice(0,8);
    return {revision:s.revision(account),expires:Math.min(...selected.map(x=>x.expires),Number.MAX_SAFE_INTEGER),
      entries:selected.map(r=>({社交圈:r.label,类别:r.topic,公开条目:r.body})),fingerprint:hash(selected.map(r=>r.id))};
  }
  fresh(account,receipt){return !receipt||this.s.revision(account)===receipt.revision&&this.s.now()<receipt.expires}
  sweep(){for(const [key,d] of this.drafts)if(d.until<=this.s.now())this.drafts.delete(key)}
}
