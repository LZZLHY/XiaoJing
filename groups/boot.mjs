import {spawn} from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import {randomBytes} from 'node:crypto';
import {setTimeout as delay} from 'node:timers/promises';
import {NativeChannel,HUB} from './transport.mjs';

process.umask(0o077);
const socket='/groups-link/wechat.sock';
const keyFile='/profile/owner-token';
if(!fs.existsSync(keyFile))fs.writeFileSync(keyFile,randomBytes(48).toString('base64url'),{mode:0o600,flag:'wx'});
const token=fs.readFileSync(keyFile,'utf8').trim();
const child=spawn('/usr/local/bin/wx',['serve','--listen','127.0.0.1:6174','--data-dir','/profile/hub','--token-file',keyFile],
  {stdio:'ignore'});
let stopping=false;
const service=new NativeChannel(token);
const socketServer=http.createServer(async(req,res)=>{
  res.setHeader('Content-Type','application/json');
  try{
    if(req.method!=='POST'||!/^\/[a-z-]+$/.test(req.url))throw Error('bad method');
    let raw='';req.setEncoding('utf8');
    for await(const part of req){raw+=part;if(raw.length>(req.url==='/prepare'?14500000:['/direct','/reaction'].includes(req.url)?980000:80000))throw Error('body');}
    const output=await service.dispatch(req.url.slice(1),JSON.parse(raw||'{}'));
    res.end(JSON.stringify(output));
  }catch(e){
    res.writeHead(400);
    const code=/^[a-z_0-9-]{1,48}$/.test(e.code)?e.code:'native_error';
    res.end(JSON.stringify({error:code}));
  }
});
child.once('exit',()=>{socketServer.close();process.exit(stopping?0:1);});
for(const sig of ['SIGTERM','SIGINT'])process.on(sig,()=>{stopping=true;socketServer.close();child.kill('SIGTERM');});
try{
  for(let k=0;k<60;k++){
    const ok=await fetch(HUB+'/health',{signal:AbortSignal.timeout(900)}).then(r=>r.ok).catch(()=>false);
    if(ok)break;
    await delay(300);
  }
  await service.init();
  fs.rmSync(socket,{force:true});
  await new Promise((resolve,reject)=>socketServer.once('error',reject).listen(socket,resolve));
  fs.chmodSync(socket,0o660);
  console.log('Agent WeChat 4.18.0 ready on private socket');
}catch(e){console.error('Native startup failed',/^[a-z0-9_]{1,48}$/.test(e.code)?e.code:'check profile');child.kill('SIGTERM');}
