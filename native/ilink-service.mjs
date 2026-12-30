import fs from 'node:fs';
import http from 'node:http';
import {PrivateGateway} from './private.mjs';
process.umask(0o077);
const gateway=new PrivateGateway('/identity/binding.json');
const path='/ilink/owner.sock';
const server=http.createServer(async(req,res)=>{
  const cancel=new AbortController();
  res.on('close',()=>cancel.abort());
  try{
    if(req.method!=='POST')throw Error();
    let raw='';req.setEncoding('utf8');
    for await(const s of req){raw+=s;if(raw.length>14200000)throw Error()}
    res.end(JSON.stringify(await gateway.dispatch(req.url.slice(1),JSON.parse(raw||'{}'),cancel.signal)));
  }catch(e){res.writeHead(400);res.end(JSON.stringify({error:e.code==='stale-token'||e.providerCode==='-14'?'stale-token':'private_gateway'}))}
});
fs.rmSync(path,{force:true});
server.listen(path,()=>fs.chmodSync(path,0o660));
server.on('clientError',(_e,s)=>s.destroy());
for(const sig of ['SIGINT','SIGTERM'])process.on(sig,()=>{server.close();server.closeAllConnections();});
