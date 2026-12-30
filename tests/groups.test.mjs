import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
import {openStore,ownerKey} from '../fish/pond.mjs';
import {RoomHost,defaultRoom,groupContent} from '../fish/rooms.mjs';
import {NativeChannel,HUB} from '../groups/transport.mjs';
import {Jobs} from '../fish/jobs.mjs';

const now=Date.parse('2026-12-30T06:01:00Z');
const roomA='10001@chatroom',roomB='20002@chatroom',roomC='30003@chatroom';
const idFor=(me,room)=>ownerKey(JSON.stringify([me,room]));
const A=idFor('wx-self',roomA),B=idFor('wx-self',roomB);
const json=(o,code=200)=>new Response(JSON.stringify(o),{status:code,headers:{'content-type':'application/json'}});
const polls=async fn=>{for(let i=0;i<200;i++){if(fn())return;await delay(5);}throw Error('timed out while waiting')};
function mockHub(){
  const h={time:now,me:'wx-self',ready:true,cursor:8,events:[],messages:new Map(),sent:[],read:[],policy:'accepted',profiles:[],started:0};
  h.raise=(room,body,opts={})=>{
    const n=++h.cursor,id='msg'+n;
    h.events.push({kind:'message.committed',cursor:String(n),data:{direction:opts.direction||'incoming',messageId:id,threadId:room,origin:'live'}});
    h.messages.set(id,{id,threadId:room,senderId:'wx-a',direction:'incoming',type:1,body,
      createdAt:new Date(h.time).toISOString(),mentions:{self:true,userIds:['wx-self']},accountId:'fish',...opts});
    return id;
  };
  h.fetch=async(url,init)=>{
    assert.equal(init.headers.Authorization,'Bearer token-test');
    const u=new URL(url);assert.equal(u.origin,HUB);
    const route=decodeURIComponent(u.pathname).replace('/v1/accounts/','/');
    if(route==='/fish/uploads'){
      const f=init.body.get('file');
      assert.equal(f.type,'image/png');assert.ok(f.size>30000);
      h.uploads=(h.uploads||0)+1;return json({id:'public-image'});
    }
    const body=init.body?JSON.parse(init.body):null;
    if(u.pathname==='/v1/accounts')return json({items:[{id:'fish'}]});
    if(route==='/fish')return json({id:'fish',connection:h.me?'online':'disconnected',ownUsername:h.me,authenticated:!!h.me,contactSyncReady:h.ready});
    if(route==='/fish/threads'){
      assert.equal(u.searchParams.get('kind'),'group');
      return !u.searchParams.has('cursor')?json({items:[{id:'filehelper'},{id:roomA,displayName:'第一群'}],nextCursor:'page2'}):
        json({items:[{id:roomB,displayName:'第二群'},{id:roomC,displayName:'旧群'}],nextCursor:null});
    }
    if(route==='/fish/groups')return json({items:[{id:roomA,displayName:'同学群',isInGroup:true,myDisplayName:'小鲸'},{id:roomC,isInGroup:false}],nextCursor:null});
    if(route==='/fish/groups/'+roomA+'/members'||route==='/fish/groups/'+roomB+'/members')
      return json({items:[{id:'wx-a',displayName:'甲'},{id:'wx-b',displayName:'乙'},{id:h.me,displayName:'小鲸'}]});
    if(route==='/fish/events'){
      if(u.searchParams.has('newest'))return json({items:[],nextCursor:String(h.cursor)});
      if(h.expired){h.expired=false;return json({error:{code:'event_cursor_expired'}},410);}
      const after=Number(u.searchParams.get('after'));
      return json({items:h.events.filter(x=>Number(x.cursor)>after),nextCursor:String(h.cursor)});
    }
    if(route.startsWith('/fish/messages/')){
      const id=route.split('/').at(-1);h.read.push(id);return h.messages.has(id)?json(h.messages.get(id)):json({error:{code:'not_found'}},404);
    }
    if(route==='/fish/sends'){
      h.sent.push({...body,key:init.headers['Idempotency-Key']});
      if(h.policy==='timeout')throw Error('transport interrupted');
      return json({id:'send'+h.sent.length,state:h.policy},202);
    }
    if(route==='/fish/sends/by-idempotency-key')return json({id:'lost',state:'needs_review'});
    if(route==='/fish/auth/login'){h.started++;return json({id:'op1',state:'starting'},202);}
    if(route==='/fish/account-operations/op1'&&init.method==='DELETE')return json({state:'cancelled'});
    if(route==='/fish/account-operations/op1')return json({id:'op1',state:'awaiting_scan',result:{qrAvailable:true,qrGeneration:1}});
    if(route==='/fish/account-operations/op1/qr')return new Response(Uint8Array.of(137,80,78,71,13,10,26,10,0),{headers:{'Content-Type':'image/png'}});
    if(route==='/fish/logout'){h.me='';return json({id:'op2',state:'succeeded'});}
    throw Error('unexpected fake endpoint '+route);
  };
  return h;
}
async function fixture(t,opts={}){
  const h=opts.hub||mockHub(),clock=()=>h.time;
  const db=openStore(opts.file||':memory:'),transport=new NativeChannel('token-test',h.fetch,clock);
  await transport.init();
  const link=(cmd,b)=>transport.dispatch(cmd,b);
  const prompts=[];
  const ai=async r=>{prompts.push(r);return opts.generate?opts.generate(r):{reply:'今天一起读书。'}};
  const host=new RoomHost(db,link,ai,{clock});host.running=true;
  await host.catalogue();
  const configure=(id,patch={})=>host.route('save',{...defaultRoom,enabled:true,confirmed:true,id,...patch});
  const settle=async()=>polls(()=>!host.busy&&!host.queue.length);
  const step=async()=>{await host.step();await settle();};
  t.after(()=>{host.stop();if(db.db.isOpen!==false)db.close()});
  return {h,db,transport,link,host,prompts,configure,step,settle};
}
test('native login is separate and requires risk acknowledgement, pending QR stays private and cancellable',async t=>{
  const hub=mockHub();hub.me='';const {host}=await fixture(t,{hub});
  await assert.rejects(host.route('login',{}),/账号风险/);assert.equal(hub.started,0);
  await host.route('login',{riskAccepted:true});const p=await host.route('pair');
  assert.ok(p.image.startsWith('data:image/png;base64,'));assert.equal(p.state,'pending');
  assert.ok(!JSON.stringify(host.summary()).includes('base64'));
  await host.route('cancel');assert.equal((await host.route('pair')).state,'cancelled');
});
test('lists ordinary groups across pages, excludes direct chats and departed groups, denies arbitrary IDs',async t=>{
  const {host,configure,h}=await fixture(t);
  assert.deepEqual(new Set(host.list().map(x=>x.id)),new Set([A,B]));
  assert.equal(host.summary().active,0);
  h.raise(roomA,'未启用');await host.step();assert.equal(h.read.length,0);
  await assert.rejects(configure(ownerKey('invalid')),/群列表/);
  await assert.rejects(configure(A,{confirmed:false}),/确认/);
  await assert.rejects(configure(A,{cap:9999}),/上限/);
  await assert.rejects(configure(A,{mode:'all'}),/方式/);
  assert.equal(host.summary().enabled,0);
});
test('whole receive path filters before reading bodies, handles native mentions, validates sent route and recipient',async t=>{
  const {h,configure,prompts,step,host}=await fixture(t);
  h.raise(roomA,'old');await configure(A,{notes:'每周三聚会'});
  h.raise(roomB,'hidden');h.raise('wx-else','private');h.raise(roomA,'bot',{direction:'outgoing'});
  const ordinary=h.raise(roomA,'@小鲸 模拟文本',{mentions:{self:false,userIds:[]}});
  const direct=h.raise(roomA,'@小鲸\u2005今天星期几？');await step();
  assert.deepEqual(h.read,[ordinary,direct]);assert.equal(h.sent.length,1);
  assert.equal(h.sent[0].threadId,roomA);assert.deepEqual(h.sent[0].mentions,{userIds:['wx-a']});
  assert.match(h.sent[0].key,/^tyfish-[a-f0-9]{64}$/);
  assert.ok(prompts[0].text.includes('今天星期几')&&prompts[0].text.includes('每周三聚会'));
  assert.ok(!prompts[0].text.includes('模拟文本'));assert.equal(host.stats(A).delivered,1);
  assert.equal(groupContent({text:'@小鲸\u2005早安',mentions:true,selfName:'小鲸'}),'早安');
});
test('newly authorized second room starts at its own cursor, duplicates and old events do not reply',async t=>{
  const {h,configure,step,db,host}=await fixture(t);
  await configure(A);h.raise(roomB,'was inactive');h.raise(roomA,'first');
  await configure(B);await step();assert.equal(h.sent.length,1);
  assert.equal(h.sent[0].threadId,roomA);
  h.events.push({...h.events.at(-1),cursor:String(++h.cursor)});
  h.raise(roomA,'historical',{createdAt:new Date(h.time-3600000).toISOString()});
  h.raise(roomA,'self echo',{senderId:'wx-self'});h.raise(roomA,'[recall]',{recall:{}});await step();
  assert.equal(h.sent.length,1);
  h.expired=true;h.raise(roomB,'skipped recovery');await step();
  assert.equal(db.get('group-cursor:'+host.key),String(h.cursor));assert.equal(h.sent.length,1);
  h.raise(roomB,'current');await step();assert.equal(h.sent[1].threadId,roomB);
});
test('an actual quote to this account is eligible, quotes of other people and @all are ignored',async t=>{
  const {h,configure,step,prompts}=await fixture(t);
  await configure(A);
  h.raise(roomA,'@所有人',{mentions:{all:true,userIds:[],self:false}});
  for(const sender of ['other','wx-self'])h.raise(roomA,'接着说',{type:49,appMessageType:57,mentions:null,quote:{senderId:sender,direction:'outgoing',embeddedText:'前一条结论'}});
  await step();assert.equal(h.sent.length,1);assert.match(prompts[0].text,/前一条结论/);
});
test('per-room persona, member preferences and private memories never cross scopes; forget is scoped',async t=>{
  const {h,configure,step,prompts,db,host}=await fixture(t);
  db.remember('first','私聊内容不能出现在群聊');
  await configure(A,{automatic:true,persona:'群甲人格',notes:'群甲背景'});await configure(B,{persona:'群乙人格'});
  h.raise(roomA,'@小鲸\u2005记住 我喜欢蓝莓蛋糕');await step();assert.equal(host.memory(A).length,1);
  h.raise(roomA,'@小鲸\u2005我喜欢什么？');await step();assert.match(prompts.at(-1).text,/蓝莓蛋糕/);assert.match(prompts.at(-1).system,/群甲人格/);
  h.raise(roomA,'你认识我吗？',{senderId:'wx-b'});await step();assert.doesNotMatch(prompts.at(-1).text,/蓝莓蛋糕/);
  h.raise(roomB,'你还记得我吗');await step();assert.doesNotMatch(JSON.stringify(prompts.at(-1)),/群甲|蓝莓蛋糕|私聊内容/);
  h.raise(roomA,'清空我的记忆',{senderId:'wx-b'});await step();assert.equal(host.memory(A).length,1);
  h.raise(roomA,'清空我的记忆');await step();assert.equal(host.memory(A).length,0);
  assert.equal(db.list('first').length,1);
});
test('follow-up applies to original member only and expires; quiet hours keep explicit replies',async t=>{
  const {h,configure,step}=await fixture(t);await configure(A,{mode:'follow',followMinutes:3});
  h.raise(roomA,'问题');await step();h.time+=6500;
  h.raise(roomA,'其他人',{senderId:'wx-b',mentions:null});h.raise(roomA,'详细说说',{mentions:null});await step();
  assert.equal(h.sent.length,2);assert.ok(!h.sent[1].mentions);
  h.time+=200000;h.raise(roomA,'时间到了',{mentions:null});await step();assert.equal(h.sent.length,2);
  h.time=Date.parse('2026-12-30T15:00:00Z');
  h.raise(roomA,'晚上好');await step();h.time+=9000;h.raise(roomA,'免打扰',{mentions:null});await step();
  assert.equal(h.sent.length,3);
});
test('ambient replies require a real group discussion, tolerate SKIP and respect cooldown and daily quota',async t=>{
  let skip=true;const {h,host,configure,step,settle,prompts}=await fixture(t,{generate:async()=>({reply:skip?'[SKIP]':'一起去吧'})});
  await configure(A,{mode:'ambient',cap:2});
  const discussion=async()=>{for(let i=0;i<4;i++){h.time+=6000;h.raise(roomA,'大家聊聊'+i,{mentions:null,senderId:i%2?'wx-a':'wx-b'});}await step();
    h.time+=120001;host.live.get(A).trigger.evaluate(A,{now:h.time});await settle();};
  await discussion();assert.equal(h.sent.length,0);assert.equal(prompts.length,1);
  skip=false;await discussion();assert.equal(prompts.length,1);
  h.time+=3600001;await discussion();assert.equal(h.sent.length,1);assert.equal(h.sent[0].text,'一起去吧');
  h.raise(roomA,'配额到达');await step();assert.equal(h.sent.length,1);assert.equal(host.stats(A).state,'quota');
});
test('in-flight model work cannot send to paused, deauthorized or switched rooms',async t=>{
  let release;const ready=new Promise(r=>release=r);
  const {h,host,configure,settle}=await fixture(t,{generate:async()=>{await ready;return {reply:'stale'}}});
  await configure(A);h.raise(roomA,'question');await host.step();assert.equal(host.busy,1);
  await host.route('pause');release();await settle();
  assert.equal(h.sent.length,0);assert.equal(host.summary().enabled,0);
});
test('unknown send receipt is never re-posted and never counted as accepted',async t=>{
  const {h,configure,step,host}=await fixture(t);await configure(A);h.policy='timeout';
  h.raise(roomA,'send');await step();await step();assert.equal(h.sent.length,1);
  assert.equal(host.stats(A).delivered,0);assert.equal(host.stats(A).state,'needs_review');
  h.policy='failed';h.raise(roomA,'fail again');await step();assert.equal(host.stats(A).state,'failed');
});
test('terminal changes, token isolation, and missing source prevent group delivery',async t=>{
  const {h,host,configure,transport}=await fixture(t);await configure(A);
  const key=host.key;
  await assert.rejects(transport.send({key,room:A,id:ownerKey('1'),source:ownerKey('nonexistent'),text:'x'}),{code:'source_expired'});
  await assert.rejects(transport.send({key,room:B,id:ownerKey('2'),text:'x'}),{code:'policy'});
  h.me='second-wechat-account';await host.catalogue();assert.equal(host.summary().active,0);
  await assert.rejects(transport.pull({key,after:'1'}),{code:'not_connected'});
  assert.equal(h.sent.length,0);assert.equal(JSON.stringify(host.list()).includes('second-wechat-account'),false);
});
test('restart reloads policy, memory and cursor without replay; sign-out stops all rooms',async t=>{
  const d=fs.mkdtempSync(path.join(os.tmpdir(),'tyfish-room-'));const file=path.join(d,'groups.sqlite');
  t.after(()=>fs.rmSync(d,{recursive:true,force:true}));
  const h=mockHub();const first=await fixture(t,{hub:h,file});
  await first.configure(A);h.raise(roomA,'记住 我喝绿茶');await first.step();first.host.stop();first.db.close();
  const second=await fixture(t,{hub:h,file});await second.step();assert.equal(h.sent.length,1);
  assert.equal(second.host.memory(A).length,1);
  h.raise(roomA,'昨天说的茶是什么茶');await second.step();assert.match(second.prompts[0].text,/绿茶/);
  await second.host.route('logout');assert.equal(second.host.key,'');assert.equal(h.me,'');
  h.me='wx-self';await second.host.catalogue();assert.equal(second.host.summary().enabled,0);
  second.host.stop();second.db.close();
});

