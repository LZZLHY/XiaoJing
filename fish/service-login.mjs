// Login to the isolated service DSH. No admin RPC, control database or owner Web
// socket is mounted here. localhost is intentionally separate from 127.0.0.1.
import http from 'node:http';
import {Sessions,guard,forward,socketUpgrade} from './gateway.mjs';
process.umask(0o077);
const sessions=new Sessions();
const send=(res,status,body,type='text/plain')=>{res.writeHead(status,{'content-type':type+';charset=utf-8','cache-control':'no-store'});res.end(body)};
const cli=http.createServer((req,res)=>{
  if(req.method==='POST'&&req.url==='/issue')return res.end(sessions.issue());
  if(req.method==='POST'&&req.url==='/health')return res.end('ok');
  send(res,404,'');
});
const entry='<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>好友服务 · 独立模型登录</title><style>body{max-width:480px;padding:10vh 5vw;margin:auto;font:16px/1.7 system-ui;background:#f2f8f7;color:#163c40}form{background:white;border:1px solid #c9dddc;padding:24px;border-radius:20px}input,button{font:inherit;padding:10px;border:1px solid #6d9c9a;border-radius:9px}button{background:#146765;color:white}small{display:block;margin-top:1rem}</style><form method="post" action="/service-console"><h2>好友服务的独立 DSH</h2><p>请使用单独授权的服务身份登录。这里不会继承号主的模型登录。</p><input name="code" placeholder="10 位一次性登录码" autocomplete="one-time-code" inputmode="numeric" maxlength="11" required> <button>进入 DSH</button><small>仅供号主配置模型，请勿把此页面交给好友。</small></form></html>';
const web=http.createServer(async(req,res)=>{
  res.setHeader('Referrer-Policy','no-referrer');res.setHeader('X-Frame-Options','DENY');
  res.setHeader('X-Content-Type-Options','nosniff');
  if(!guard(req))return send(res,403,'请通过专用 SSH 入口访问。');
  if(req.url==='/service-console'){
    res.setHeader('Content-Security-Policy',"default-src 'none'; form-action 'self'; style-src 'unsafe-inline'; frame-ancestors 'none'");
    if(req.method==='GET')return send(res,200,entry,'text/html');
    if(req.method!=='POST'||!req.headers['content-type']?.startsWith('application/x-www-form-urlencoded'))return send(res,403,'');
    let raw='';for await(const b of req){raw+=b;if(raw.length>80)return send(res,413,'')}
    const token=sessions.login(new URLSearchParams(raw).get('code')?.replace(/\s/g,''));
    if(!token)return send(res,401,'登录码错误或过期。请返回重新输入。');
    res.writeHead(303,{'set-cookie':token,location:'/service-open','cache-control':'no-store'});return res.end();
  }
  const session=sessions.lookup(req);
  if(!session)return send(res,401,'仅限已验证的服务配置会话。');
  return forward(req,res,session,req.url==='/service-open');
});
web.on('upgrade',(req,s,h)=>socketUpgrade(req,s,h,sessions));
web.on('clientError',(_e,s)=>s.destroy());
cli.listen('/tmp/pond-admin.sock');web.listen(8080,'0.0.0.0');
setInterval(()=>sessions.expire(),30000).unref();
