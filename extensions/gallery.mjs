import {webText,publicUrl} from '../fish/net.mjs';
import {validFace} from '../fish/faces.mjs';
import {sanitizedPng,sha} from '../native/media.mjs';
import {hash,requireRule} from '../social/store.mjs';
export class Gallery{
  constructor(registry,request=webText){this.registry=registry;this.request=request;this.recent=new Map()}
  reset(){this.recent.clear()}
  async resolve(scope,tag,{probe=false,signal}={}){
    if(!validFace(tag))return null;
    const {account,kind,target}=scope;
    const grant=probe?{options:this.registry.row('gallery')?.options,valid:()=>true}:this.registry.permit('gallery',account,kind,target);
    if(!grant?.options?.endpoint)return null;
    const key=hash([account,kind,target]),now=this.registry.s.now(),last=this.recent.get(key);
    if(!probe&&last&&now-last.at<15000)return null;
    const timeout=AbortSignal.any([AbortSignal.timeout(9000),...(signal?[signal]:[])]);
    try{
      const q=publicUrl(grant.options.endpoint);q.searchParams.set('tag',tag);
      const feed=JSON.parse(await this.request(q.href,{max:20000,signal:timeout,redirects:0,content:/^application\/json\b/}));
      requireRule(Array.isArray(feed.items)&&feed.items.length<=12);
      const list=feed.items.filter(r=>r?.tag===tag&&typeof r.media==='string'&&typeof r.license==='string'&&
        ['CC0-1.0','CC-BY-4.0','owned','authorized'].includes(r.license)&&typeof r.source==='string'&&r.source.length<=200&&
        /^[a-f0-9]{64}$/.test(r.sha256)&&!(last?.id===r.sha256&&now-last.at<600000));
      for(const item of list.slice(0,2)){
        if(!grant.valid())return null;
        const targetUrl=publicUrl(new URL(item.media,q).href);
        requireRule(targetUrl.origin===q.origin&&!targetUrl.search&&!targetUrl.hash);
        const source=publicUrl(item.source);
        requireRule(source.origin===q.origin&&!source.search);
        const bytes=await this.request(targetUrl.href,{max:700000,binary:true,signal:timeout,redirects:0,content:/^image\/png\b/});
        requireRule(sha(bytes)===item.sha256&&grant.valid()&&!timeout.aborted);
        const clean=sanitizedPng(bytes);
        // CC BY requires visible attribution. Avoid sending an unattributed
        // binary alone. The service may still advertise these as alternatives.
        if(item.license==='CC-BY-4.0')continue;
        if(!probe)this.recent.set(key,{at:now,id:item.sha256});
        this.registry.s.audit('gallery',target,'verified');
        return {file:{fileName:'gallery.png',bytes:clean},asset:{data:clean.toString('base64'),digest:sha(clean)},
          valid:grant.valid,source:source.href,license:item.license};
      }
    }catch{this.registry.s.audit('gallery',target,'fallback')}
    return null;
  }
}
