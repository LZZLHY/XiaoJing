import {uid,hash,hex,requireRule} from '../social/store.mjs';
const rule='轮到你时回复「报数 1」「报数 2」或「报数 3」，先到 21 的玩家获胜。每人每局可用一次「报数 加速」前进 4 格。';
const parse=s=>JSON.parse(s);
export class Turns{
  constructor(registry){
    this.r=registry;this.s=registry.s;
    this.s.db.exec("CREATE TABLE IF NOT EXISTS turn_rooms(account TEXT,room TEXT,circle TEXT,PRIMARY KEY(account,room));"+
      "CREATE TABLE IF NOT EXISTS turn_rounds(scope TEXT PRIMARY KEY,account TEXT,room TEXT,circle TEXT,stamp INTEGER,data TEXT);"+
      "CREATE TABLE IF NOT EXISTS turn_scores(scope TEXT,round TEXT,player TEXT,points INTEGER,stamp INTEGER,PRIMARY KEY(scope,round));"+
      "CREATE TABLE IF NOT EXISTS turn_events(account TEXT,event TEXT,stamp INTEGER,result TEXT,PRIMARY KEY(account,event));"+
      "CREATE TABLE IF NOT EXISTS turn_appeals(id TEXT PRIMARY KEY,scope TEXT,round TEXT,player TEXT,stamp INTEGER,status TEXT)");
  }
  bind(account,room,circle=''){
    requireRule(this.r.token('turns',account,'room',room));
    if(circle)requireRule(hex(circle,32)&&this.linked(account,room,circle),'请先把群加入联赛社交圈');
    this.cancel({account,target:room});
    this.s.run('INSERT OR REPLACE INTO turn_rooms VALUES(?,?,?)',account,room,circle);
  }
  linked(account,room,circle){
    return !!this.s.one("SELECT 1 FROM social_members m JOIN social_circles c ON c.id=m.circle WHERE m.kind='room' AND m.target=? AND m.circle=? AND c.account=?",room,circle,account);
  }
  route(account,room,actor,member){
    const circle=this.s.one('SELECT circle FROM turn_rooms WHERE account=? AND room=?',account,room)?.circle||'';
    if(circle&&(!this.linked(account,room,circle)||!hex(actor)||!this.s.one("SELECT 1 FROM social_members WHERE circle=? AND kind='person' AND target=?",circle,actor)))return null;
    return {circle,scope:hash([account,circle?'circle':'room',circle||room]),player:hash(['turns',account,circle||room,circle?actor:member])};
  }
  event(account,e,text){
    const cmd=text.match(/^报数(?:\s+(开局|加入|开始|进度|规则|积分|结束|申诉|加速|[123]))?$/);
    if(!cmd)return null;
    if(![account,e.room,e.id,e.member].every(x=>hex(x)))return '无法确定本局身份。';
    const {s}=this;
    return s.tx(()=>{
      if(!this.r.token('turns',account,'room',e.room))return '这个群没有开启报数游戏。';
      const place=this.route(account,e.room,e.actor,e.member);
      if(!place)return '这场联赛只接受已确认的圈内玩家。';
      const old=s.one('SELECT result FROM turn_events WHERE account=? AND event=?',account,e.id);
      if(old)return old.result;
      if(!this.r.permit('turns',account,'room',e.room))return '本群今天的游戏次数已用完。';
      const result=this.apply(account,e.room,place,cmd[1]||'规则');
      s.run('INSERT INTO turn_events VALUES(?,?,?,?)',account,e.id,s.now(),result);
      return result;
    });
  }
  apply(account,room,{scope,circle,player},cmd){
    const s=this.s;
    if(cmd==='规则')return '「报数 开局」后请其他玩家发「报数 加入」，发起人发「报数 开始」。'+rule;
    if(cmd==='积分'){
      const n=s.one('SELECT COALESCE(sum(points),0) AS n FROM turn_scores WHERE scope=? AND player=?',scope,player).n;
      return (circle?'本圈联赛':'本群')+' · 你的累计积分为 '+n+'。';
    }
    const row=s.one('SELECT * FROM turn_rounds WHERE scope=?',scope);
    let run=row?parse(row.data):null;
    if(run&&s.now()>=run.until)run.state='timeout';
    const save=()=>s.run('INSERT OR REPLACE INTO turn_rounds VALUES(?,?,?,?,?,?)',scope,account,row&&row.data&&parse(row.data).id===run.id?row.room:room,circle,s.now(),JSON.stringify(run));
    const live=run&&['joining','playing'].includes(run.state);
    if(cmd==='开局'){
      if(live)return '已有一局正在进行，请发「报数 进度」。';
      run={id:uid(),state:'joining',players:[player],total:0,turn:0,special:[],until:s.now()+300000};save();
      return (circle?'圈内联赛':'本群游戏')+' · 你是 1 号玩家。5 分钟内可发「报数 加入」，满 2 人后由你发「报数 开始」。';
    }
    if(cmd==='申诉'&&run?.state==='finished'&&run.players.includes(player)){
      const id=hash([scope,run.id,player]);
      s.run("INSERT OR IGNORE INTO turn_appeals VALUES(?,?,?,?,?,'open')",id,scope,run.id,player,s.now());
      return '已登记本局申诉，站主可以在游戏记录中复核。';
    }
    if(!live)return '当前没有进行中的游戏。可以发「报数 开局」。';
    const index=run.players.indexOf(player);
    if(cmd==='进度')return '本局共 '+run.players.length+' 人，'+(run.state==='joining'?'正在等人加入。':'已到 '+run.total+'，轮到 '+(run.turn+1)+' 号。')+(index>=0?'你是 '+(index+1)+' 号。':'');
    if(cmd==='结束'&&index===0){run.state='cancelled';save();return '本局已由发起人结束，不计分。'}
    if(cmd==='加入'){
      if(index>=0)return '你已经是 '+(index+1)+' 号玩家。';
      if(run.state!=='joining'||run.players.length>=8)return '本局已停止加入。';
      run.players.push(player);save();return '加入成功，你是 '+run.players.length+' 号玩家。';
    }
    if(cmd==='开始'){
      if(index!==0||run.state!=='joining'||run.players.length<2)return '需至少两名玩家，且只能由发起人开始。';
      run.state='playing';run.until=s.now()+600000;save();return '开局，从 0 开始，轮到 1 号。'+rule;
    }
    if(run.state!=='playing'||index!==run.turn||!['1','2','3','加速'].includes(cmd))return '还没轮到你。发「报数 进度」查看当前状态。';
    const add=cmd==='加速'?4:Number(cmd);
    if(add===4&&run.special.includes(player))return '本局已经使用过加速。';
    if(run.total+add>21)return '不能超过 21，请换一个数字。';
    if(add===4)run.special.push(player);
    run.total+=add;run.turn=(run.turn+1)%run.players.length;run.until=s.now()+600000;
    if(run.total===21){
      run.state='finished';run.winner=index+1;
      s.run('INSERT OR IGNORE INTO turn_scores VALUES(?,?,?,?,?)',scope,run.id,player,1,s.now());save();
      return '本局结算 · '+(index+1)+' 号率先到 21，获得 1 积分。若有疑问请发「报数 申诉」。';
    }
    save();return '已到 '+run.total+'，轮到 '+(run.turn+1)+' 号。';
  }
  cancel({account,target}={}){
    for(const row of this.s.all('SELECT * FROM turn_rounds')){
      if(account&&row.account!==account)continue;
      if(target&&row.room!==target&&(!row.circle||!this.linked(row.account,target,row.circle)))continue;
      const data=parse(row.data);
      if(['playing','joining'].includes(data.state)){data.state='cancelled';this.s.run('UPDATE turn_rounds SET data=? WHERE scope=?',JSON.stringify(data),row.scope)}
    }
  }
  expire(){
    const now=this.s.now();
    this.s.run("UPDATE turn_rounds SET data=json_set(data,'$.state','timeout') WHERE json_extract(data,'$.state') IN ('joining','playing') AND json_extract(data,'$.until')<=?",now);
    this.s.run('DELETE FROM turn_events WHERE stamp<?',now-7*86400000);
  }
  dashboard(account){
    this.expire();
    return {rounds:this.s.all('SELECT * FROM turn_rounds WHERE account=? ORDER BY stamp DESC',account).map(r=>{
      const d=parse(r.data);return {room:r.room,circle:r.circle,state:d.state,count:d.players.length,total:d.total,winner:d.winner,at:r.stamp};
    }),appeals:this.s.all("SELECT a.id,r.room,a.stamp,a.status FROM turn_appeals a JOIN turn_rounds r ON a.scope=r.scope WHERE r.account=? ORDER BY a.stamp DESC LIMIT 50",account),
    bindings:this.s.all('SELECT room,circle FROM turn_rooms WHERE account=?',account)};
  }
  resolve(account,id){
    requireRule(this.s.run("UPDATE turn_appeals SET status='reviewed' WHERE id=? AND status='open' AND scope IN (SELECT scope FROM turn_rounds WHERE account=?)",id,account).changes===1);
  }
  erase(account){
    this.s.tx(()=>{
      for(const t of ['turn_scores','turn_appeals'])this.s.run('DELETE FROM '+t+' WHERE scope IN (SELECT scope FROM turn_rounds WHERE account=?)',account);
      for(const t of ['turn_rooms','turn_rounds','turn_events'])this.s.run('DELETE FROM '+t+' WHERE account=?',account);
    });
  }
}
