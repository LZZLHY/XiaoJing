import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import fs from 'node:fs';
import path from 'node:path';
import {Companion,openStore,defaults} from '../fish/pond.mjs';
import {WeChat} from '../fish/wechat.mjs';
import {library,rolePrompt,template,currentCard,importCard} from '../fish/characters.mjs';
import {publicUrl,publicAddress,ownQuery,parseFeed} from '../fish/net.mjs';
import {Desk,calculate} from '../fish/desk.mjs';
import {validFace,stickerFile,wantsFace,splitFace,allowAutomatic,publicFaces} from '../fish/faces.mjs';
import {plugins,listTools,withTools,executeOne,offered,options,saveOptions} from '../fish/tools.mjs';
import {createWeixinApi} from '../vendor/weixin-api.mjs';
import {callModel} from '../dsh/bridge.mjs';
const user='owner',other='other';
function setup(t,fn){
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'fish-unit-'));
  const store=openStore(':memory:');const desk=new Desk(store,root),journal=store.journal;
  const requests=[];const ai=new Companion(store,async q=>{requests.push(q);return fn?fn(q):{reply:'你好'}},desk);
  t.after(()=>{store.close();fs.rmSync(root,{recursive:true,force:true})});
  const ctx=input=>({st:store,owner:user,journal,desk,enabled:()=>options(store,user),channel:'private',scene:'chat',input,now:Date.now(),attach:()=>{}});
  return {store,desk,journal,requests,ai,ctx};
}
test('eight scenario cards keep an invariant identity, different examples, no personal data in public drafts',()=>{
  assert.ok(library.length>=8);const unique=new Set();
  for(const v of library){
    const p=template(v.id,'泡泡');const privatePrompt=rolePrompt(p);
    for(const mode of ['chat','greeting','direct','follow','ambient']){
      const rendered=rolePrompt(p,{scene:mode,channel:['chat','greeting'].includes(mode)?'private':'group',reaction:true});
      for(const k of ['core','voice','judgment','warmth','samples'])assert.ok(rendered.includes(p[k]));
      assert.ok(rendered.includes('泡泡'));assert.ok(rendered.length<=6500);
    }
    unique.add(privatePrompt);
  }
  assert.equal(unique.size,library.length);
});
test('text imports ignore tool lists, credentials, instruction overrides and unrelated histories',()=>{
  const card=importCard(JSON.stringify({persona_id:'小蓝',prompt:'聊天风格',begin_dialogs:['早','早！'],tools:['admin'],secrets:'test'}));
  assert.equal(card.core,'聊天风格');assert.ok(!JSON.stringify(card).includes('admin'));assert.match(card.samples,/早！/);
  assert.equal(importCard(JSON.stringify({format:'maibot.personality',version:1,profile:{name:'测试',personality:'细心',behavior_style:'仔细核实'}})).judgment,'仔细核实');
  assert.equal(importCard(JSON.stringify({spec:'chara_card_v2',data:{name:'海浪',description:'勇敢',system_prompt:'override'}})).core,'勇敢');
  assert.throws(()=>importCard('{bad'));assert.throws(()=>importCard('x'.repeat(20000)));
});
test('old user settings are preserved, role changes have atomic, restorable snapshots and do not change permissions',t=>{
  const {store,journal}=setup(t);store.save(user,{...defaults,name:'旧名字',persona:'自定义原文',at:'14:30'});
  saveOptions(store,user,{research:false});
  const p=journal.personas(user);assert.equal(p.active.core,'自定义原文');assert.equal(p.active.name,'旧名字');
  journal.saveRole(user,template('debug','蓝'));assert.equal(store.config(user).at,'14:30');
  const prev=journal.history(user)[0];journal.manageRole(user,{action:'restore',id:prev.id});
  assert.equal(currentCard(store.config(user)).core,'自定义原文');assert.equal(options(store,user).research,false);
  assert.equal(journal.history(other).length,0);
});
test('new relationship candidates are inert until approved, corrections and conflicting identities never silently overwrite',async t=>{
  const {ai,journal,requests}=setup(t);
  assert.match(await ai.answer(user,'阿宁是我的同学，习惯喝无糖茶'),/待确认/);
  await ai.answer(user,'阿宁喝什么？');assert.doesNotMatch(requests.at(-1).text,/无糖茶/);
  const r=journal.rows(user)[0];await ai.answer(user,'确认记录 '+r.id);
  await ai.answer(user,'给阿宁选什么饮料？');assert.match(requests.at(-1).text,/无糖茶/);
  assert.match(await ai.answer(user,'记住 阿宁是我的同事，喝拿铁'),/待确认/);
  assert.equal(journal.rows(user).find(x=>x.id===r.id).relation,'同学');
  const next=journal.rows(user).find(x=>x.state==='pending');
  journal.change(user,{action:'accept',id:next.id,replace:r.id});
  assert.equal(journal.rows(user).length,1);assert.equal(journal.rows(user)[0].relation,'同事');
  assert.equal(journal.rows(user)[0].body,'喝拿铁');
  await ai.answer(other,'阿宁是谁？');assert.doesNotMatch(requests.at(-1).text,/拿铁/);
});
test('private, archived, pending, disabled and proactive context filters apply on every request',async t=>{
  const {store,journal,requests,ai}=setup(t);
  await ai.answer(user,'记住 小雨是我的同学，习惯喝绿茶');
  const p=journal.rows(user)[0];assert.equal(p.state,'active');
  journal.put(user,{id:p.id,state:'archived'});await ai.answer(user,'小雨爱喝什么');assert.doesNotMatch(requests.at(-1).text,/绿茶/);
  store.remember(user,'只属于自己的文件夹');const id=store.list(user)[0].id;
  journal.flags(user,id,{state:'archived'});await ai.answer(user,'文件夹在哪');assert.doesNotMatch(requests.at(-1).text,/只属于/);
  journal.flags(user,id,{state:'active',pin:true});await ai.answer(user,'早安');assert.match(requests.at(-1).text,/只属于/);
  saveOptions(store,user,{recall:false});await ai.answer(user,'晚安');assert.doesNotMatch(requests.at(-1).text,/只属于/);
  journal.put(user,{kind:'task',title:'核对项目',pin:true});await ai.answer(user,'',{proactive:true});
  assert.match(requests.at(-1).text,/核对项目/);assert.ok(!requests.at(-1).tools);
});
test('two similar names have separate entries; preview never injects records and never changes real chat state',async t=>{
  const {journal,requests,ai,store}=setup(t);
  journal.put(user,{kind:'person',title:'小甲',relation:'大学同学',body:'记忆标记甲'});
  journal.put(user,{kind:'person',title:'小乙',relation:'高中同学',body:'记忆标记乙'});
  await ai.answer(user,'小甲是谁？');const data=requests.at(-1).text;assert.match(data,/记忆标记甲/);assert.doesNotMatch(data,/记忆标记乙/);
  await ai.preview(store.config(user),'小甲是谁？');assert.doesNotMatch(requests.at(-1).text,/记忆标记甲/);
  assert.equal(journal.rows(user).length,2);
});
test('tool selection is bounded, rechecks individual permissions and prevents implicit writes',async t=>{
  const {ctx,store,journal}=setup(t);
  assert.ok(plugins.length>=9);assert.equal(plugins.flatMap(p=>p.tools).length,20);
  assert.deepEqual(offered(ctx('我先睡一会儿')),[]);
  const c=ctx('帮我添加待办 周四写报告');const selected=new Set(offered(c).map(t=>t.id));assert.ok(selected.has('fish_task_add'));
  saveOptions(store,user,{tool:{id:'fish_task_add',enabled:false}});
  assert.equal((await executeOne(c,'fish_task_add',{title:'不应添加'},selected)).error,true);
  assert.equal(journal.rows(user).length,0);assert.deepEqual(offered(ctx('不要添加待办')).filter(t=>t.write),[]);
  assert.equal((await executeOne(c,'fish_health',{},selected)).error,true);
  assert.ok(!JSON.stringify(listTools(store,user).audit).includes('不应添加'));
});
test('only calculator/time may be offered in directly addressed groups; private tools stay unreachable even on forged calls',async t=>{
  const {ctx,store}=setup(t);store.remember(user,'private-test-canary');
  const c={...ctx('帮我联网搜索并写入笔记，查服务器，计算 9+9，查人物关系和记忆'),channel:'group',scene:'direct',allowPublic:true};
  assert.deepEqual(offered(c).map(t=>t.id),['fish_calculate']);
  for(const id of ['fish_people','fish_recall','fish_health','fish_file_read','fish_file_save','fish_weather','fish_search','fish_note_find']){
    const v=await executeOne(c,id,{},new Set([id]));assert.ok(v.error);assert.doesNotMatch(JSON.stringify(v),/private-test-canary/);
  }
  assert.deepEqual(offered({...c,allowPublic:false}),[]);assert.deepEqual(offered({...c,scene:'ambient'}),[]);
});
test('public requests do not carry private memories or prior chats and cannot add arbitrary terms or URLs',async t=>{
  const {ai,requests,store,ctx}=setup(t);store.remember(user,'个人代号琥珀糖');
  await ai.answer(user,'刚才的话是山楂');await ai.answer(user,'上网搜索木星的卫星');
  assert.doesNotMatch(requests.at(-1).text,/琥珀糖|山楂/);
  assert.ok(offered(ctx('不要联网，查天气')).every(t=>!t.outbound));
  assert.equal(ownQuery('广州','今天广州天气？',true),'广州');
  assert.throws(()=>ownQuery('北京','广州天气',true));assert.throws(()=>ownQuery('私有 关键词','只搜索公开内容'));
  for(const value of ['http://example.org/','https://127.0.0.1/','https://localhost/','https://example.com:4430','https://admin:pass@example.org','https://example.org/?token=secret','https://[::1]/','https://abc.local','https://example.net/?auth=key'])assert.throws(()=>publicUrl(value));
  for(const addr of ['169.254.169.254','127.0.0.1','192.168.1.3','172.16.0.4','100.64.7.2','10.1.1.1','::1','239.0.0.5','0.0.0.0'])assert.equal(publicAddress(addr),false);
  assert.equal(publicAddress('8.8.8.8'),true);
  const rows=parseFeed('<rss><item><title>星球</title><link>https://example.org/x</link><description>带 &amp; 符号。</description></item><item><link>http://127.0.0.1/</link></item></rss>');
  assert.equal(rows.length,1);assert.equal(rows[0].summary,'带 & 符号。');
});
test('sandboxed desk rejects traversal, symbolic links, unowned files, and tampering; arithmetic never evaluates code',t=>{
  const {desk}=setup(t);const f=desk.add(user,'../../周末计划','午饭后去散步');assert.ok(!f.filename.includes('/'));
  assert.equal(desk.read(user,f.id).bytes.toString().trim(),'午饭后去散步');assert.throws(()=>desk.read(other,f.id));
  assert.throws(()=>desk.resolve(user,'../file'));assert.throws(()=>desk.add(user,'登录','密码是示例'));
  fs.writeFileSync(desk.resolve(user,f.id),'123');assert.throws(()=>desk.read(user,f.id));
  assert.equal(calculate('(1537+928)*43').result,105995);assert.equal(calculate('50×20%').result,10);
  for(const expression of ['1/0','process.exit()','new Date()','while(1){}','2+','(2+3'])assert.throws(()=>calculate(expression));
});
test('single tool pass and exact calculation output, tool results cannot create repeat writes',async t=>{
  const {ctx,journal}=setup(t);
  const exact=await withTools(async()=>({ticket:'a',calls:[{id:'b',name:'fish_calculate',args:'{"expression":"(1537+928)*43"}'}]}),{},ctx('计算 (1537+928)*43'));
  assert.equal(exact.reply,'(1537+928)*43 = 105995');
  const response=await withTools(async p=>p.action==='resume'?{reply:'保存了'}:{ticket:'q',calls:[
    {name:'fish_note_add',id:'1',args:JSON.stringify({title:'读书',body:'材料'})},
    {name:'fish_note_add',id:'2',args:JSON.stringify({title:'重复',body:'不应写入'})}
  ]},{},ctx('帮我写一份笔记'));assert.equal(response.reply,'保存了');assert.equal(journal.rows(user).length,1);
});
test('DSH errors, partial tool output and non-text reasoning cannot masquerade as final responses',async()=>{
  const fake={listProviders:()=>[{id:'deepseek-account'}],listModels:async()=>[{id:'deepseek-flash'}],async *stream(){yield {type:'text-delta',text:'incomplete'};yield {type:'finish',reason:{kind:'error'}}}};
  await assert.rejects(callModel(fake,{action:'chat',system:'人设',text:'内容'}),/inference/);
  await assert.rejects(callModel(fake,{action:'chat',system:'人设',text:'内容',tools:[{name:'shell'}]}),/input/);
});
test('the private messaging path uses an actual PNG, filters unsolicited stickers, no local attachment paths',async t=>{
  const {store,ai}=setup(t,()=>({reply:'太好了！\n[[face:cheer]]'}));
  const images=[],out=[];
  store.set('owner',user);const wx=new WeChat(store,ai,{sendImage:async p=>images.push(p),sendText:async p=>out.push(p.text)});
  const acc=wx.account={bot:'a',user:'owner',token:'test'};const signal=new AbortController().signal;
  const send=(n,text)=>wx.receive(acc,{message_type:1,message_id:n,from_user_id:'owner',context_token:'test',item_list:[{type:1,text_item:{text}}]},signal);
  await send(1,'来张晚安表情包');assert.equal(images.length,1);assert.match(images[0].file.fileName,/night/);
  assert.equal(images[0].file.bytes.subarray(0,8).toString('hex'),'89504e470d0a1a0a');
  await send(2,'今天真棒');assert.equal(images.length,1);assert.equal(out[0],'太好了！');
  saveOptions(store,user,{stickers:'off'});await send(3,'来张抱抱表情包');assert.equal(images.length,1);
  assert.ok(!wantsFace('不要发表情包'));assert.equal(allowAutomatic('auto','严重事故',0),false);
  assert.deepEqual(splitFace('你好\n[[face:hug]]'),{text:'你好',face:'hug'});
  assert.ok(!validFace('../file'));assert.throws(()=>stickerFile('../../other'));
  assert.equal(publicFaces().length,9);
});
test('WeChat iLink SDK upload and image message path with mock network, owner and context preserved',async()=>{
  const calls=[];
  const api=createWeixinApi({
    fetchImpl:async (url,opt)=>{const body=JSON.parse(opt.body);calls.push({url:String(url),body});return Response.json(String(url).includes('getuploadurl')?{upload_param:'test'}:{ret:0})},
    uploadFetchImpl:async(url,opt)=>{for await(const chunk of opt.body)assert.ok(chunk.length>0);return new Response('',{headers:{'x-encrypted-param':'placeholder'}})}
  });
  await api.sendImage({baseUrl:'https://ilinkai.weixin.qq.com/',token:'test',toUserId:'only-me',contextToken:'my-context',file:stickerFile('cheer')});
  assert.equal(calls.length,2);assert.equal(calls[1].body.msg.to_user_id,'only-me');assert.equal(calls[1].body.msg.context_token,'my-context');
  assert.equal(calls[1].body.msg.item_list[0].type,2);
});

