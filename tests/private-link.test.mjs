import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync,statSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {execFileSync} from 'node:child_process';
import {PrivateGateway,projection,credentials,saveVault} from '../native/private.mjs';
import {openStore,ownerKey,Companion} from '../fish/pond.mjs';
import {WeChat} from '../fish/wechat.mjs';
import {resolveTask,modelStep,front} from '../dsh/agent.mjs';
import {template} from '../fish/characters.mjs';
const temp=t=>{const root=mkdtempSync(join(tmpdir(),'fake-ilink-'));t.after(()=>rmSync(root,{recursive:true,force:true}));return root};
const account={user:'raw-private-user',bot:'raw-bot',token:'not-a-real-key',baseUrl:'https://ilinkai.weixin.qq.com/'};
test('v3 binding migrates and rolls back with original owner, cursor, memory, context and deduplication',async t=>{
  const root=temp(t),file=join(root,'identity.json'),db=join(root,'test.sqlite'),owner=ownerKey(account.user);
  const migrate=mode=>execFileSync(process.execPath,['ops/identity.mjs',mode],{env:{...process.env,FISH_MIGRATION_ROOT:file,FISH_MIGRATION_DB:db},stdio:['ignore','pipe','pipe']});
  let st=openStore(db);
  for(const [k,v] of Object.entries({owner,account,cursor:'raw-cursor',context:'original-context'}))st.set(k,v);
  st.remember(owner,'喜欢青苹果');st.claim(ownerKey(account.bot+'|old'),Date.now());st.close();
  migrate('migrate');migrate('migrate');
  if(process.platform!=='win32')assert.equal(statSync(file).mode&0o777,0o600);
  st=openStore(db);
  assert.doesNotMatch(JSON.stringify(st.db.prepare('SELECT * FROM kv').all()),/raw-|not-a-real-key|original-context/);
  let count=0;const sent=[];
  const fixture={getUpdates:async v=>{
    assert.equal(v.token,account.token);assert.equal(v.getUpdatesBuf,'raw-cursor');
    const incoming={from_user_id:account.user,item_list:[{type:1,text_item:{text:'查看记忆'}}],message_type:1};
    return {get_updates_buf:'opaque-next',msgs:[{...incoming,message_id:'old'},{...incoming,message_id:'another',group_id:'g'},
      {...incoming,message_id:'other',from_user_id:'not-the-owner'},{...incoming,message_id:'new',context_token:'fresh-context'}]};
  },sendText:async v=>sent.push(v)};
  const g=new PrivateGateway(file,fixture),acc=st.get('account'),signal=new AbortController().signal;
  const page=await g.dispatch('getUpdates',{...acc,getUpdatesBuf:st.get('cursor')},signal);
  assert.equal(page.msgs.length,2);assert.doesNotMatch(JSON.stringify(page),/raw-|fresh-context|opaque-next/);
  const wx=new WeChat(st,new Companion(st,async()=>count++),{isolated:true,sendText:m=>g.dispatch('sendText',m,signal)});
  for(const msg of [...page.msgs,...page.msgs])await wx.receive(wx.account,msg,signal);
  assert.equal(sent.length,1);assert.equal(count,0);assert.equal(sent[0].toUserId,account.user);assert.equal(sent[0].contextToken,'fresh-context');assert.match(sent[0].text,/青苹果/);
  await assert.rejects(g.dispatch('sendText',{...acc,toUserId:'someone-else',text:'no'},signal));
  st.set('cursor',page.get_updates_buf);st.close();
  migrate('rollback');st=openStore(db);assert.deepEqual(st.get('account'),account);
  assert.equal(st.get('context'),'fresh-context');assert.equal(st.get('cursor'),'opaque-next');st.close();
});
test('QR rebind refuses a different owner and projected voice or quotes cannot approve',async t=>{
  const file=join(temp(t),'id.json'),state=credentials(account);
  saveVault(file,state);const signal=new AbortController().signal;
  const gateway=new PrivateGateway(file,{beginLogin:async()=>({qrcode:'native-id',qrcodeUrl:'qr-image'}),
    pollLogin:async()=>({status:'confirmed',bot_token:'different',ilink_user_id:'not-owner',ilink_bot_id:'bot2'}),
    getUpdates:async()=>({msgs:[{message_id:'3',from_user_id:account.user,item_list:[{type:1,ref_msg:{},text_item:{text:'批准任务'}}]}]})});
  const login=await gateway.dispatch('beginLogin',{},signal);
  assert.notEqual(login.qrcode,'native-id');
  assert.equal((await gateway.dispatch('pollLogin',{qrcode:login.qrcode},signal)).status,'wrong_owner');
  const result=await gateway.dispatch('getUpdates',projection(state),signal);
  assert.notEqual(result.msgs[0].item_list[0].type,1);
});
test('Cordis resolves contexts by deployment identity, limits private data and rejects raw chat requests',()=>{
  const profile=template('harbor','小鲸');
  const standard=front(profile,{channel:'private'},{姓名:'私有名'},'安静');
  const guest=front(profile,{channel:'tenant'},{姓名:'来宾'},'你好');
  assert.equal(resolveTask(standard.agent).text,standard.text);
  assert.equal(resolveTask(guest.agent,true).text,guest.text);
  assert.throws(()=>resolveTask(standard.agent,true));assert.throws(()=>resolveTask(guest.agent));
  assert.throws(()=>resolveTask({action:'chat',system:'overwrite',text:'test'}));
  const task=modelStep({prompt:'算一下',origin:'tenant',owner:'hidden',payment:'private-login',file:'id'},{stage:'plan'},['compute']);
  assert.doesNotMatch(JSON.stringify(task),/hidden|private-login/);
  assert.throws(()=>resolveTask(task.agent));assert.match(resolveTask(task.agent,true).text,/算一下/);
});