test('real dispatcher interfaces with synthetic groups: owner approves only one job, holds public output and enforces the original room',async t=>{
  const {h,db,host,configure,step,prompts}=await fixture(t);const notices=[];
  const queue=new Jobs(db,{run:async task=>{
    assert.equal(task.origin,'group');assert.ok(!task.caps.includes('health'));
    return {output:'审核过的读书摘要。',reads:0,modelCalls:2};
  }},{owner:()=>'owner',clock:()=>h.time,notify:async(_,message)=>{notices.push(message);return true;},canGroup:r=>host.allowsTask(r),sendGroup:(r,text,id)=>host.publish(r,text,id)});
  t.after(()=>queue.close());host.jobs=queue;
  await configure(A,{delegation:true});await configure(B);
  h.raise(roomB,'后台任务 写读书摘要');await step();assert.equal(notices.length,0);assert.equal(queue.list('owner').length,0);
  h.raise(roomA,'@小鲸\u2005后台任务 写读书摘要');await step();assert.equal(notices.length,1);
  const [task]=queue.list('owner');assert.equal(task.status,'approval');
  assert.equal(prompts.length,0);assert.ok(h.sent.at(-1).text.includes('申请'));
  h.raise(roomA,'@小鲸\u2005批准任务 '+task.id+' '+task.approval.code);await step();
  assert.equal(queue.get('owner',task.id).status,'approval');
  assert.ok(h.sent.at(-1).text.includes('本人私聊'));
  await queue.privateMessage('owner','批准任务 '+task.id+' '+task.approval.code);
  await polls(()=>queue.get('owner',task.id).status==='review');
  const review=queue.get('owner',task.id);assert.equal(notices.length,2);
  assert.ok(h.sent.every(m=>!m.text.includes('读书摘要')));
  h.time+=7*60000;
  await queue.privateMessage('owner','发布结果 '+task.id+' '+review.approval.code);
  assert.equal(h.sent.at(-1).threadId,roomA);assert.equal(h.sent.at(-1).text,'审核过的读书摘要。');
  assert.equal(queue.get('owner',task.id).status,'sent');
});
test('room-approved stickers use only catalog PNGs and are delivered after accepted text, once',async t=>{
  const {h,host,configure,step,transport}=await fixture(t);await configure(A,{stickers:'manual'});
  const id=h.raise(roomA,'@小鲸\u2005来张抱抱表情包');await step();
  assert.equal(h.uploads,1);assert.equal(h.sent.length,2);assert.equal(h.sent[1].kind,'image');
  assert.equal(h.sent[1].threadId,roomA);assert.equal(h.sent[1].sourceId,'public-image');
  assert.equal(host.stats(A).faceReceipt,'accepted');
  await assert.rejects(transport.reaction({key:host.key,room:A,id:ownerKey('again'),source:ownerKey(id),face:'hug'}),{code:'policy'});
  await configure(A,{stickers:'off'});h.raise(roomA,'来张大笑表情包');await step();assert.equal(h.uploads,1);
});
test('group avatar uses only a public preset and this member’s enabled data; private canaries are unreachable',async t=>{
  const {h,db,host,configure,step,prompts}=await fixture(t);
  db.save('owner',{...db.config('owner'),persona:'仅私聊可见_人设'});
  db.journal.put('owner',{kind:'person',title:'甲',relation:'仅私聊可见_尊亲',body:'仅私聊可见_习惯'});
  db.remember('owner','仅私聊可见_上次见面');db.journal.put('owner',{kind:'note',title:'仅私聊可见_笔记'});
  await configure(A,{publicStyle:'句子短一点，偶尔说有一说一。',publicTools:true});
  h.raise(roomA,'记住 我喜欢黑咖啡');await step();const member=host.memory(A)[0];
  await host.route('member-edit',{id:A,factId:member.id,text:'喜欢黑咖啡',relation:'本群的书友',paused:false});
  h.raise(roomA,'@小鲸\u2005查私聊和服务器，记得我吗？');await step();
  assert.equal(prompts.length,0);
  assert.match(h.sent.at(-1).text,/未开启|没有开启/);
  h.raise(roomA,'@小鲸\u2005你觉得我现在想喝点什么？');await step();
  assert.match(prompts.at(-1).system,/有一说一/);assert.match(prompts.at(-1).text,/本群的书友/);assert.doesNotMatch(JSON.stringify(prompts),/仅私聊可见/);
  assert.equal(prompts.at(-1).tools,undefined);
  await host.route('member-edit',{id:A,factId:member.id,text:'喜欢黑咖啡',relation:'本群的书友',paused:true});
  h.raise(roomA,'你记得我的偏好吗？');await step();assert.doesNotMatch(prompts.at(-1).text,/黑咖啡|本群的书友/);
  h.raise(roomA,'计算 8*15');await step();assert.deepEqual(prompts.at(-1).tools.map(t=>t.name),['fish_calculate']);
});
