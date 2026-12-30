import fs from 'node:fs';
import http from 'node:http';
import {call} from '../core/rpc.mjs';
const root=new URL(process.env.PORTAL_ORIGIN||'http://127.0.0.2:18329');
if(root.origin!=='http://127.0.0.2:18329'&&(root.protocol!=='https:'||root.pathname!=='/'||root.username||root.password||root.search||root.hash))throw Error('invalid portal origin');
const pages=new Map([['/',['index.html','text/html']],['/style.css',['style.css','text/css']],['/client.js',['client.js','text/javascript']],['/whale.svg',['whale.svg','image/svg+xml']]]);
const operations=new Set(['login','logout','overview','role','preferences','memory','record','document','submit','cancel','turn','preview','publish','withdraw','export','erase','pause']);
const name=root.protocol==='https:'?'__Host-xj_member':'xj_local_member';
const cookie=(session,age)=>name+'='+session+'; Path=/; HttpOnly; SameSite=Strict; Max-Age='+age+(root.protocol==='https:'?'; Secure':'');
const respond=(r,status,body)=>{r.writeHead(status,{'content-type':'application/json; charset=utf-8'});r.end(JSON.stringify(body))};
let windowAt=Date.now(),tries=0;
const app=http.createServer(async(req,res)=>{
  res.setHeader('cache-control','no-store');res.setHeader('referrer-policy','no-referrer');res.setHeader('x-frame-options','DENY');
  res.setHeader('x-content-type-options','nosniff');res.setHeader('cross-origin-resource-policy','same-origin');
  res.setHeader('content-security-policy',"default-src 'none'; img-src 'self'; script-src 'self'; style-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'");
  if(req.headers.host!==root.host||req.headers.origin&&req.headers.origin!==root.origin)return respond(res,403,{});
  if(req.method==='GET'&&pages.has(req.url)){
    const [file,mime]=pages.get(req.url);res.setHeader('content-type',mime+';charset=utf-8');
    return res.end(fs.readFileSync(new URL(file,import.meta.url)));
  }
  const op=req.url.match(/^\/member\/([a-z-]+)$/)?.[1];
  if(!operations.has(op)||req.method!=='POST')return respond(res,404,{});
  if(req.headers.origin!==root.origin||req.headers['x-xj-member']!=='1'||req.headers['content-type']!=='application/json')return respond(res,403,{});
  const session=(req.headers.cookie||'').split(';').map(v=>v.trim()).find(x=>x.startsWith(name+'='))?.slice(name.length+1);
  if(op!=='login'&&!/^[a-f0-9]{64}$/.test(session||''))return respond(res,401,{error:'请使用微信中获取的一次性登录码。'});
  if(op==='login'){
    if(Date.now()-windowAt>=60000){windowAt=Date.now();tries=0}
    if(++tries>60)return respond(res,429,{error:'登录尝试较多，请稍后重试。'});
  }
  try{
    let raw='';req.setEncoding('utf8');
    for await(const chunk of req){raw+=chunk;if(raw.length>26000)return respond(res,413,{})}
    const input=JSON.parse(raw||'{}');
    if(!input||typeof input!=='object'||Array.isArray(input))throw Error('无效的请求');
    const result=await call('/portal/portal.sock',op,{...input,session},220000);
    if(op==='login'){
      if(!/^[a-f0-9]{64}$/.test(result.session))throw Error('登录未完成');
      res.setHeader('set-cookie',cookie(result.session,1800));return respond(res,200,{ok:true});
    }
    if(op==='logout'||op==='erase'||result.logout)res.setHeader('set-cookie',cookie('',0));
    return respond(res,200,result);
  }catch(e){const status=op==='login'||/登录已失效/.test(e.message)?401:400;return respond(res,status,{error:/^[\u4e00-\u9fff]/.test(e.message)?e.message:'暂时无法访问个人工作台。'})}
});
app.requestTimeout=30000;app.on('clientError',(_e,s)=>s.destroy());
app.listen(8080,'0.0.0.0');
