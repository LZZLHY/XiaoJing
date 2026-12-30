import os from 'node:os';
import fs from 'node:fs';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {privateText} from './journal.mjs';

const safe=(owner)=>createHash('sha256').update('xiaojing-file:'+owner).digest('hex');
const label=s=>String(s||'').normalize('NFKC').replace(/[\\/:*?"<>|\x00-\x1f\u202a-\u202e]/g,'').trim().replace(/^\.+/,'').slice(0,60).trim();
const size=bytes=>Math.round(bytes/1024/1024/1024*100)/100;
export function metrics(root='/desk'){
  const disk=fs.statfsSync(root);
  return {时间:new Date().toISOString(),运行小时:Math.floor(os.uptime()/360)/10,
    处理器核数:os.cpus().length,平均负载_1_5_15分钟:os.loadavg().map(n=>Number(n.toFixed(2))),
    内存总量GiB:size(os.totalmem()),系统空闲内存GiB:size(os.freemem()),所在磁盘总量GiB:size(disk.blocks*disk.bsize),
    所在磁盘可用GiB:size(disk.bavail*disk.bsize),面板进程内存MiB:Math.round(process.memoryUsage().rss/1048576)};
}
export class Desk{
  constructor(store,root='/desk'){this.st=store;this.root=root;}
  key(owner){return 'work-files:'+owner}
  list(owner){return this.st.get(this.key(owner),[])}
  resolve(owner,id){
    if(!/^[0-9a-f]{32}$/.test(id))throw Error('文件编号无效');
    const directory=path.join(this.root,safe(owner));
    const checked=d=>{const s=fs.lstatSync(d);if(!s.isDirectory()||s.isSymbolicLink())throw Error('工作目录不可用')};
    checked(this.root);if(!fs.existsSync(directory))fs.mkdirSync(directory,{mode:0o700});checked(directory);
    return path.join(directory,id+'.md');
  }
  add(owner,title,content){
    const name=label(title);
    if(!name||typeof content!=='string'||!content.trim()||content.length>12000||privateText(name+' '+content))throw Error('内容为空、过长或可能含敏感数据');
    const entries=this.list(owner),data=Buffer.from(content.trim()+'\n','utf8');
    const id=createHash('sha256').update(name+'\n').update(data).digest('hex').slice(0,32);
    const existing=entries.find(x=>x.id===id);if(existing)return existing;
    if(entries.length>=200)throw Error('工作区已有 200 个文件，请先整理');
    const target=this.resolve(owner,id);
    const record={id,title:name,filename:name.replace(/\.md$/i,'')+'.md',bytes:data.length,created:Date.now()};
    try{fs.writeFileSync(target,data,{flag:'wx',mode:0o600});}
    catch(e){
      if(e.code!=='EEXIST')throw e;
      const stat=fs.lstatSync(target);
      if(!stat.isFile()||stat.size!==data.length||!fs.readFileSync(target).equals(data))throw Error('已有同名文件，请换一个标题');
    }
    this.st.set(this.key(owner),[record,...entries]);return record;
  }
  read(owner,id){
    const item=this.list(owner).find(x=>x.id===id);
    if(!item)throw Error('找不到这个文件');
    const target=this.resolve(owner,id);
    const fd=fs.openSync(target,fs.constants.O_RDONLY|(fs.constants.O_NOFOLLOW||0));
    try{
      const stat=fs.fstatSync(fd);
      if(!stat.isFile()||stat.size!==item.bytes||stat.size>50000)throw Error('文件校验失败');
      const bytes=fs.readFileSync(fd);
      const hash=createHash('sha256').update(item.title+'\n').update(bytes).digest('hex').slice(0,32);
      if(hash!==item.id)throw Error('文件内容不一致');
      return {...item,bytes};
    }finally{fs.closeSync(fd)}
  }
  drop(owner,id){
    const entries=this.list(owner);if(!entries.some(x=>x.id===id))throw Error('文件不存在');
    const target=this.resolve(owner,id);if(fs.existsSync(target))fs.unlinkSync(target);
    this.st.set(this.key(owner),entries.filter(x=>x.id!==id));
  }
}
export function calculate(expression){
  if(typeof expression!=='string'||expression.length>160)throw Error('算式过长');
  const s=expression.replace(/×/g,'*').replace(/÷/g,'/').replace(/（/g,'(').replace(/）/g,')').replace(/[\t ]/g,'');
  if(!/^[\d.+\-*/()%]+$/.test(s))throw Error('请使用数字、括号和四则运算');
  let i=0;
  const number=()=>{
    let sign=1;
    while(s[i]==='+'||s[i]==='-'){if(s[i++]==='-')sign*=-1;}
    let v;
    if(s[i]==='('){i++;v=sum();if(s[i++]!==')')throw Error('括号不匹配');}
    else{
      const token=s.slice(i).match(/^(?:\d+(?:\.\d*)?|\.\d+)/)?.[0];
      if(!token||token.length>25)throw Error('数值格式无效');
      v=Number(token);i+=token.length;
    }
    if(s[i]==='%'){i++;v/=100;}
    return sign*v;
  };
  const product=()=>{let a=number();while(s[i]==='*'||s[i]==='/'){const op=s[i++],b=number();a=op==='*'?a*b:a/b;}return a};
  const sum=()=>{let a=product();while(s[i]==='+'||s[i]==='-'){const op=s[i++],b=product();a=op==='+'?a+b:a-b;}return a};
  const value=sum();
  if(i!==s.length||!Number.isFinite(value)||Math.abs(value)>Number.MAX_SAFE_INTEGER)throw Error('算式无效或超出精度');
  return {expression,result:Number(value.toPrecision(14))};
}
