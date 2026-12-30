import http from 'node:http';
const action=process.argv[2];
if(!['health','status','snapshot'].includes(action))process.exit(2);
const req=http.request({socketPath:'/panel/engine.sock',method:'POST',path:'/maintenance/'+action,timeout:30000},res=>{
  let body='';res.on('data',chunk=>body+=chunk);
  res.on('end',()=>{if(res.statusCode!==200)process.exit(1);console.log(body.trim())});
});
req.on('timeout',()=>req.destroy());req.on('error',()=>process.exit(1));req.end();
