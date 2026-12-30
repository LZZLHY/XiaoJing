import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {setTimeout as wait} from 'node:timers/promises';
import {openStore,ownerKey} from '../fish/pond.mjs';
import {RoomHost,defaultRoom} from '../fish/rooms.mjs';
import {NativeChannel} from '../groups/transport.mjs';
import {peerId} from '../native/direct.mjs';
import {Social} from '../social/service.mjs';
import {TenantService} from '../social/tenants.mjs';
const json=(v,status=200)=>new Response(JSON.stringify(v),{status,headers:{'content-type':'application/json'}});
export const personA='wxid_friend_a',personB='wxid_friend_b',stranger='wxid_no_service',roomA='1001@chatroom',roomB='1002@chatroom';
export const me='wxid_fixture_self';
const classification={category:'unknown',namespace:'wechat',businessKind:null,businessType:null,openIm:null};
export const roomKey=id=>ownerKey(JSON.stringify([me,id]));
export const personKey=id=>peerId(me,id);
export async function waitFor(fn){for(let i=0;i<300;i++){if(fn())return;await wait(4)}throw Error('fixture timeout')}
export function fakeWechat(){
  const h={now:Date.now(),events:[],messages:new Map(),read:[],sent:[],me,seq:100,contacts:new Map(),threads:new Map(),custom:new Map()};
  for(const id of [personA,personB,stranger,'gh_unavailable','builtIn','work','filehelper','noFriend','blocked']){
    const c={...classification};
    if(id==='builtIn')c.category='system';if(id==='work')c.namespace='openim';
    h.contacts.set(id,{id,username:id,displayName:'同名好友',relation:id==='noFriend'?'unknown':'friend',blocked:id==='blocked',classification:c});
    h.threads.set(id,{id,peerId:id,kind:'direct',classification:c,accountId:'fish'});
  }
  h.push=(threadId,body,opt={})=>{
    const id='mock-'+(++h.seq);
    h.events.push({cursor:String(h.seq),kind:'message.committed',data:{direction:opt.direction||'incoming',threadId,messageId:id,origin:opt.origin||'live'}});
    h.messages.set(id,{id,threadId,direction:'incoming',type:1,body,accountId:'fish',senderId:threadId.endsWith('@chatroom')?personA:threadId,
      createdAt:new Date(h.now).toISOString(),mentions:{self:true},...opt});
    return id;
  };
  h.fetch=async(url,init)=>{
    const u=new URL(url),path=decodeURIComponent(u.pathname).replace('/v1/accounts/fish','');
    const id=path.split('/')[2];
    if(h.custom.has(path))return h.custom.get(path)(init,u);
    if(path==='/v1/accounts')return json({items:[{id:'fish'}]});
    if(path==='')return json({id:'fish',authenticated:true,connection:'online',ownUsername:h.me,contactSyncReady:true});
    if(path==='/events')return json({items:u.searchParams.has('newest')?[]:h.events.filter(x=>+x.cursor>+u.searchParams.get('after')),nextCursor:String(h.seq)});
    if(path==='/contacts')return json({items:[...h.contacts.values()]});
    if(path.startsWith('/contacts/'))return json(h.contacts.get(id)||{});
    if(path==='/groups'||path==='/threads')return json({items:[{id:roomA,displayName:'海边读书会',isInGroup:true},{id:roomB,displayName:'棋友小组',isInGroup:true}]});
    if(path.startsWith('/threads/'))return json(h.threads.get(id)||{});
    if(path==='/groups/'+roomA||path==='/groups/'+roomB)return json({id,isInGroup:true,myDisplayName:'小鲸'});
    if(path.endsWith('/members'))return json({items:[{id:personA,username:personA,displayName:'阿宁'},{id:me,username:me,displayName:'小鲸'}]});
    if(path.startsWith('/messages/')){h.read.push(id);return json(h.messages.get(id)||{})}
    if(path==='/sends'){
      const body=JSON.parse(init.body);h.sent.push(body);
      return json({id:'receipt-'+h.sent.length,state:'accepted',localMessageId:'local-'+h.sent.length,serverId:'server-'+h.sent.length},202);
    }
    throw Error('unexpected route '+path);
  };
  return h;
}
export async function system(t,{model,runner,groupModel}={}){
  const h=fakeWechat(),clock=()=>h.now,root=mkdtempSync(join(tmpdir(),'tenants-ee-'));
  const st=openStore(':memory:');st.set('owner',ownerKey('private-user'));st.remember(st.get('owner'),'号主特有记忆');
  const wx=new NativeChannel('fixture-only',h.fetch,clock);await wx.init();
  const link=(op,b)=>wx.dispatch(op,b),groups=[],personal=[];
  const host=new RoomHost(st,link,async r=>{groups.push(r);return groupModel?groupModel(r):{reply:'群内回答'}},{clock});
  host.running=true;
  const guest=new TenantService({root,clock,runner,model:async r=>{personal.push(r);return model?model(r):{reply:'好友模型答复'}},permit:b=>social.direct.lease(b)});
  const social=new Social(st,host,{clock,agents:(op,b)=>guest.dispatch(op,b),owner:()=>st.get('owner')});
  await host.catalogue();
  const directory=await social.admin('POST','friends',{});
  const save=async (user,patch={})=>social.admin('POST','save',{peer:personKey(user),confirm:true,invite:true,mode:'silent',days:30,name:'小鲸',preset:'harbor',style:'公开口吻',
    cap:40,tools:30,grants:['chat','memory','common','notes','circles','jobs','stickers'],...patch});
  const enable=()=>social.admin('POST','switch',{enabled:true});
  const idle=()=>waitFor(()=>!social.direct.working.size&&!social.direct.queue.length&&!host.busy&&!host.queue.length);
  const step=async()=>{await host.step();await idle()};
  const say=async(user,text,opt={})=>{const before=h.sent.length;h.push(user,text,opt);await step();return h.sent.slice(before).find(r=>r.threadId===user)?.text};
  const accept=async user=>{
    const info=await say(user,'助手说明');
    const code=info?.match(/同意开通 (\d{6})/)?.[1];
    if(!code)throw Error('no terms '+info);
    await say(user,'同意开通 '+code);
    const result=await say(user,'进入我的助手');if(!result?.includes('已进入'))throw Error('no enter '+result);
  };
  const configure=id=>host.route('save',{...defaultRoom,enabled:true,confirmed:true,id:roomKey(id)});
  const portal=async user=>{
    const reply=await say(user,'我的工作台'),code=reply?.match(/登录码 ([a-zA-Z0-9_-]{24})/)?.[1];
    const {session}=await social.portal('login',{code});return {session,code,call:(op,b={})=>social.portal(op,{...b,session})};
  };
  const close=()=>{host.stop();guest.close();social.close();st.close();rmSync(root,{recursive:true,force:true})};
  t?.after(close);
  return {root,h,st,host,wx,groups,personal,guest,social,link,directory,save,enable,say,accept,step,idle,configure,portal,close};
}
