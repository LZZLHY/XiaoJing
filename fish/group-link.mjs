import http from 'node:http';
export function groupLink(action,data={}){
  return new Promise((resolve,reject)=>{
    const request=http.request({socketPath:'/groups-link/wechat.sock',path:'/'+action,method:'POST',
      timeout:['rooms','pull','send','grant','direct','friends','prepare','commit','targets','operation'].includes(action)?48000:20000},res=>{
      let body='';res.setEncoding('utf8');res.on('error',reject);
      res.on('data',part=>{
        body+=part;
        if(body.length>(action==='preview-image'?14200000:3200000))res.destroy(Error('size'));
      });
      res.on('end',()=>{
        try{const value=JSON.parse(body);
          if(res.statusCode===200)resolve(value);
          else reject(Object.assign(Error('group service'),{code:value.error}));
        }catch{reject(Error('invalid group service response'));}
      });
    });
    request.on('timeout',()=>request.destroy(Error('timeout')));
    request.on('error',reject);request.end(JSON.stringify(data));
  });
}
