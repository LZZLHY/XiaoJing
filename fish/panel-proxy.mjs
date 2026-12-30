import http from 'node:http';
export function control(req,res,path,body=''){
  // The UI never controls the transport, origin, account, or a privileged
  // endpoint name. Only the local CLI can call /maintenance/*.
  const fail=()=>{if(!res.headersSent)res.writeHead(503,{'content-type':'application/json; charset=utf-8'});res.end(JSON.stringify({error:'小鲸服务正在启动，稍后请刷新。'}))};
  const upstream=http.request({socketPath:'/panel/engine.sock',method:req.method,path,
    timeout:125000,headers:{'content-type':'application/json','content-length':Buffer.byteLength(body)}},r=>{
    const headers={};
    for(const key of ['content-type','content-disposition','cache-control'])if(r.headers[key])headers[key]=r.headers[key];
    res.writeHead(r.statusCode,headers);r.pipe(res);
  });
  upstream.on('error',fail);upstream.on('timeout',()=>upstream.destroy());
  res.once('close',()=>upstream.destroy());upstream.end(body);
}
