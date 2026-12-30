import http from 'node:http';
const q=http.request({socketPath:'/groups-link/wechat.sock',path:'/status',method:'POST',timeout:4200},res=>{
  res.resume();res.once('end',()=>process.exit(res.statusCode===200?0:1));
});
q.on('error',()=>process.exit(1));q.on('timeout',()=>q.destroy());q.end('{}');
