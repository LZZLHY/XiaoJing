import test from 'node:test';
import assert from 'node:assert/strict';
import {actionById,operations,targetFields,boolFields,multiFields,groupEligible} from '../native/catalog.mjs';
import {nativeRequest,fieldsFor} from '../native/operations.mjs';
import {intent} from '../native/intents.mjs';
import {context,sampleValues} from './native-fixture.mjs';
import {NativeActions} from '../native/decisions.mjs';
import {roomA,roomB,personA,roomKey,system,me,waitFor} from './social-fixture.mjs';
import {WeChat} from '../fish/wechat.mjs';
import {Companion,ownerKey} from '../fish/pond.mjs';
import {hash} from '../social/store.mjs';
const json=(v,code=200)=>new Response(JSON.stringify(v),{status:code,headers:{'content-type':'application/json'}});
const command=text=>text.match(/确认微信 [A-F0-9]{8} [A-F0-9]{12}/)?.[0];
async function simulation(t){
  const f=await system(t),{st,host,h,link}=f;
  const owner=st.get('owner'),notices=[],images=[],writes=[];
  const state={alias:'旧名字',revision:'first',admin:true,joined:true,validSender:true,status:'succeeded',readback:true,preview:true,ambiguous:false};
  h.custom.set('/groups/'+roomA,async()=>json({id:roomA,isInGroup:state.joined,myDisplayName:state.alias,ownerId:state.admin?me:'else',
    name:'读书群',administratorIds:[],joinApproval:false}));
  h.custom.set('/groups/'+roomA+'/members/'+personA,async()=>json({state:state.validSender?'present':'unconfirmed',username:personA,groupId:roomA,member:{username:personA}}));
  h.custom.set('/groups/'+roomA+'/my-name',async init=>{
    writes.push({method:init.method,path:roomA,body:JSON.parse(init.body)});if(state.ambiguous)throw Error('unreachable after submit');
    if(state.readback)state.alias=JSON.parse(init.body).displayName;
    return json({state:'queued',id:'one',accountId:'fish'},202);
  });
  h.custom.set('/account-operations/one',async()=>json({id:'one',accountId:'fish',state:state.status}));
  h.custom.set('/profile',async init=>{
    if(init.method!=='GET')writes.push(init.method);
    return json({accountId:'fish',username:me,avatarAvailable:true,avatarRevision:state.revision,nickname:'账号昵称',signature:'签名'});
  });
  h.custom.set('/profile/avatar',async init=>{
    assert.ok(Buffer.isBuffer(init.body));assert.equal(init.headers['Content-Type'],'image/png');
    writes.push({method:init.method,path:'avatar'});state.revision='next';return json({accountId:'fish',avatarRevision:'next'});
  });
  const wx=new NativeActions(st,link,{owner:()=>owner,clock:()=>h.now,generate:async()=>({reply:'{}'}),
    canGroup:r=>host.allowsChange(r),notify:async(w,text,valid)=>{assert.equal(owner,w);if(valid()){notices.push(text);return true}return false},
    previewImage:async(w,img,id,valid)=>{assert.equal(w,owner);assert.ok(img.length>1000);images.push(id);return valid()&&state.preview}});
  host.actions=wx;
  await f.configure(roomA);await f.configure(roomB);
  const enable=async value=>host.route('save',{...host.config(roomKey(roomA)),id:roomKey(roomA),changes:value});
  await enable(true);t.after(()=>{wx.closed=true});
  const submit=async()=>{await f.say(roomA,'@小鲸\u2005把你在本群的昵称改成海盐');return command(notices.at(-1)||'')};
  const decide=text=>wx.privateMessage(owner,text,true);
  return {...f,owner,notices,images,writes,state,actions:wx,enable,submit,decide};
}
test('94 operations map to a bounded vocabulary with independent target and value validation',async()=>{
  assert.equal(actionById.size,operations.length);assert.equal(operations.length,94);
  for(const o of operations){
    const sample=sampleValues(o),wire=nativeRequest(o.id,sample,context);
    assert.ok(['POST','PATCH','PUT','DELETE'].includes(wire.method));
    assert.match(wire.path,/^\/[a-z]/);assert.doesNotMatch(wire.path,/unsafe|auth|tokens|disconnect|red-packet|transfer|credentials|\.{2}\//);
    const fields={...sample};
    for(const k of o.fields){
      if(multiFields.includes(k))fields[k]=fields[k].map(x=>hash(x));
      else if(targetFields.includes(k))fields[k]=hash(k);
      if(boolFields.includes(k))fields[k]=true;
    }
    assert.deepEqual(fieldsFor(o.id,fields),fields);
    assert.throws(()=>fieldsFor(o.id,{...fields,endpoint:'admin'}));
    if(groupEligible(o.id))assert.ok(['avatar','room','thread'].includes(o.scope));
  }
  assert.throws(()=>nativeRequest('fetch',{}));assert.throws(()=>nativeRequest('room_alias',{room:'../other',value:'x'}));
  assert.throws(()=>fieldsFor('moment_text',{value:'例子',visibility:'visible_to',audience:[]}));
  assert.equal(await intent('不要改微信签名',false,()=>assert.fail()),null);
});
test('the group nickname path presents before/after, approves once and tracks a 202 operation before reading back the own alias',async t=>{
  const {submit,notices,writes,actions,decide,owner,say,h}=await simulation(t);
  const proof=await submit();assert.ok(proof);assert.match(notices[0],/旧名字/);assert.match(notices[0],/海盐/);
  assert.equal(writes.length,0);assert.ok(h.sent.every(x=>!x.text.includes('旧名字')&&!x.text.includes(proof)));
  assert.ok(!JSON.stringify(await actions.panel('GET','state',{})).includes(proof.split(' ')[2]));
  await assert.rejects(actions.panel('POST','approve',{proof}));
  assert.match(await actions.privateMessage(ownerKey('other'),proof,true),/本人/);
  assert.match(await actions.privateMessage(owner,proof,false),/独立/);
  const replies=await Promise.all([decide(proof),decide(proof)]);
  assert.ok(replies.some(r=>/处理中/.test(r)));await waitFor(()=>actions.list()[0].status==='verified');
  assert.deepEqual(writes,[{method:'PUT',path:roomA,body:{displayName:'海盐'}}]);
  assert.match(await decide(proof),/已处理|失效/);
  assert.match(await say(roomA,'微信进度 '+proof.split(' ')[1]),/回读/);
  assert.doesNotMatch(await say(roomB,'微信进度 '+proof.split(' ')[1]),/回读/);
});
test('bound iLink rejects foreign users, group, quoted approval, voice, and duplicate message delivery',async t=>{
  const {submit,st,actions,writes}=await simulation(t);
  const proof=await submit(),api={sendText:async()=>true};
  const wx=new WeChat(st,new Companion(st,async()=>assert.fail()),api);wx.actions=actions;const acc=wx.account={user:'original',bot:'test'};
  const signal=new AbortController().signal;
  const msg={message_id:'1',from_user_id:'original',message_type:1,item_list:[{type:1,text_item:{text:proof}}]};
  for(const m of [{...msg,from_user_id:'other'},{...msg,group_id:roomA},{...msg,ref_msg:{}},
    {...msg,message_id:'2',item_list:[{type:3,voice_item:{text:proof}}]}])await wx.receive(acc,m,signal);
  assert.equal(writes.length,0);
  await wx.receive(acc,{...msg,message_id:'3'},signal);await wx.receive(acc,{...msg,message_id:'3'},signal);
  assert.equal(writes.length,1);
});
test('role, account, membership, old value, expiry and room revision changes cancel approval',async t=>{
  for(const scenario of ['old','membership','expired','account','revised','decline']){
    await t.test(scenario,async sub=>{
      const {submit,h,state,writes,decide,enable,actions}=await simulation(sub);
      const proof=await submit();assert.ok(proof);
      if(scenario==='old')state.alias='已由本人修改';
      if(scenario==='membership')state.validSender=false;
      if(scenario==='expired')h.now+=610000;
      if(scenario==='account')h.me='other-account';
      if(scenario==='revised')await enable(false);
      if(scenario==='decline')await decide('拒绝微信 '+proof.split(' ')[1]);
      await decide(proof);
      assert.equal(writes.length,0);assert.ok(['expired','declined','stale','needs_review'].includes(actions.list()[0].status));
    });
  }
});
test('cross-thread overrides, unmentioned commands, personal profile edits from groups and guessed approval ids never reach a mutation',async t=>{
  const {h,host,link,actions,notices,say,writes,submit,decide}=await simulation(t);
  await say(roomA,'改微信昵称为小绿');await say(roomA,'换个微信签名');await say(roomA,'更改本群昵称为泡泡',{mentions:{self:false}});
  assert.equal(notices.length,0);
  const proof=await submit();const p=actions.pending.get(proof.split(' ')[1]);
  await assert.rejects(link('prepare',{key:host.key,operation:'room_alias',route:p.route,values:{room:roomKey(roomB),value:'坏'}}));
  await assert.rejects(link('prepare',{key:host.key,operation:'nickname',route:p.route,values:{value:'坏'}}));
  await assert.rejects(link('commit',{key:host.key,ticket:p.ticket,fingerprint:hash('forged'),proof:p.proof}));
  await decide(proof.slice(0,-12)+'ABABABABABAB');assert.equal(writes.length,0);
  h.now+=1000;
});
test('global avatar must be previewed, a failed preview never enables approval, and the image is read back after one confirmation',async t=>{
  const {state,notices,say,images,writes,decide,actions}=await simulation(t);
  state.preview=false;await say(roomA,'把头像换成抱抱');assert.equal(notices.length,0);assert.equal(writes.length,0);
  state.preview=true;await say(roomA,'把头像换成晚安表情');assert.equal(images.length,2);
  assert.match(notices[0],/所有联系人和群/);
  const proof=command(notices[0]);assert.ok(proof);
  assert.match(await decide(proof),/回读/);assert.equal(writes.length,1);assert.equal(actions.count(),0);
});
test('refusal, unresolved HTTP write and positive receipt without readback are not silently retried or presented as verified',async t=>{
  for(const [mode,status] of [['failed','failed'],['ambiguous','needs_review'],['unchanged','needs_review']]){
    await t.test(mode,async sub=>{
      const {submit,state,decide,actions,writes}=await simulation(sub);
      if(mode==='ambiguous')state.ambiguous=true;if(mode==='unchanged')state.readback=false;if(mode==='failed')state.status='failed';
      const proof=await submit();await decide(proof);await waitFor(()=>actions.list()[0].status===status);
      await decide(proof);assert.equal(writes.length,1);
    });
  }
});
test('ambiguous direct names require explicit choice and target references are bound to type/account and expiry',async t=>{
  const {host,link,h}=await simulation(t),key=host.key;
  const ops=await link('targets',{key,operation:'remark',field:'contact'});
  assert.ok(ops.items.length>=2);assert.doesNotMatch(JSON.stringify(ops),/wxid_friend/);
  await assert.rejects(link('prepare',{key,operation:'remark',values:{value:'新备注'},names:{contact:'同名好友'}}),e=>e.code==='ambiguous');
  await assert.rejects(link('prepare',{key,operation:'room_alias',values:{value:'海盐',room:ops.items[0].ref}}));
  h.now+=800000;
  await assert.rejects(link('prepare',{key,operation:'remark',values:{value:'新备注',contact:ops.items[0].ref}}),e=>e.code==='target_expired');
});
