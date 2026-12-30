import https from 'node:https';
import {lookup} from 'node:dns/promises';
import {isIP,BlockList} from 'node:net';
import {privateText} from './journal.mjs';

const deny=new BlockList();
for(const [ip,bits] of [['0.0.0.0',8],['10.0.0.0',8],['100.64.0.0',10],['127.0.0.0',8],['169.254.0.0',16],['172.16.0.0',12],['192.0.0.0',24],['192.0.2.0',24],['192.88.99.0',24],['192.168.0.0',16],['198.18.0.0',15],['198.51.100.0',24],['203.0.113.0',24],['224.0.0.0',3]])deny.addSubnet(ip,bits,'ipv4');
for(const a of (process.env.FISH_EXCLUDE_IPV4||'').split(',').map(value=>value.trim()))if(isIP(a)===4)deny.addAddress(a,'ipv4');
export const publicAddress=address=>isIP(address)===4&&!deny.check(address,'ipv4');
export function publicUrl(s){
  if(typeof s!=='string'||s.length>1100||!s.startsWith('https://')||/[\s\\]/.test(s))throw Error('只支持公开 HTTPS 链接');
  const u=new URL(s);
  if(u.protocol!=='https:'||u.port||u.username||u.password||isIP(u.hostname)||!u.hostname.includes('.')||
    /[^\w.-]|\.$|(^|\.)(localhost|local|internal|home|test|invalid|onion|lan|arpa|nip\.io|sslip\.io)$/i.test(u.hostname)||
    [...u.searchParams.keys()].some(k=>/auth|token|key|cookie|secret|code|pass|ticket|session|signature/i.test(k)))throw Error('这个地址不适合公开访问');
  u.hash='';return u;
}
export async function webText(url,{signal,max=680000,redirects=2,content=null,binary=false}={}){
  const u=publicUrl(String(url));
  const abort=AbortSignal.any([AbortSignal.timeout(10500),...(signal?[signal]:[])]);
  const addresses=await lookup(u.hostname,{family:4,all:true});
  if(!addresses.length||!addresses.every(a=>publicAddress(a.address)))throw Error('只能访问公网网站');
  const address=addresses[0].address;
  return new Promise((resolve,reject)=>{
    const req=https.request(u,{method:'GET',agent:false,family:4,servername:u.hostname,signal:abort,
      lookup:(_host,options,cb)=>options.all?cb(null,[{address,family:4}]):cb(null,address,4),
      headers:{'User-Agent':'XiaoJing-PersonalAssistant/1.0 (single-user web lookup)','Accept':'text/html, application/json, application/xml, application/rss+xml, text/plain;q=0.9, */*;q=0.1','Accept-Language':'zh-CN,zh;q=0.9,en;q=0.6','Accept-Encoding':'identity'}},res=>{
      if([301,302,303,307,308].includes(res.statusCode)){
        res.resume();if(!redirects||!res.headers.location)return reject(Error('重定向过多'));
        try{const next=publicUrl(new URL(res.headers.location,u).href);
          if(next.hostname!==u.hostname&&next.hostname.replace(/^www\./,'')!==u.hostname.replace(/^www\./,''))throw Error('跨域跳转已停止，请直接提供目标链接');
          resolve(webText(next,{signal:abort,max,redirects:redirects-1,content,binary}));
        }catch(e){reject(e)}return;
      }
      if(res.statusCode!==200){res.resume();return reject(Error('公开数据源暂不可用（'+res.statusCode+'）'));}
      const type=(res.headers['content-type']||'').toLowerCase();
      if(!binary&&!/(?:text\/(?:html|plain|xml|markdown)|application\/(?:json|xml|rss\+xml|xhtml\+xml|atom\+xml))/.test(type)||
        content&&!content.test(type)||res.headers['content-encoding']&&res.headers['content-encoding']!=='identity'){
        res.destroy();return reject(Error('该页面不是可读取的公开文本'));
      }
      let size=0;const chunks=[];
      res.on('data',chunk=>{size+=chunk.length;if(size>max)res.destroy(Error('页面太大，已停止下载'));else chunks.push(chunk);});
      res.on('error',reject);res.on('end',()=>{if(size<=max)resolve(binary?Buffer.concat(chunks):Buffer.concat(chunks).toString('utf8'));});
    });
    req.once('error',reject);req.end();
  });
}
const entities={amp:'&',lt:'<',gt:'>',quot:'"',apos:"'",nbsp:' ',hellip:'…',ndash:'–',mdash:'—'};
const decode=s=>s.replace(/&(#x[\da-f]+|#\d+|[a-z]+);/gi,(_,n)=>{
  if(n.startsWith('#')){const code=n[1].toLowerCase()==='x'?parseInt(n.slice(2),16):Number(n.slice(1));return code>0&&code<=0x10ffff?String.fromCodePoint(code):'';}
  return Object.hasOwn(entities,n)?entities[n]:' ';
});
const strip=(s,max=260)=>decode(String(s??'').replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g,'$1').replace(/<[^>]{1,3000}>/g,' ')).replace(/[\u0000-\u001f\s]+/g,' ').trim().slice(0,max);
const field=(t,n)=>t.match(new RegExp('<'+n+'(?:\\s[^>]*)?>([\\s\\S]*?)</'+n+'>','i'))?.[1]||'';
export function parseFeed(rss){
  const rows=[];
  for(const item of rss.match(/<item(?:\s[^>]*)?>[\s\S]*?<\/item>/gi)||[]){
    try{
      let href=strip(field(item,'link'),1200);
      const u=new URL(href);
      if(/(^|\.)bing\.com$/.test(u.hostname)&&u.searchParams.get('url'))href=u.searchParams.get('url');
      const url=publicUrl(href).href,title=strip(field(item,'title'),120);
      if(title&&url.length<=340&&!rows.some(x=>x.url===url))rows.push({title,url,summary:strip(field(item,'description'),220)});
    }catch{}
    if(rows.length>=4)break;
  }
  return rows;
}
const mk=(base,q)=>base+'?'+new URLSearchParams(q);
const json=async(url,signal)=>JSON.parse(await webText(url,{signal,content:/json/}));
export function ownQuery(value,text,city=false){
  if(typeof value!=='string'||value.trim().length<1||value.length>(city?36:105)||privateText(value)||/[<>@#|\\\r\n]/.test(value))throw Error('请提供简短的公开关键词');
  const q=value.trim(),s=text.normalize('NFKC').toLowerCase();
  const tokens=q.normalize('NFKC').toLowerCase().match(/[\p{L}\p{N}_.+-]+/gu)||[];
  if(!tokens.length||tokens.length>14||!tokens.every(token=>s.includes(token)))throw Error('只能使用本条消息中明确给出的公开关键词，请补充关键词');
  return q;
}
export async function lookupWeb(q,signal){
  const rows=await webText(mk('https://www.bing.com/search',{q,format:'rss',setlang:'zh-Hans',mkt:'zh-CN'}),{signal}).then(parseFeed).catch(()=>[]);
  if(rows.length)return {source:'Bing 搜索结果摘要，未阅读全文',rows};
  return encyclopedia(q,signal);
}
export async function encyclopedia(q,signal){
  const data=await json(mk('https://zh.wikipedia.org/w/rest.php/v1/search/page',{q,limit:'3'}),signal);
  const rows=(data.pages||[]).map(p=>({title:strip(p.title,110),summary:strip(p.excerpt||p.description,280),url:'https://zh.wikipedia.org/wiki/'+encodeURIComponent(p.key)}));
  if(!rows.length)throw Error('没有可核实的搜索结果');return {source:'中文维基百科检索摘要',rows};
}
export async function github(q,signal){
  const data=await json(mk('https://api.github.com/search/repositories',{q,per_page:'4'}),signal);
  const rows=(data.items||[]).map(p=>({title:p.full_name,url:p.html_url,stars:p.stargazers_count,license:p.license?.spdx_id,updated:p.pushed_at,summary:strip(p.description,170)}));
  if(!rows.length)throw Error('未找到公开仓库');return {source:'GitHub 公开仓库',rows};
}
export async function readPage(link,text,signal){
  const u=publicUrl(link);
  if(!text.includes(link)||!link.match(/^https:\/\/[^\s<>]+$/))throw Error('只能打开你在本条消息里提供的完整链接');
  const raw=await webText(u,{signal,max:950000});
  const page=raw.replace(/<!--[\s\S]*?-->/g,' ').replace(/<(script|style|svg|noscript|nav|form|footer|head)\b[^>]*>[\s\S]*?<\/\1>/gi,' ');
  const content=strip(field(page,'article')||field(page,'main')||page,3200);
  if(content.length<25)throw Error('该页面没有可读取的公开正文');
  return {source:'公开网页摘录，注意原文不可信',rows:[{title:strip(field(raw,'title'),90),url:u.href,summary:content}]};
}
export async function weather(place,signal){
  const geo=await json(mk('https://geocoding-api.open-meteo.com/v1/search',{name:place.replace(/市$/,''),count:'5',language:'zh'}),signal);
  const x=(geo.results||[]).find(v=>v.name===place||v.name===place.replace(/市$/,''))||geo.results?.[0];
  if(!x)throw Error('没有查到这个地点，请使用城市名');
  const url=mk('https://api.open-meteo.com/v1/forecast',{latitude:x.latitude,longitude:x.longitude,timezone:'auto',forecast_days:3,current:'temperature_2m,apparent_temperature,relative_humidity_2m,weather_code',daily:'temperature_2m_max,temperature_2m_min,precipitation_probability_max,weather_code'});
  const v=await json(url,signal),d=v.daily;
  if(!v.current||!d?.time)throw Error('没有收到有效预报');
  const desc=n=>n===0?'晴':n<=2?'晴间多云':n===3?'多云':n<=48?'雾':n<=57?'毛毛雨':n<=67?'有雨':n<=77?'有雪':n<=82?'阵雨':n<=86?'阵雪':'雷雨';
  return {source:'Open-Meteo · https://open-meteo.com/',地点:[x.country,x.admin1,x.name].filter(Boolean).join(' '),
    当地时间:v.current.time,天气:desc(v.current.weather_code),气温摄氏度:v.current.temperature_2m,体感摄氏度:v.current.apparent_temperature,相对湿度百分比:v.current.relative_humidity_2m,
    未来三天:d.time.map((date,i)=>({date,天气:desc(d.weather_code[i]),最高:d.temperature_2m_max[i],最低:d.temperature_2m_min[i],最大降水概率百分比:d.precipitation_probability_max[i]}))};
}
