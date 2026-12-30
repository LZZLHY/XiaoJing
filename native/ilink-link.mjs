import http from 'node:http';
export function privateCall(op,{signal,file,...body}={}){
  return new Promise((resolve,reject)=>{
    const req=http.request({socketPath:'/ilink/owner.sock',method:'POST',path:'/'+op,signal,timeout:65000},res=>{
      let text='';res.setEncoding('utf8');res.on('data',s=>{text+=s;if(text.length>2e6)res.destroy(Error('size'))});
      res.on('error',reject);
      res.on('end',()=>{try{
        const data=JSON.parse(text);
        if(data.error)return reject(Object.assign(Error('private transport'),{code:data.error}));
        resolve(data);
      }catch{reject(Error('invalid reply'))}});
    });
    if(file)body.file={fileName:file.fileName,data:Buffer.from(file.bytes).toString('base64'),deliveryKey:file.deliveryKey};
    req.on('error',reject);req.on('timeout',()=>req.destroy(Error('timeout')));req.end(JSON.stringify(body));
  });
}
export const privateLink={isolated:true,...Object.fromEntries(
  ['beginLogin','pollLogin','bind','notifyStart','notifyStop','getUpdates','sendText','sendImage','sendFile'].map(op=>[op,data=>privateCall(op,data)]))};
