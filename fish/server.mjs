import http from 'node:http';
import fs from 'node:fs';
import {Sessions,guard,forward,socketUpgrade} from './gateway.mjs';
import {validFace} from './faces.mjs';
import {control} from './panel-proxy.mjs';
process.umask(0o077);
const sessions=new Sessions();
const files=new Map([['/pond/',['index.html','text/html']],['/pond/app.js',['app.js','text/javascript']],['/pond/app.css',['app.css','text/css']],['/pond/whale.svg',['whale.svg','image/svg+xml']]]);
files.set('/pond/groups.js',['groups.js','text/javascript']);
files.set('/pond/groups.css',['groups.css','text/css']);
files.set('/pond/studio.js',['studio.js','text/javascript']);
files.set('/pond/studio.css',['studio.css','text/css']);
files.set('/pond/jobs.js',['jobs.js','text/javascript']);
files.set('/pond/jobs.css',['jobs.css','text/css']);
files.set('/pond/wechat.js',['wechat.js','text/javascript']);
files.set('/pond/wechat.css',['wechat.css','text/css']);
files.set('/pond/social.js',['social.js','text/javascript']);
files.set('/pond/social.css',['social.css','text/css']);
const assets=new Map([...files].map(([url,[file,mime]])=>[url,{mime,data:fs.readFileSync('/app/public/'+file)}]));
const respond=(res,code,data)=>{res.writeHead(code,{'content-type':'application/json; charset=utf-8'});res.end(JSON.stringify(data))};
const redirect=(res,path)=>{res.writeHead(303,{location:path,'cache-control':'no-store'});res.end()};
const admin=http.createServer(async(req,res)=>{
  if(req.method!=='POST')return respond(res,404,{});
  if(req.url==='/issue')return res.end(sessions.issue());
  if(req.url==='/health')return res.end('ok');

  if(req.url==='/status'||req.url==='/snapshot')return control(req,res,'/maintenance'+req.url);
  respond(res,404,{});
});
const server=http.createServer(async(req,res)=>{
  res.setHeader('Cache-Control','no-store');res.setHeader('Referrer-Policy','no-referrer');
  res.setHeader('X-Content-Type-Options','nosniff');res.setHeader('X-Frame-Options','DENY');
  if(!guard(req))return respond(res,403,{error:'请从本机的启动脚本打开面板'});
  const path=req.url.split('?')[0], session=sessions.lookup(req);
  if(path==='/pond')return redirect(res,'/pond/');
  if(path==='/pond/dsh'&&req.method==='GET')return session?forward(req,res,session,true):redirect(res,'/pond/');
  if(!path.startsWith('/pond/')){
    if(!session)return path==='/'?redirect(res,'/pond/'):respond(res,401,{error:'请先登录'});
    return forward(req,res,session);
  }
  res.setHeader('Content-Security-Policy',"default-src 'none'; img-src 'self' data:; script-src 'self'; style-src 'self'; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'");
  if(req.method==='GET'&&assets.has(path)){
    const f=assets.get(path);res.setHeader('content-type',f.mime+'; charset=utf-8');return res.end(f.data);
  }
  if(path.startsWith('/pond/faces/')&&req.method==='GET'&&session){
    const id=path.split('/').pop().replace(/\.png$/,'');
    if(!validFace(id))return respond(res,404,{});
    res.setHeader('Cache-Control','private,max-age=86400');
    res.setHeader('Content-Type','image/png');return res.end(fs.readFileSync('/app/stickers/preview/'+id+'.png'));
  }
  if(!path.startsWith('/pond/api/'))return respond(res,404,{});
  const op=path.slice(10);
  const ok=data=>respond(res,200,data);
  try{
    let b={};
    if(req.method==='POST'){
      if(req.headers['content-type']!=='application/json'||req.headers['x-pond']!=='1')return respond(res,403,{});
      let input='';req.setEncoding('utf8');
      for await(const part of req){input+=part;if(input.length>(op==='wx/submit'&&session?14400000:28000))return respond(res,413,{});}
      b=JSON.parse(input);if(!b||typeof b!=='object')return respond(res,400,{});
      if(op==='login'){
        const token=sessions.login(b.code);
        if(!token)return respond(res,401,{error:'登录码错误或已失效，请重新获取。'});
        res.setHeader('Set-Cookie',token);return ok({ok:true});
      }
    }
    if(!session)return respond(res,401,{error:'请重新登录'});

    if(op==='logout'&&req.method==='POST'){sessions.remove(session);res.setHeader('Set-Cookie','pond_session=; Path=/; Max-Age=0; HttpOnly; SameSite=Strict');return ok({});}
    if(!/^[a-z0-9-]+(?:\/[a-z0-9-]+)?$/.test(op)||!['GET','POST'].includes(req.method))return respond(res,404,{});
    return control(req,res,'/api/'+op,req.method==='POST'?JSON.stringify(b):'');
  }catch{respond(res,400,{error:'请求格式无效，请检查提交的内容。'});}
});
server.on('upgrade',(req,s,h)=>socketUpgrade(req,s,h,sessions));
server.on('clientError',(_e,s)=>s.destroy());
server.requestTimeout=30000;
admin.listen('/tmp/pond-admin.sock');
server.listen(8080,'0.0.0.0',()=>console.log('Private companion online'));

setInterval(()=>sessions.expire(),30000).unref();
function close(){server.close();admin.close();process.exit(0);}
process.on('SIGTERM',close);process.on('SIGINT',close);
