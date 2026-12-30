import {hash,hex,uid,requireRule} from '../social/store.mjs';
import {publicUrl} from '../fish/net.mjs';
import {plugins as tools} from '../fish/tools.mjs';
const make=(name,label,roles,required,opts={})=>Object.freeze({
  name,label,roles,version:'1.0.0',api:1,dependencies:[],events:['message'],required,optional:[],
  data:'仅本次输入',network:[],daily:60,ui:'settings',migration:'retain',runtime:'first-party',...opts
});
export const manifests=Object.freeze([
  make('chat','独立模型对话',['person'],['service.infer'],{data:'本空间对话',daily:80}),
  make('memory','私人记忆与人物',['person'],['tenant.memory'],{data:'本人确认的资料'}),
  make('notes','笔记、待办和文档',['person'],['tenant.resources'],{data:'私人空间文件',ui:'documents'}),
  make('circles','圈内资料',['person'],['circle.visible'],{optional:['circle.publish'],data:'核准的圈内条目'}),
  make('common','时间和计算',['person'],['math.evaluate']),
  make('weather','天气预报',['person'],['net.weather'],{network:['geocoding-api.open-meteo.com','api.open-meteo.com'],daily:10}),
  make('research','公开检索',['person'],['net.search'],{network:['www.bing.com','zh.wikipedia.org','api.github.com','public-https'],daily:10}),
  make('jobs','后台任务',['person'],['service.plan','tenant.job'],{dependencies:['chat'],events:['message','job.poll','cancel'],data:'仅任务输入及结果',daily:4}),
  make('compute','限时沙箱计算',['person'],['sandbox.compute'],{dependencies:['jobs'],runtime:'guest-worker',network:[],daily:4}),
  make('stickers','本地表情',['person'],['reply.image'],{data:'情绪标签',daily:12}),
  make('gallery','外部表情图库',['owner','person','room'],['net.gallery','reply.image'],{network:['configured-origin'],data:'单个固定情绪编号',ui:'provider',daily:12}),
  make('turns','二十一点报数',['room'],['game.round','game.score'],{events:['message','timeout','appeal'],optional:['league.share'],data:'本局及积分',daily:180,ui:'rounds'})
]);
export const builtIn=tools.map(t=>make('private-'+t.id,t.label,['owner'],['owner.'+t.id],{data:t.access,ui:'tools',events:['tool.invoke']}));
const fingerprint=(p,opts)=>hash([p,p.network.includes('configured-origin')?opts.endpoint:'']);
export class Registry{
  constructor(s,list=manifests){
    this.s=s;this.list=new Map();this.onStop=()=>{};
    for(const p of list){
      requireRule(/^[a-z][a-z0-9_-]{1,32}$/.test(p.name)&&p.api===1&&!this.list.has(p.name)&&
        p.dependencies.every(k=>this.list.has(k))&&['first-party','guest-worker'].includes(p.runtime),'插件依赖或运行环境无效');
      this.list.set(p.name,p);
      const old=this.row(p.name);
      if(!old)s.run("INSERT INTO plugin_registry VALUES(?,?,?,?,1,'{}')",p.name,p.version,['gallery','turns'].includes(p.name)?'installed':'enabled',fingerprint(p,{}));
      else if(old.version!==p.version||old.fingerprint!==fingerprint(p,old.options)){
        s.deny('plugin-all','global',p.name,old.revision);
        s.run("UPDATE plugin_registry SET version=?,fingerprint=?,state='installed' WHERE name=?",p.version,fingerprint(p,old.options),p.name);
      }
    }
  }
  row(name){const r=this.s.one('SELECT * FROM plugin_registry WHERE name=?',name);return r?{...r,options:JSON.parse(r.options)}:null}
  panel(){
    return {items:[...this.list.values()].map(p=>({...p,...this.row(p.name),granted:this.s.one('SELECT count(*) AS n FROM plugin_grants WHERE name=?',p.name).n})),
      privateTools:builtIn,grants:this.s.all('SELECT name,account,kind,target FROM plugin_grants')};
  }
  configure(name,action,options={}){
    const p=this.list.get(name);requireRule(p&&['install','enable','suspend','uninstall','configure'].includes(action),'无效的插件操作');
    const old=this.row(name);
    if(action==='enable'){
      requireRule(old.state!=='removed'&&p.dependencies.every(d=>this.enabled(d)),'请先安装插件并启用依赖');
      if(name==='gallery')requireRule(old.options.endpoint,'请先配置图库地址');
      if(old.state==='enabled')return;
      this.s.run("UPDATE plugin_registry SET state='enabled',revision=revision+1 WHERE name=?",name);
    }else{
      let data=old.options;
      if(action==='configure'){
        requireRule(name==='gallery'&&old.state!=='removed');
        const u=publicUrl(options.endpoint);
        requireRule(!u.search&&!u.hash&&!options.endpoint.includes('?')&&!options.endpoint.includes('#'),'请使用不含参数或口令的 HTTPS 图库接口');
        data={endpoint:u.href};
      }
      if(action==='install')requireRule(old.state==='removed','插件已经安装');
      if(action==='uninstall')data={};
      this.s.deny('plugin-all','global',name,old.revision);
      this.s.run('UPDATE plugin_registry SET state=?,options=?,fingerprint=? WHERE name=?',
        action==='suspend'?'suspended':action==='uninstall'?'removed':'installed',JSON.stringify(data),fingerprint(p,data),name);
      this.onStop(name);
    }
    this.s.audit('plugin',name,action);
  }
  enabled(name){const p=this.list.get(name);return !!p&&this.row(name)?.state==='enabled'&&p.dependencies.every(x=>this.enabled(x))}
  assign(name,account,kind,target,on){
    const p=this.list.get(name);requireRule(p?.roles.includes(kind)&&hex(account)&&hex(target)&&typeof on==='boolean');
    const old=this.s.one('SELECT consent FROM plugin_grants WHERE name=? AND account=? AND kind=? AND target=?',name,account,kind,target);
    if(!on){
      if(old){this.s.deny('plugin',account,old.consent);this.onStop(name,{account,kind,target})}
      return;
    }
    requireRule(this.enabled(name),'该插件或依赖尚未启用');
    if(!old)this.s.run('INSERT INTO plugin_grants VALUES(?,?,?,?,?,?)',name,account,kind,target,this.row(name).revision,uid());
  }
  token(name,account,kind,target){
    const p=this.list.get(name);
    if(!p?.roles.includes(kind)||!this.enabled(name))return null;
    const row=this.row(name),record=this.s.one('SELECT consent,revision FROM plugin_grants WHERE name=? AND account=? AND kind=? AND target=?',name,account,kind,target);
    if(!record||record.revision!==row.revision)return null;
    const required=[...p.dependencies,...(name==='gallery'&&kind==='person'?['stickers']:[])];
    const parents=required.map(x=>this.token(x,account,kind,target));
    if(parents.some(x=>!x))return null;
    return hash([row.fingerprint,record.consent,...parents]);
  }
  granted(account,kind,target){
    return [...this.list.keys()].filter(name=>this.token(name,account,kind,target));
  }
  permit(name,account,kind,target){
    const token=this.token(name,account,kind,target),s=this.s;
    if(!token||!s.charge(hash([account,kind,target]),'plugin-'+name,this.list.get(name).daily))return null;
    return {token,options:this.row(name).options,valid:()=>token===this.token(name,account,kind,target)};
  }
  replacePerson(account,peer,names){
    requireRule(Array.isArray(names)&&new Set(names).size===names.length&&names.every(n=>this.list.get(n)?.roles.includes('person')&&this.enabled(n)&&this.list.get(n).dependencies.every(x=>names.includes(x))),'请检查插件选择和所需的依赖');
    requireRule(!names.includes('gallery')||names.includes('stickers'),'外部图库需要本地表情作为后备');
    this.s.tx(()=>{
      for(const p of this.list.values())if(p.roles.includes('person'))this.assign(p.name,account,'person',peer,names.includes(p.name));
    });
  }
}
