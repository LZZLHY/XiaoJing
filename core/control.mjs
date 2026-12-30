import http from 'node:http';
import fs from 'node:fs';
import {backup} from 'node:sqlite';
import {openStore} from '../fish/pond.mjs';
import {card,library,importCard} from '../fish/characters.mjs';
import {options,listTools,saveOptions} from '../fish/tools.mjs';
import {metrics} from '../fish/desk.mjs';
import {privateText} from '../fish/journal.mjs';
const groupReads=new Set(['status','list','pair']);
const groupWrites=new Set(['login','cancel','logout','pause','save','memories','forget','member-edit']);
const respond=(res,code,data)=>{res.writeHead(code,{'content-type':'application/json; charset=utf-8'});res.end(JSON.stringify(data))};

export async function serveControl(runtime,path='/panel/engine.sock'){
  const {db,wx,groups,jobs,ai,account,actions}=runtime;
  let previewing=false;
  const server=http.createServer(async(req,res)=>{
    const op=req.url.slice(5);
    const ok=data=>respond(res,200,data);
    res.setHeader('cache-control','no-store');
    try{
      if(req.method==='POST'&&req.url==='/maintenance/health')return ok({ok:!!db.db.prepare('SELECT 1').get()});
      if(req.method==='POST'&&req.url==='/maintenance/status')return ok(await runtime.status());
  if(req.method==='POST'&&req.url==='/maintenance/snapshot'){
    try{
      const path='/data/.snapshot';
      fs.rmSync(path,{force:true});
      await backup(db.db,path);
      const copy=openStore(path);
      try{
        for(const row of copy.db.prepare("SELECT k,v FROM kv WHERE k LIKE 'rooms:%'").all()){
          const map=JSON.parse(row.v);for(const p of Object.values(map)){p.enabled=false;p.changes=false;p.delegation=false}
          copy.set(row.k,map);
        }
        copy.db.exec("DELETE FROM kv WHERE k IN ('account','context','cursor') OR k LIKE 'group-cursor:%'; DELETE FROM seen; DELETE FROM message_ledger; DELETE FROM delivery_ledger; DELETE FROM handoff; DELETE FROM wechat_changes WHERE status IN ('pending','verifying','submitted'); DELETE FROM background_jobs WHERE status IN ('approval','queued','planning','collecting','writing','checking','review','sending'); UPDATE kv SET v=json_set(v,'$.enabled',json('false')) WHERE k LIKE 'direct-switch:%'; PRAGMA wal_checkpoint(TRUNCATE); VACUUM; PRAGMA wal_checkpoint(TRUNCATE);");
      }finally{copy.close();}
      return res.end('ok');
    }catch{return respond(res,500,{});}
  }

    if(!req.url.startsWith('/api/'))return respond(res,404,{});
    let b={};
    if(req.method==='POST'){
      let raw='';req.setEncoding('utf8');
      const max=op==='wx/submit'?14400000:28000;
      for await(const chunk of req){raw+=chunk;if(raw.length>max)return respond(res,413,{})}
      b=JSON.parse(raw||'{}');
      if(!b||typeof b!=='object'||Array.isArray(b))throw Error('无效请求');
    }
    if(op.startsWith('social/')){
      const fn=()=>runtime.social.admin(req.method,op.slice(7),b);
      return ok(await (req.method==='POST'?groups.serialized(fn):fn()));
    }
    if(op.startsWith('wx/'))return ok(await actions.panel(req.method,op.slice(3),b));
    if(op.startsWith('groups/')){
      const action=op.slice(7);
      if(!(req.method==='GET'&&groupReads.has(action)||req.method==='POST'&&groupWrites.has(action)))return respond(res,404,{});
      return ok(await groups.route(action,b));
    }
    const owner=wx.owner,journal=db.journal;
    if(req.method==='GET'){
      if(op==='status')return ok({dsh:await account(),wx:wx.summary(),groups:groups.summary(),social:runtime.social.stats(),core:{version:'20261230.4',extensions:runtime.reg.names()}});
      if(op==='settings')return ok({config:db.config(owner),memories:journal.facts(owner)});
      if(op==='roles')return ok(journal.personas(owner));
      if(op==='library')return ok(library.map(({id,title,summary})=>({id,title,summary})));
      if(op==='records')return ok(journal.snapshot(owner));
      if(op==='jobs')return ok(await jobs.dashboard(owner));
      if(op==='tools')return ok(listTools(db,owner));
      if(op==='desk'){
        const o=options(db,owner);
        return ok({files:o.files?ai.desk.list(owner):[],metrics:o.server?metrics(ai.desk.root):null,filesEnabled:o.files});
      }
      if(/^download\/[a-f0-9]{32}$/.test(op)){
        if(!options(db,owner).files)throw Error('文件工具已关闭');
        const file=ai.desk.read(owner,op.split('/')[1]);
        res.setHeader('Content-Type','application/octet-stream');
        res.setHeader('Content-Disposition',"attachment; filename=note.md; filename*=UTF-8''"+encodeURIComponent(file.filename));
        return res.end(file.bytes);
      }
      if(op==='pair'){
        const p=wx.pair;
        const image=p?.qr&&p.state==='pending'?await (await import('qrcode')).default.toDataURL(p.qr,{width:300,margin:3,errorCorrectionLevel:'M'}):'';
        return ok({wx:wx.summary(),image});
      }
    }else if(req.method==='POST'){

      if(op==='settings'){
        const old=db.config(owner);
        const cfg={...old};
        for(const k of ['automatic','proactive','at','idleHours','quietStart','quietEnd'])if(Object.hasOwn(b,k))cfg[k]=b[k];
        db.save(owner,cfg);return ok({});
      }
      if(op==='roles'){
        if(b.action==='import')return ok({card:importCard(b.value)});
        const v=journal.manageRole(owner,b);
        if(['apply','restore'].includes(b.action))ai.forgetContext(owner);
        return ok(v);
      }
      if(op==='records'){
        journal.change(owner,b);ai.forgetContext(owner);return ok(journal.snapshot(owner));
      }
      if(op==='jobs')return ok(jobs.panel(owner,b));
      if(op==='tools'){
        saveOptions(db,owner,b);ai.forgetContext(owner);return ok(listTools(db,owner));
      }
      if(op==='desk'){
        if(!options(db,owner).files)throw Error('文件工具已关闭');
        if(b.action==='write')return ok(ai.desk.add(owner,b.title,b.body));
        if(b.action==='drop'){ai.desk.drop(owner,b.id);return ok({});}
        if(b.action==='read')return ok({body:ai.desk.read(owner,b.id).bytes.toString('utf8')});
        throw Error('工作区操作无效');
      }
      if(op==='remember'){
        if(typeof b.text!=='string'||(b.id!==undefined&&!Number.isSafeInteger(b.id)))throw Error('数据无效');
        db.remember(owner,b.text,'manual',b.id);ai.forgetContext(owner);return ok({});
      }
      if(op==='forget'&&Number.isSafeInteger(b.id)){db.remove(owner,b.id);ai.forgetContext(owner);return ok({});}
      if(op==='connect'){await wx.startPair();return ok({});}
      if(op==='verify'){wx.verify(String(b.code));return ok({});}
      if(op==='cancel'){wx.pair?.abort.abort();wx.pair=null;return ok({});}
      if(op==='disconnect'){await wx.disconnect();return ok({});}
      if(op==='clear'){ai.forgetContext(owner);return ok({});}
      if(op==='test'){
        if(typeof b.text!=='string'||!b.text.trim()||b.text.length>1000)throw Error('请输入 1 至 1000 字');
        if(previewing)throw Error('请等上一条回复完成');
        previewing=true;
        try{
          if(privateText(b.text))throw Error('请先移除敏感信息');
          const cfg=db.config(owner);
          if(b.card){const p=card(b.card);cfg.character=p;cfg.name=p.name;cfg.persona=p.core;}
          const result=await ai.preview(cfg,b.text,'chat',Array.isArray(b.history)?b.history:[]);
          return ok(result);
        }finally{previewing=false;}
      }
    }
    respond(res,404,{});
  }catch(e){
    if(op.startsWith('groups/')){
      const specific={not_connected:'小号尚未在线，请刷新登录状态。',already_online:'群聊账号已在线，请刷新页面。',directory_unavailable:'微信正在同步群列表，请稍后刷新。',logout_unconfirmed:'退出结果未确认，请在手机的已登录设备中检查。',ENOENT:'群聊容器尚未就绪，请稍后刷新。',policy:'本群尚未获得授权。'};
      return respond(res,400,{error:specific[e.code]||(/^[\u4e00-\u9fff]/.test(e.message)?e.message:'群聊通道暂不可用，请刷新后再试。')});
    }
    const msg=e.message==='sign-in'?'请先登录 DeepSeek 账号':/^[\u4e00-\u9fff]/.test(e.message)?e.message:
      op==='test'?'模型暂不可用，请检查 DSH 登录状态和额度。':'操作未完成，请检查内容是否重复或稍后重试。';
    respond(res,400,{error:msg});
  }
});

  server.requestTimeout=45000;
  server.on('clientError',(_e,s)=>s.destroy());
  fs.rmSync(path,{force:true});
  await new Promise((resolve,reject)=>server.once('error',reject).listen(path,resolve));
  fs.chmodSync(path,0o600);
  return {close:async()=>{server.closeAllConnections();await new Promise(r=>server.close(r));}};
}
