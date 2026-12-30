import http from 'node:http';
import fs from 'node:fs';
import { randomBytes, randomInt, timingSafeEqual } from 'node:crypto';

const service=process.env.FISH_SERVICE_LOGIN==='1';
const authority=service?'localhost:18330':'127.0.0.1:18327';
const host='127.0.0.1:18327';
export const origin='http://'+authority;
const cookie=service?'fish_service_console':'pond_session';
export function guard(req){
  return req.headers.host===authority && /^\/(?!\/)/.test(req.url) &&
    (!req.headers.origin||req.headers.origin===origin) &&
    (req.method==='GET'||req.method==='HEAD'||req.headers.origin===origin);
}
const digestEqual=(a,b)=>a.length===b.length&&timingSafeEqual(Buffer.from(a),Buffer.from(b));
export class Sessions{
  constructor(){this.items=new Map();this.pending=null}
  issue(){
    const code=randomInt(0,10000000000).toString().padStart(10,'0');
    this.pending={code,expires:Date.now()+5*60000,tries:0};return code;
  }
  login(input,now=Date.now()){
    const v=this.pending;
    if(!v||now>=v.expires||v.tries>=5)return;
    v.tries++;
    if(typeof input!=='string'||!/^\d{10}$/.test(input)||!digestEqual(input,v.code))return;
    this.pending=null;
    const session=randomBytes(32).toString('hex');
    this.items.set(session,{expires:now+8*3600000,streams:new Set()});
    return cookie+'='+session+'; Path=/; HttpOnly; SameSite=Lax; Max-Age=28800';
  }
  lookup(req){
    const k=(req.headers.cookie??'').split(';').map(s=>s.trim()).find(s=>s.startsWith(cookie+'='))?.slice(cookie.length+1);
    const record=this.items.get(k);
    if(!record)return;
    if(Date.now()>=record.expires){this.remove(record);return;}
    return record;
  }
  remove(record){
    for(const [k,v] of this.items)if(v===record){this.items.delete(k);for(const s of record.streams)s.destroy();}
  }
  expire(){for(const v of this.items.values())if(v.expires<=Date.now())this.remove(v);}
}
export const model=data=>modelCall('/link/model.sock',data);
export const serviceModel=data=>modelCall('/service-link/model.sock',data);
export function modelCall(socketPath,data){
  return new Promise((resolve,reject)=>{
    const req=http.request({socketPath,path:'/',method:'POST',timeout:data.action==='status'?13500:95000},res=>{
      let body='';res.setEncoding('utf8');res.on('data',d=>body+=d);res.on('error',reject);
      res.on('end',()=>{try{const result=JSON.parse(body);if(result.error)reject(Error(result.error));else resolve(result);}catch{reject(Error('model'));}});
    });
    req.on('error',reject);req.on('timeout',()=>req.destroy(Error('timeout')));req.end(JSON.stringify(data.agent?{...data.agent,tools:data.tools}:data));
  });
}
function upstreamHeaders(req){
  const h={...req.headers,host};
  if(h.origin)h.origin='http://'+host;
  if(h.referer)h.referer='http://'+host+'/';
  h.cookie=(h.cookie||'').split(';').map(t=>t.trim()).filter(t=>t.startsWith('dsh-auth-')).join('; ');
  for(const k of Object.keys(h))if(k==='forwarded'||k.startsWith('x-forwarded')||k==='proxy-authorization')delete h[k];
  return h;
}
export function forward(req,res,session,launch=false){
  const notReady=()=>{if(!res.headersSent)res.writeHead(503,{'Content-Type':'text/plain;charset=utf-8'});res.end('DSH 正在启动，请稍后重新打开。');};
  let url=req.url;
  if(launch){
    try{url='/?token='+encodeURIComponent(fs.readFileSync('/web/entry','utf8').trim());}
    catch{return notReady();}
  }
  const proxy=http.request({socketPath:'/web/web.sock',path:url,headers:upstreamHeaders(req),method:req.method},up=>{
    const headers={...up.headers};
    if(headers['set-cookie'])headers['set-cookie']=headers['set-cookie'].filter(x=>x.startsWith('dsh-auth-'));
    if(launch&&headers.location)headers.location='/';
    headers['referrer-policy']='no-referrer';
    if(launch||headers['set-cookie'])headers['cache-control']='no-store';
    res.writeHead(up.statusCode,headers);up.pipe(res);
  });
  proxy.on('error',notReady);
  session.streams.add(proxy);
  res.on('close',()=>{session.streams.delete(proxy);proxy.destroy();});
  req.pipe(proxy);
}
export function socketUpgrade(req,socket,head,sessions){
  const session=sessions.lookup(req);
  if(!session||!guard(req)||req.headers.origin!==origin||req.headers.upgrade?.toLowerCase()!=='websocket'||req.url.startsWith('/pond/')){
    socket.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n');return;
  }
  const proxy=http.request({socketPath:'/web/web.sock',path:req.url,method:'GET',headers:upstreamHeaders(req)});
  proxy.on('upgrade',(response,remote,remoteHead)=>{
    if(!sessions.lookup(req)){remote.destroy();socket.destroy();return;}
    session.streams.add(socket);
    const close=()=>{session.streams.delete(socket);socket.destroy();remote.destroy();};
    socket.on('error',close);remote.on('error',close);socket.on('close',close);remote.on('close',close);
    const lines=['HTTP/1.1 101 Switching Protocols'];
    for(let i=0;i<response.rawHeaders.length;i+=2)lines.push(response.rawHeaders[i]+': '+response.rawHeaders[i+1]);
    socket.write(lines.join('\r\n')+'\r\n\r\n');
    if(remoteHead.length)socket.write(remoteHead);if(head.length)remote.write(head);
    socket.pipe(remote).pipe(socket);
  });
  proxy.on('error',()=>socket.destroy());proxy.on('response',()=>socket.destroy());proxy.end();
}
