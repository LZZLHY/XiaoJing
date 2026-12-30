import {crc32,inflateSync} from 'node:zlib';
import {createHash} from 'node:crypto';
const must=ok=>{if(!ok)throw Error('图片校验失败')};
export const sha=buffer=>createHash('sha256').update(buffer).digest('hex');
// External providers may return static 8-bit RGB/RGBA PNGs only. Drop text,
// location and other ancillary metadata before transmission.
export function sanitizedPng(bytes){
  const b=Buffer.from(bytes);
  must(b.length>48&&b.length<=700000&&b.subarray(0,8).toString('hex')==='89504e470d0a1a0a');
  let pos=8,header=false,end=false,width=0,height=0,components=0,steps=0;
  const out=[b.subarray(0,8)],stream=[];
  while(pos+12<=b.length&&!end){
    const n=b.readUInt32BE(pos),tag=b.toString('ascii',pos+4,pos+8);
    must(++steps<=500&&pos+12+n<=b.length);
    const data=b.subarray(pos+8,pos+8+n);
    must(crc32(b.subarray(pos+4,pos+8+n))===b.readUInt32BE(pos+8+n));
    if(tag==='IHDR'){
      must(!header&&pos===8&&n===13);header=true;
      width=data.readUInt32BE(0);height=data.readUInt32BE(4);components=data[9]===6?4:3;
      must(width>0&&height>0&&width<=1280&&height<=1280&&data[8]===8&&[2,6].includes(data[9])&&!data[10]&&!data[11]&&!data[12]);
    }else if(tag==='IDAT'){must(header);stream.push(data)}
    else if(tag==='IEND'){must(header&&stream.length&&n===0);end=true}
    else{must(/^[a-z][A-Za-z]{3}$/.test(tag)&&!['acTL','fcTL','fdAT'].includes(tag));pos+=n+12;continue}
    out.push(b.subarray(pos,pos+12+n));pos+=n+12;
  }
  must(end&&pos===b.length);
  const expected=height*(width*components+1);
  const raw=inflateSync(Buffer.concat(stream),{maxOutputLength:expected});must(raw.length===expected);
  for(let i=0;i<height;i++)must(raw[i*(width*components+1)]<=4);
  return Buffer.concat(out);
}
export function safeMedia(asset){
  must(typeof asset?.data==='string'&&asset.data.length<950000);
  const bytes=sanitizedPng(Buffer.from(asset.data,'base64'));
  must(sha(bytes)===asset.digest);
  return {bytes,mediaType:'image/png',fileName:'gallery.png'};
}
