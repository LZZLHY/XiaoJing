import http from 'node:http';
const action=process.argv[2];
if(!['health','issue','status','snapshot'].includes(action))process.exit(2);
const r=http.request({socketPath:'/tmp/pond-admin.sock',method:'POST',path:'/'+action,timeout:15000},res=>{
  let body='';res.on('data',chunk=>body+=chunk);
  res.on('end',()=>{if(res.statusCode!==200)process.exit(1);console.log(body.trim());});
});
r.on('timeout',()=>r.destroy());r.on('error',()=>process.exit(1));r.end();