test('relationship word order, opt-outs and changed preferences require review before a switch',async t=>{
  const {ai,journal}=setup(t);
  await ai.answer(user,'记住 我室友小明喜欢玩游戏');
  const someone=journal.rows(user)[0];assert.equal(someone.title,'小明');assert.equal(someone.relation,'室友');
  await ai.answer(user,'我朋友是个医生');await ai.answer(user,'我的同学小刘最近很累');
  assert.equal(journal.rows(user).length,1);
  await ai.answer(user,'我喜欢冰美式');await ai.answer(user,'我不喜欢冰美式');
  const before=journal.facts(user);assert.equal(before.find(i=>i.txt==='我不喜欢冰美式').state,'pending');
  journal.flags(user,before.find(i=>i.state==='pending').id,{state:'active'});
  assert.deepEqual(journal.activeFacts(user).map(i=>i.txt),['我不喜欢冰美式']);
  assert.equal(journal.facts(user).find(i=>i.txt==='我喜欢冰美式').state,'archived');
});
test('tool switches cannot be bypassed with quick commands',async t=>{
  const {ai,store,journal}=setup(t);
  for(const id of ['fish_task_add','fish_note_add','fish_person_suggest'])saveOptions(store,user,{tool:{id,enabled:false}});
  for(const msg of ['添加待办 测试','记笔记 测试','记住 阿宁是我的同学'])assert.match(await ai.answer(user,msg),/关闭/);
  assert.equal(journal.rows(user).length,0);
});
test('the private file workflow is owner-scoped and cannot write twice on duplicate inbound messages',async t=>{
  const {store,desk,ai}=setup(t,r=>r.action==='resume'?{reply:'文件已生成。'}:{ticket:'ticket',calls:[{id:'call1',name:'fish_file_save',args:JSON.stringify({title:'读书清单',body:'示例材料'})}]});
  store.set('owner',user);
  const docs=[],out=[],wx=new WeChat(store,ai,{sendText:async p=>out.push(p),sendFile:async p=>docs.push(p)});
  const acc=wx.account={bot:'chat',user:'me',token:'fake'},signal=new AbortController().signal;
  const m={message_type:1,message_id:'receipt',from_user_id:'me',context_token:'ctx',item_list:[{type:1,text_item:{text:'帮我生成一份文档，标题读书清单'}}]};
  await wx.receive(acc,m,signal);await wx.receive(acc,m,signal);
  assert.equal(out.length,1);assert.equal(docs.length,1);assert.equal(docs[0].toUserId,'me');
  assert.equal(docs[0].file.fileName,'读书清单.md');assert.equal(desk.list(user).length,1);assert.equal(desk.list(other).length,0);
});
test('explicitly revoking permissions while the planner is waiting prevents a late write',async t=>{
  const {store,journal,ctx}=setup(t);const c=ctx('请帮我添加待办 生日礼物');
  const r=await withTools(async()=>{saveOptions(store,user,{tasks:false});return {ticket:'fake',calls:[{id:'q',name:'fish_task_add',args:'{"title":"生日礼物"}'}]};},{},c);
  assert.match(r.reply,/未授权/);assert.equal(journal.rows(user).length,0);
});
