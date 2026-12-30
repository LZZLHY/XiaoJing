import http from 'node:http';
import fs from 'node:fs';
const safe=e=>/^[\u4e00-\u9fff]/.test(e?.message)?e.message.slice(0,160):'此服务暂不可用，请稍后重试';
export function call(path,op,payload={},timeout=120000){
  return new Promise((resolve,reject)=>{
    const req=http.request({socketPath:path,path:'/'+op,method:'POST',timeout,headers:{'content-type':'application/json'}},res=>{
      let text='';res.setEncoding('utf8');
      res.on('error',reject);res.on('data',d=>{text+=d;if(text.length>16000000)res.destroy(Error('size'))});
      res.on('end',()=>{try{
        const body=JSON.parse(text);if(res.statusCode!==200)reject(Error(safe(body)));else resolve(body);
      }catch{reject(Error('invalid rpc'))}});
    });
    req.on('timeout',()=>req.destroy(Error('timeout')));req.on('error',reject);req.end(JSON.stringify(payload));
  });
}
export async function listen(path,handler,{limit=70000,mode=0o660}={}){
  const server=http.createServer(async(req,res)=>{
    res.setHeader('content-type','application/json');
    try{
      if(req.method!=='POST'||!/^\/[a-z][a-z-]{0,32}$/.test(req.url))throw Error();
      let raw='';req.setEncoding('utf8');
      for await(const d of req){raw+=d;if(raw.length>limit)throw Error('输入内容过长')}
      const b=JSON.parse(raw||'{}');
      if(!b||typeof b!=='object'||Array.isArray(b))throw Error('无效的请求');
      res.end(JSON.stringify(await handler(req.url.slice(1),b)??{}));
    }catch(e){res.writeHead(400);res.end(JSON.stringify({message:safe(e)}))}
  });
  server.requestTimeout=45000;server.on('clientError',(_e,s)=>s.destroy());
  fs.rmSync(path,{force:true});
  await new Promise((resolve,reject)=>server.once('error',reject).listen(path,resolve));
  fs.chmodSync(path,mode);
  return async()=>{server.closeAllConnections();await new Promise(resolve=>server.close(resolve))};
}
export const agents=(op,body)=>call('/people/agents.sock',op,body,225000);
export const requireLease=body=>call('/authorize/lease.sock','check',body,15000).then(x=>x.ok).catch(()=>false);
